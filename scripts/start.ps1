<#
.SYNOPSIS
  Uruchamia cala aplikacje: PocketBase (Docker), web (5173) i admin (5174).
.EXAMPLE
  .\scripts\start.ps1
  .\scripts\start.ps1 -Stop
#>
param([switch]$Stop)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$compose = @(
    '--env-file', '.env',
    '-f', 'infra/docker/docker-compose.yml',
    '-f', 'infra/docker/docker-compose.override.yml'
)

function Wait-Http([string]$url, [int]$seconds) {
    $deadline = (Get-Date).AddSeconds($seconds)
    do {
        try { return (Invoke-RestMethod -Uri $url -TimeoutSec 3) } catch { Start-Sleep -Seconds 2 }
    } until ((Get-Date) -gt $deadline)
    return $null
}

function Stop-DevServers {
    foreach ($port in 5173, 5174) {
        Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
            ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
    }
}

if ($Stop) {
    Stop-DevServers
    docker compose @compose down
    Write-Host 'Zatrzymano aplikacje (dane w wolumenie pb_data zostaja).'
    exit 0
}

if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
    $key = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 32 | ForEach-Object { [char]$_ })
    $content = Get-Content .env -Raw
    $content = $content -replace '(?m)^PB_ENCRYPTION_KEY=.*$', "PB_ENCRYPTION_KEY=$key"
    Set-Content .env -Value $content -NoNewline -Encoding utf8NoBOM
    Write-Host 'Utworzono .env i wygenerowano PB_ENCRYPTION_KEY.'
}

Write-Host 'Buduje i uruchamiam API + baza...'
docker compose @compose up -d --build
if (-not (Wait-Http 'http://127.0.0.1:8090/api/health' 90)) {
    throw 'API nie wystartowalo. Sprawdz: docker compose logs api'
}

foreach ($app in @(@{ Script = 'dev'; Port = 5173 }, @{ Script = 'dev:admin'; Port = 5174 })) {
    if (Get-NetTCPConnection -LocalPort $app.Port -State Listen -ErrorAction SilentlyContinue) {
        Write-Host "Port $($app.Port) juz zajety - pomijam."
        continue
    }
    Start-Process -FilePath 'npm.cmd' -ArgumentList 'run', $app.Script -WorkingDirectory $root `
        -RedirectStandardOutput "$env:TEMP\ordynariat-$($app.Port).log" `
        -RedirectStandardError "$env:TEMP\ordynariat-$($app.Port).err" -WindowStyle Hidden | Out-Null
    if (-not (Wait-Http "http://localhost:$($app.Port)/" 60)) {
        throw "Frontend nie wystartowal na porcie $($app.Port). Log: $env:TEMP\ordynariat-$($app.Port).log"
    }
}

Write-Host @'

Gotowe:
  API / PocketBase  http://localhost:8090/api/health
  Panel PB (admin)  http://localhost:8090/_/
  Web (pielgrzym)   http://localhost:5173
  Admin (organizator) http://localhost:5174/admin/
  Zatrzymanie:      .\scripts\start.ps1 -Stop
'@
