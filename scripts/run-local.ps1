[CmdletBinding()]
param(
    [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'

$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$backendRoot = Join-Path $projectRoot 'backend'
$statePath = Join-Path $projectRoot '.weatherapp-local.json'
$startScript = Join-Path $PSScriptRoot 'start-local.ps1'
$venvPython = Join-Path $backendRoot '.venv\Scripts\python.exe'

function Test-ProcessRunning {
    param([int]$ProcessId)

    return $null -ne (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)
}

function Resolve-Pnpm {
    foreach ($name in @('pnpm.cmd', 'pnpm')) {
        $command = Get-Command $name -ErrorAction SilentlyContinue
        if ($command) {
            return $command.Source
        }
    }

    throw @'
pnpm was not found.
Install Node.js (which includes Corepack), enable pnpm with "corepack enable",
then reopen this folder and run RUN WEATHER APP.cmd again.
'@
}

function Test-Python {
    param(
        [string]$Executable,
        [string[]]$Arguments = @()
    )

    if (-not $Executable) {
        return $false
    }

    & $Executable @Arguments -c 'import sys' *> $null
    return $LASTEXITCODE -eq 0
}

function Test-BackendDependencies {
    param([string]$Executable)

    if (-not (Test-Python -Executable $Executable)) {
        return $false
    }

    & $Executable -c 'import fastapi, netCDF4, numpy, uvicorn, websockets' *> $null
    return $LASTEXITCODE -eq 0
}

function Resolve-BasePython {
    $candidates = @(
        [PSCustomObject]@{ Name = 'py'; Arguments = @('-3') },
        [PSCustomObject]@{ Name = 'python'; Arguments = @() }
    )

    foreach ($candidate in $candidates) {
        $command = Get-Command $candidate.Name -ErrorAction SilentlyContinue
        if ($command -and (Test-Python -Executable $command.Source -Arguments $candidate.Arguments)) {
            return [PSCustomObject]@{
                Executable = $command.Source
                Arguments = $candidate.Arguments
            }
        }
    }

    throw @'
Python 3 was not found.
Install Python 3 from python.org, ensuring that either the "py" launcher or
"python" command is available on PATH. Then reopen this folder and run
RUN WEATHER APP.cmd again.
'@
}

# If both managed services are already alive, avoid setup work and simply open
# the existing app through the normal idempotent launcher.
if (Test-Path -LiteralPath $statePath) {
    try {
        $existing = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
        $backendAlive = Test-ProcessRunning -ProcessId ([int]$existing.backendPid)
        $frontendAlive = Test-ProcessRunning -ProcessId ([int]$existing.frontendPid)
        if ($backendAlive -and $frontendAlive) {
            & $startScript -OpenBrowser:$OpenBrowser
            exit $LASTEXITCODE
        }
    }
    catch {
        # The main launcher will clean up stale state after setup.
    }
}

Write-Host ''
Write-Host 'Preparing United States Lightning Field...' -ForegroundColor Cyan

$pnpm = Resolve-Pnpm
$viteCommand = Join-Path $projectRoot 'node_modules\.bin\vite.cmd'
if (-not (Test-Path -LiteralPath $viteCommand)) {
    Write-Host 'Installing frontend packages (first run only)...' -ForegroundColor Yellow
    Push-Location $projectRoot
    try {
        & $pnpm install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) {
            throw 'Frontend package installation failed.'
        }
    }
    finally {
        Pop-Location
    }
}

if (-not (Test-Python -Executable $venvPython)) {
    $basePython = Resolve-BasePython
    Write-Host 'Creating the backend environment (first run only)...' -ForegroundColor Yellow
    & $basePython.Executable @($basePython.Arguments) -m venv (Join-Path $backendRoot '.venv')
    if ($LASTEXITCODE -ne 0) {
        throw 'Unable to create the backend Python environment.'
    }
}

if (-not (Test-BackendDependencies -Executable $venvPython)) {
    Write-Host 'Installing backend packages (first run only)...' -ForegroundColor Yellow
    & $venvPython -m pip install -r (Join-Path $backendRoot 'requirements.txt')
    if ($LASTEXITCODE -ne 0) {
        throw 'Backend package installation failed.'
    }
}

Write-Host 'Starting the live map...' -ForegroundColor Cyan
& $startScript -OpenBrowser:$OpenBrowser
exit $LASTEXITCODE
