[CmdletBinding()]
param(
    [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'

$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$backendRoot = Join-Path $projectRoot 'backend'
$statePath = Join-Path $projectRoot '.weatherapp-local.json'
$logsRoot = Join-Path $projectRoot 'logs'

function Normalize-ProcessPath {
    $variables = [System.Environment]::GetEnvironmentVariables('Process')
    $pathKeys = @($variables.Keys | Where-Object { $_ -ieq 'PATH' })

    if ($pathKeys.Count -le 1) {
        return
    }

    $segments = [System.Collections.Generic.List[string]]::new()
    $seen = [System.Collections.Generic.HashSet[string]]::new(
        [System.StringComparer]::OrdinalIgnoreCase
    )

    foreach ($key in $pathKeys) {
        foreach ($segment in ([string]$variables[$key] -split ';')) {
            if ($segment -and $seen.Add($segment)) {
                $segments.Add($segment)
            }
        }
        [System.Environment]::SetEnvironmentVariable([string]$key, $null, 'Process')
    }

    [System.Environment]::SetEnvironmentVariable('Path', ($segments -join ';'), 'Process')
}

function Test-ProcessRunning {
    param([int]$ProcessId)

    return $null -ne (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)
}

function Test-PortAvailable {
    param([int]$Port)

    if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
        $connection = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
        if ($connection) {
            return $false
        }
    }

    $probe = [System.Net.Sockets.TcpListener]::new(
        [System.Net.IPAddress]::Loopback,
        $Port
    )

    try {
        $probe.Start()
        return $true
    }
    catch {
        return $false
    }
    finally {
        $probe.Stop()
    }
}

function Find-AvailablePort {
    param([int[]]$Candidates)

    foreach ($candidate in $Candidates) {
        if (Test-PortAvailable -Port $candidate) {
            return $candidate
        }
    }

    throw "No available port found in: $($Candidates -join ', ')"
}

function Resolve-Pnpm {
    $command = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
    if (-not $command) {
        $command = Get-Command pnpm -ErrorAction SilentlyContinue
    }
    if ($command) {
        return $command.Source
    }

    $bundledPnpm = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd'
    if (Test-Path -LiteralPath $bundledPnpm) {
        $bundledNodeBin = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin'
        $env:Path = "$bundledNodeBin;$env:Path"
        return $bundledPnpm
    }

    throw 'pnpm was not found. Install pnpm or run: npm install -g pnpm'
}

function Test-PythonRuntime {
    param([string]$Executable)

    if (-not (Test-Path -LiteralPath $Executable)) {
        return $false
    }

    $previousErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'SilentlyContinue'
        & $Executable -c 'import fastapi, netCDF4, numpy, uvicorn, websockets' *> $null
        return $LASTEXITCODE -eq 0
    }
    finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
}

function Resolve-Python {
    $candidates = @(
        (Join-Path $backendRoot '.venv\Scripts\python.exe'),
        (Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe')
    )

    $pythonCommand = Get-Command python.exe -ErrorAction SilentlyContinue
    if ($pythonCommand) {
        $candidates += $pythonCommand.Source
    }

    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if (Test-PythonRuntime -Executable $candidate) {
            return $candidate
        }
    }

    throw @'
No Python runtime with the backend dependencies was found.
Install them once with:
  cd backend
  python -m pip install -r requirements.txt
'@
}

function Stop-StartedProcess {
    param($Process)

    if ($Process -and -not $Process.HasExited) {
        Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue
    }
}

Normalize-ProcessPath

$bundledNodeBin = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin'
if (Test-Path -LiteralPath $bundledNodeBin) {
    $pathSegments = @($env:Path -split ';')
    if ($pathSegments -notcontains $bundledNodeBin) {
        $env:Path = "$bundledNodeBin;$env:Path"
    }
}

if (Test-Path -LiteralPath $statePath) {
    try {
        $existing = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
        $backendAlive = Test-ProcessRunning -ProcessId ([int]$existing.backendPid)
        $frontendAlive = Test-ProcessRunning -ProcessId ([int]$existing.frontendPid)

        if ($backendAlive -and $frontendAlive) {
            Write-Host ''
            Write-Host 'United States lightning visualizer is already running.' -ForegroundColor Cyan
            Write-Host "App:    $($existing.appUrl)"
            Write-Host "Health: $($existing.healthUrl)"
            Write-Host 'Stop:   .\scripts\stop-local.ps1'

            if ($OpenBrowser) {
                Start-Process $existing.appUrl
            }
            exit 0
        }
    }
    catch {
        # A stale or partial state file should not prevent a clean startup.
    }

    Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
}

New-Item -ItemType Directory -Path $logsRoot -Force | Out-Null

$pnpm = Resolve-Pnpm
$python = Resolve-Python
$venvPython = Join-Path $backendRoot '.venv\Scripts\python.exe'
$localPythonPaths = @($backendRoot)

# The project virtual environment already contains complete packages. Adding
# the vendored fallback package folders ahead of it can shadow those packages
# with namespace stubs on Windows. Use the fallback folders only when another
# Python runtime was selected.
if ([System.IO.Path]::GetFullPath($python) -ne [System.IO.Path]::GetFullPath($venvPython)) {
    $localPythonPaths = @(
        (Join-Path $backendRoot 'python_glm_packages'),
        (Join-Path $backendRoot 'python_packages'),
        $backendRoot
    ) | Where-Object { Test-Path -LiteralPath $_ }
}

if ($env:PYTHONPATH) {
    $localPythonPaths += $env:PYTHONPATH
}
$env:PYTHONPATH = $localPythonPaths -join ';'

$backendPort = Find-AvailablePort -Candidates @(8000, 8010, 8011, 8020, 8021)
$frontendPort = Find-AvailablePort -Candidates @(5173, 5174, 5175, 5176, 5177, 5178)

$backendOutLog = Join-Path $logsRoot 'backend.out.log'
$backendErrLog = Join-Path $logsRoot 'backend.err.log'
$frontendOutLog = Join-Path $logsRoot 'frontend.out.log'
$frontendErrLog = Join-Path $logsRoot 'frontend.err.log'

$env:LIGHTNING_MODE = 'real'
$env:LIGHTNING_REAL_PROVIDER = 'goes-glm'
$env:LIGHTNING_ARCHIVE_DB = Join-Path $backendRoot 'data\lightning-archive.sqlite3'
$env:LIGHTNING_CORS_ORIGINS = "http://127.0.0.1:$frontendPort,http://localhost:$frontendPort"
$env:LIGHTNING_HOST = '127.0.0.1'
$env:LIGHTNING_PORT = "$backendPort"
$env:VITE_LIGHTNING_WS_URL = "ws://127.0.0.1:$backendPort/ws/lightning"
$env:VITE_LIGHTNING_API_URL = "http://127.0.0.1:$backendPort"

$backendProcess = $null
$frontendProcess = $null

try {
    $backendProcess = Start-Process `
        -FilePath $python `
        -ArgumentList @(Join-Path $backendRoot 'run.py') `
        -WorkingDirectory $projectRoot `
        -WindowStyle Hidden `
        -RedirectStandardOutput $backendOutLog `
        -RedirectStandardError $backendErrLog `
        -PassThru

    $frontendProcess = Start-Process `
        -FilePath $pnpm `
        -ArgumentList @(
            'dev',
            '--host', '127.0.0.1',
            '--port', "$frontendPort",
            '--strictPort'
        ) `
        -WorkingDirectory $projectRoot `
        -WindowStyle Hidden `
        -RedirectStandardOutput $frontendOutLog `
        -RedirectStandardError $frontendErrLog `
        -PassThru

    $appUrl = "http://127.0.0.1:$frontendPort/"
    $healthUrl = "http://127.0.0.1:$backendPort/health"

    $state = [ordered]@{
        startedAt = (Get-Date).ToUniversalTime().ToString('o')
        backendPid = $backendProcess.Id
        frontendPid = $frontendProcess.Id
        backendPort = $backendPort
        frontendPort = $frontendPort
        appUrl = $appUrl
        healthUrl = $healthUrl
        websocketUrl = $env:VITE_LIGHTNING_WS_URL
        backendOutLog = $backendOutLog
        backendErrLog = $backendErrLog
        frontendOutLog = $frontendOutLog
        frontendErrLog = $frontendErrLog
    }
    $state | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8

    $backendReady = $false
    $frontendReady = $false

    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if ($backendProcess.HasExited) {
            throw "Backend exited during startup. See $backendErrLog"
        }
        if ($frontendProcess.HasExited) {
            throw "Frontend exited during startup. See $frontendErrLog"
        }

        if (-not $backendReady) {
            try {
                $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
                $backendReady = $null -ne $health
            }
            catch {
                $backendReady = $false
            }
        }

        if (-not $frontendReady) {
            try {
                $response = Invoke-WebRequest -Uri $appUrl -UseBasicParsing -TimeoutSec 2
                $frontendReady = $response.StatusCode -eq 200
            }
            catch {
                $frontendReady = $false
            }
        }

        if ($backendReady -and $frontendReady) {
            break
        }

        Start-Sleep -Milliseconds 500
    }

    if (-not ($backendReady -and $frontendReady)) {
        throw 'Local services did not become ready within 30 seconds.'
    }

    Write-Host ''
    Write-Host 'United States lightning visualizer is online locally.' -ForegroundColor Green
    Write-Host "App:    $appUrl" -ForegroundColor Cyan
    Write-Host "Health: $healthUrl"
    Write-Host 'Mode:   NOAA GOES GLM (live when NOAA files are available)'
    Write-Host 'Stop:   .\scripts\stop-local.ps1'
    Write-Host "Logs:   $logsRoot"

    if ($OpenBrowser) {
        Start-Process $appUrl
    }
}
catch {
    Stop-StartedProcess -Process $frontendProcess
    Stop-StartedProcess -Process $backendProcess
    Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
    Write-Host ''
    Write-Host 'Startup failed.' -ForegroundColor Red
    Write-Host $_.Exception.Message
    Write-Host "Backend log:  $backendErrLog"
    Write-Host "Frontend log: $frontendErrLog"
    exit 1
}
