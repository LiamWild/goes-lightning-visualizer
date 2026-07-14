[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$statePath = [System.IO.Path]::GetFullPath((Join-Path $projectRoot '.weatherapp-local.json'))
$expectedStatePath = [System.IO.Path]::GetFullPath((Join-Path $projectRoot '.weatherapp-local.json'))

if ($statePath -ne $expectedStatePath) {
    throw 'Refusing to stop services because the state path is outside the project root.'
}

if (-not (Test-Path -LiteralPath $statePath)) {
    Write-Host 'No locally managed weather visualizer processes are running.' -ForegroundColor Yellow
    exit 0
}

$state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json

function Stop-ManagedProcessTree {
    param([int]$ProcessId)

    $children = Get-CimInstance Win32_Process `
        -Filter "ParentProcessId = $ProcessId" `
        -ErrorAction SilentlyContinue
    foreach ($child in $children) {
        Stop-ManagedProcessTree -ProcessId ([int]$child.ProcessId)
    }

    if (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) {
        Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    }
}

foreach ($processId in @([int]$state.frontendPid, [int]$state.backendPid)) {
    Stop-ManagedProcessTree -ProcessId $processId
}

Remove-Item -LiteralPath $statePath -Force
Write-Host 'United States lightning visualizer stopped.' -ForegroundColor Green
