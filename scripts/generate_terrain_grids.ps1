param(
  [string]$OutputDirectory = (Join-Path $PSScriptRoot '..\public\data')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.Drawing

$tileSize = 256
$tileCache = @{}
$temporaryDirectory = Join-Path ([System.IO.Path]::GetTempPath()) 'weatherapp-mapzen-terrain'
New-Item -ItemType Directory -Force -Path $temporaryDirectory | Out-Null
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null

$grids = @(
  [pscustomobject]@{
    FileName = 'us-contiguous-elevation.json'
    Width = 160
    Height = 84
    Zoom = 5
    MinLongitude = -124.85
    MaxLongitude = -66.88
    MinLatitude = 24.39
    MaxLatitude = 49.39
  },
  [pscustomobject]@{
    FileName = 'florida-elevation.json'
    Width = 128
    Height = 128
    Zoom = 7
    MinLongitude = -87.634938
    MaxLongitude = -80.031362
    MinLatitude = 24.521304
    MaxLatitude = 31.000888
  }
)

function Get-WebMercatorCoordinate {
  param(
    [double]$Longitude,
    [double]$Latitude,
    [int]$Zoom
  )

  $tileCount = [math]::Pow(2, $Zoom)
  $latitudeRadians = $Latitude * [math]::PI / 180
  return [pscustomobject]@{
    X = (($Longitude + 180) / 360) * $tileCount
    Y = (1 - [math]::Log([math]::Tan($latitudeRadians) + 1 / [math]::Cos($latitudeRadians)) / [math]::PI) / 2 * $tileCount
  }
}

function Get-TerrainTile {
  param(
    [int]$Zoom,
    [int]$X,
    [int]$Y
  )

  $cacheKey = "$Zoom/$X/$Y"
  if ($tileCache.ContainsKey($cacheKey)) {
    return $tileCache[$cacheKey]
  }

  $path = Join-Path $temporaryDirectory "$Zoom-$X-$Y.png"
  if (-not (Test-Path -LiteralPath $path)) {
    $url = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/$Zoom/$X/$Y.png"
    Invoke-WebRequest -Uri $url -OutFile $path
  }

  $bitmap = [System.Drawing.Bitmap]::FromFile($path)
  $tileCache[$cacheKey] = $bitmap
  return $bitmap
}

function Get-ElevationMeters {
  param(
    [double]$Longitude,
    [double]$Latitude,
    [int]$Zoom
  )

  $coordinate = Get-WebMercatorCoordinate -Longitude $Longitude -Latitude $Latitude -Zoom $Zoom
  $tileX = [math]::Floor($coordinate.X)
  $tileY = [math]::Floor($coordinate.Y)
  $pixelX = [math]::Min($tileSize - 1, [math]::Floor(($coordinate.X - $tileX) * $tileSize))
  $pixelY = [math]::Min($tileSize - 1, [math]::Floor(($coordinate.Y - $tileY) * $tileSize))
  $bitmap = Get-TerrainTile -Zoom $Zoom -X $tileX -Y $tileY
  $color = $bitmap.GetPixel($pixelX, $pixelY)
  $elevation = $color.R * 256 + $color.G + $color.B / 256 - 32768

  # Extreme bathymetry outside the state masks is unnecessary and reduces JSON compressibility.
  return [math]::Round([math]::Max(-200, [math]::Min(4500, $elevation)))
}

try {
  foreach ($grid in $grids) {
    $elevations = [System.Collections.Generic.List[int]]::new($grid.Width * $grid.Height)
    $minimumElevation = [int]::MaxValue
    $maximumElevation = [int]::MinValue

    for ($row = 0; $row -lt $grid.Height; $row += 1) {
      $rowProgress = if ($grid.Height -eq 1) { 0 } else { $row / ($grid.Height - 1) }
      $latitude = $grid.MaxLatitude - ($grid.MaxLatitude - $grid.MinLatitude) * $rowProgress

      for ($column = 0; $column -lt $grid.Width; $column += 1) {
        $columnProgress = if ($grid.Width -eq 1) { 0 } else { $column / ($grid.Width - 1) }
        $longitude = $grid.MinLongitude + ($grid.MaxLongitude - $grid.MinLongitude) * $columnProgress
        $elevation = Get-ElevationMeters -Longitude $longitude -Latitude $latitude -Zoom $grid.Zoom
        $elevations.Add($elevation)
        $minimumElevation = [math]::Min($minimumElevation, $elevation)
        $maximumElevation = [math]::Max($maximumElevation, $elevation)
      }
    }

    $document = [ordered]@{
      schemaVersion = 1
      source = 'Mapzen Terrain Tiles on AWS Open Data (Terrarium format)'
      sourceUrl = 'https://registry.opendata.aws/terrain-tiles/'
      attribution = 'Mapzen; source DEMs include USGS NED, NASA SRTM, GMTED, and ETOPO1. See public/data/terrain-elevation.source.md.'
      generatedAt = [DateTime]::UtcNow.ToString('o')
      bounds = [ordered]@{
        minLongitude = $grid.MinLongitude
        maxLongitude = $grid.MaxLongitude
        minLatitude = $grid.MinLatitude
        maxLatitude = $grid.MaxLatitude
      }
      width = $grid.Width
      height = $grid.Height
      minElevationMeters = $minimumElevation
      maxElevationMeters = $maximumElevation
      elevations = $elevations
    }

    $json = $document | ConvertTo-Json -Depth 5 -Compress
    $outputPath = Join-Path $OutputDirectory $grid.FileName
    [System.IO.File]::WriteAllText(
      $outputPath,
      $json,
      [System.Text.UTF8Encoding]::new($false)
    )
    Write-Host "Wrote $outputPath ($($grid.Width)x$($grid.Height), $minimumElevation..$maximumElevation m)"
  }
}
finally {
  foreach ($bitmap in $tileCache.Values) {
    $bitmap.Dispose()
  }
}
