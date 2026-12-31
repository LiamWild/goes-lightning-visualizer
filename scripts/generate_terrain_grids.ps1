param(
  [string]$OutputDirectory = (Join-Path $PSScriptRoot '..' 'public' 'data')
)

#Requires -Version 7.0

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$datasetUrl = 'https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s'
$cellsPerDegree = 60
$grids = @(
  [pscustomobject]@{
    FileName = 'us-contiguous-elevation.json'
    Width = 160
    Height = 84
    MinLongitude = -124.85
    MaxLongitude = -66.88
    MinLatitude = 24.39
    MaxLatitude = 49.39
  },
  [pscustomobject]@{
    FileName = 'florida-elevation.json'
    Width = 128
    Height = 128
    MinLongitude = -87.634938
    MaxLongitude = -80.031362
    MinLatitude = 24.521304
    MaxLatitude = 31.000888
  }
)

function Get-SubsetAxis {
  param(
    [double]$Minimum,
    [double]$Maximum,
    [int]$OutputCount
  )

  # ERDDAP axes are registered at cell centers, half a cell from the grid edges.
  $first = [int][math]::Floor($Minimum * $cellsPerDegree - 0.5)
  $stride = [int][math]::Max(1, [math]::Floor(
    ($Maximum - $Minimum) * $cellsPerDegree / ($OutputCount - 1)
  ))
  $intervals = [int][math]::Ceiling(($Maximum * $cellsPerDegree - 0.5 - $first) / $stride)
  $last = $first + $intervals * $stride

  return [pscustomobject]@{
    First = $first
    Stride = $stride
    Count = $intervals + 1
    Slice = "${first}:${stride}:${last}"
  }
}

function Get-TerrainGrid {
  param($Grid)

  # Latitude is ascending from -90 degrees. NOAA serves longitude on the 0–360 axis.
  $latitudeAxis = Get-SubsetAxis ($Grid.MinLatitude + 90) ($Grid.MaxLatitude + 90) $Grid.Height
  $longitudeAxis = Get-SubsetAxis ($Grid.MinLongitude + 360) ($Grid.MaxLongitude + 360) $Grid.Width
  $queryUrl = "${datasetUrl}.json?z[$($latitudeAxis.Slice)][$($longitudeAxis.Slice)]"
  Write-Host "Fetching $queryUrl"
  $table = (Invoke-RestMethod -Uri $queryUrl -TimeoutSec 90).table
  if (($table.columnNames -join ',') -cne 'latitude,longitude,z' -or
      ($table.columnUnits -join ',') -cne 'degrees_north,degrees_east,meters' -or
      $table.rows.Count -ne $latitudeAxis.Count * $longitudeAxis.Count) {
    throw "Unexpected NOAA grid layout for $($Grid.FileName)"
  }

  $samples = [double[]]::new($table.rows.Count)
  for ($row = 0; $row -lt $latitudeAxis.Count; $row += 1) {
    $expectedLatitude = ($latitudeAxis.First + $row * $latitudeAxis.Stride + 0.5) / $cellsPerDegree - 90
    for ($column = 0; $column -lt $longitudeAxis.Count; $column += 1) {
      $index = $row * $longitudeAxis.Count + $column
      $expectedLongitude = ($longitudeAxis.First + $column * $longitudeAxis.Stride + 0.5) / $cellsPerDegree
      $sample = $table.rows[$index]
      if ($sample.Count -ne 3 -or $null -eq $sample[2] -or
          [math]::Abs($sample[0] - $expectedLatitude) -gt 1e-8 -or
          [math]::Abs($sample[1] - $expectedLongitude) -gt 1e-8 -or
          -not [double]::IsFinite($sample[2]) -or $sample[2] -eq -99999) {
        throw "Invalid NOAA sample at latitude $expectedLatitude, longitude $expectedLongitude"
      }
      $samples[$index] = $sample[2]
    }
  }

  $elevations = [int[]]::new($Grid.Width * $Grid.Height)
  for ($row = 0; $row -lt $Grid.Height; $row += 1) {
    $latitude = $Grid.MaxLatitude - ($Grid.MaxLatitude - $Grid.MinLatitude) * ($row / ($Grid.Height - 1))
    $y = (($latitude + 90) * $cellsPerDegree - 0.5 - $latitudeAxis.First) / $latitudeAxis.Stride
    $y0 = [int][math]::Floor($y)
    $y1 = [math]::Min($y0 + 1, $latitudeAxis.Count - 1)
    $ty = $y - $y0
    for ($column = 0; $column -lt $Grid.Width; $column += 1) {
      $longitude = $Grid.MinLongitude + ($Grid.MaxLongitude - $Grid.MinLongitude) * ($column / ($Grid.Width - 1))
      $x = (($longitude + 360) * $cellsPerDegree - 0.5 - $longitudeAxis.First) / $longitudeAxis.Stride
      $x0 = [int][math]::Floor($x)
      $x1 = [math]::Min($x0 + 1, $longitudeAxis.Count - 1)
      $tx = $x - $x0

      $south = $samples[$y0 * $longitudeAxis.Count + $x0] * (1 - $tx) +
        $samples[$y0 * $longitudeAxis.Count + $x1] * $tx
      $north = $samples[$y1 * $longitudeAxis.Count + $x0] * (1 - $tx) +
        $samples[$y1 * $longitudeAxis.Count + $x1] * $tx
      $elevation = $south * (1 - $ty) + $north * $ty
      $elevations[$row * $Grid.Width + $column] = [math]::Round([math]::Clamp($elevation, -200.0, 4500.0))
    }
  }

  $range = $elevations | Measure-Object -Minimum -Maximum
  return [ordered]@{
    schemaVersion = 1
    source = 'NOAA NCEI ETOPO 2022 v1, 60 arc-second, Global Ice Surface (ERDDAP)'
    sourceUrl = "${datasetUrl}.html"
    attribution = 'NOAA National Centers for Environmental Information (NCEI), ETOPO 2022 Global Relief Model, https://doi.org/10.25921/fd45-gt74'
    generatedAt = [DateTime]::UtcNow.ToString('o')
    bounds = [ordered]@{
      minLongitude = $Grid.MinLongitude
      maxLongitude = $Grid.MaxLongitude
      minLatitude = $Grid.MinLatitude
      maxLatitude = $Grid.MaxLatitude
    }
    width = $Grid.Width
    height = $Grid.Height
    minElevationMeters = [int]$range.Minimum
    maxElevationMeters = [int]$range.Maximum
    elevations = $elevations
  }
}

# Fetch and validate both grids before replacing either output.
$documents = foreach ($grid in $grids) {
  Get-TerrainGrid $grid
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
for ($index = 0; $index -lt $grids.Count; $index += 1) {
  $document = $documents[$index]
  $outputPath = Join-Path $OutputDirectory $grids[$index].FileName
  $json = $document | ConvertTo-Json -Depth 5 -Compress
  [System.IO.File]::WriteAllText($outputPath, $json)
  Write-Host "Wrote $outputPath ($($document.width)x$($document.height), $($document.minElevationMeters)..$($document.maxElevationMeters) m)"
}
