<#
.SYNOPSIS
  One-time setup of the training site on a Windows PC with Docker Desktop.

.DESCRIPTION
  Run it once after cloning or pulling the repository, or double-click setup-on-windows.cmd.
  It:
    1. checks that Docker Desktop is installed and running (and starts it if not),
    2. writes .env with fresh random passwords, asking only for the Tailscale auth key,
    3. builds and starts the site and its permanent Tailscale Funnel link,
    4. offers to stop the PC sleeping while plugged in,
    5. prints the link, the access code and the database address to send to the owner.

  Running it again is safe: an existing .env is kept, and the containers are rebuilt with
  the latest code (do this after every "git pull").

  Afterwards nothing needs to be run after a restart: Docker Desktop starts when Windows
  signs in, and every container starts with it.
#>
param(
    [switch]$NoSleepPrompt
)

$ErrorActionPreference = "Continue"
$Here = $PSScriptRoot
$EnvFile = Join-Path $Here ".env"

function Compose {
    # Always this folder's docker-compose.yml and .env, wherever the script is started from.
    & docker compose -f (Join-Path $Here "docker-compose.yml") @args
}

function Write-Step([string]$Text) { Write-Host ""; Write-Host "== $Text" -ForegroundColor Cyan }

function New-Secret([int]$Bytes) {
    $buffer = New-Object byte[] $Bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
    return -join ($buffer | ForEach-Object { $_.ToString("x2") })
}

function Test-PortFree([int]$Port) {
    return -not (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

function Get-FreePort([int[]]$Candidates) {
    foreach ($p in $Candidates) { if (Test-PortFree $p) { return $p } }
    throw "None of the ports $($Candidates -join ', ') is free on this PC."
}

function Read-EnvValue([string]$Name) {
    if (-not (Test-Path $EnvFile)) { return "" }
    $line = Get-Content $EnvFile | Where-Object { $_ -match "^$Name=" } | Select-Object -First 1
    if ($line) { return ($line -replace "^$Name=", "").Trim() }
    return ""
}

function Set-EnvValue([string]$Name, [string]$Value) {
    $lines = @(Get-Content $EnvFile)
    if ($lines -match "^$Name=") {
        $lines = $lines | ForEach-Object { if ($_ -match "^$Name=") { "$Name=$Value" } else { $_ } }
    } else {
        $lines += "$Name=$Value"
    }
    # UTF-8 without a byte-order mark: Docker Compose would read a BOM as part of the first name.
    [IO.File]::WriteAllLines($EnvFile, [string[]]$lines, (New-Object Text.UTF8Encoding $false))
}

function Read-AuthKey {
    Write-Host "Paste the Tailscale auth key the owner sent you (it starts with tskey-auth-)."
    Write-Host "It is not shown as you type. Press Enter on its own to skip the public link for now."
    $secure = Read-Host "Auth key" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim() }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    if ($key -and -not $key.StartsWith("tskey-")) {
        throw "That does not look like a Tailscale auth key (it should start with tskey-). Run setup again."
    }
    return $key
}

# --- 1. Docker Desktop ---------------------------------------------------------------------

Write-Step "Checking Docker Desktop"
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host "Docker Desktop is not installed. Install it with:" -ForegroundColor Red
    Write-Host "  winget install -e --id Docker.DockerDesktop"
    Write-Host "then restart the PC, open Docker Desktop once and accept its terms, and run this again."
    exit 1
}
& docker info *> $null
if ($LASTEXITCODE -ne 0) {
    $desktop = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
    if (Test-Path $desktop) {
        Write-Host "Starting Docker Desktop..."
        Start-Process $desktop
    }
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Seconds 3
        & docker info *> $null
        if ($LASTEXITCODE -eq 0) { break }
    }
    if ($LASTEXITCODE -ne 0) {
        throw "Docker Desktop is not running. Open it, wait until it says 'Engine running', and run this again."
    }
}
Write-Host "Docker is running." -ForegroundColor Green

# Docker Desktop must start at sign-in, or the site stays down after a restart.
foreach ($name in "settings-store.json", "settings.json") {
    $file = Join-Path $env:APPDATA "Docker\$name"
    if (Test-Path $file) {
        try { $settings = Get-Content $file -Raw | ConvertFrom-Json } catch { $settings = $null }
        if ($settings -and ($settings.PSObject.Properties.Name -contains "AutoStart") -and -not $settings.AutoStart) {
            Write-Host "Docker Desktop is set NOT to start when you sign in. Turn on" -ForegroundColor Yellow
            Write-Host "Settings > General > 'Start Docker Desktop when you sign in to your computer'." -ForegroundColor Yellow
        }
        break
    }
}

# --- 2. .env -------------------------------------------------------------------------------

Write-Step "Settings (.env)"
if (Test-Path $EnvFile) {
    Write-Host "Keeping the existing .env."
} else {
    $pgPort = Get-FreePort @(5432, 5433, 5434, 5435)
    $httpPort = Get-FreePort @(80, 8080, 8081)
    $httpsPort = Get-FreePort @(443, 8443, 8444)
    $lines = @(
        "# Written by setup-on-windows.ps1. Never commit or share this file.",
        "SITE_ADDRESS=localhost",
        "POSTGRES_PASSWORD=$(New-Secret 24)",
        "POSTGRES_BIND=127.0.0.1",
        "POSTGRES_PORT=$pgPort",
        "HTTP_PORT=$httpPort",
        "HTTPS_PORT=$httpsPort",
        "SESSION_SECRET=$(New-Secret 32)",
        "TRAINING_ACCESS_CODE=$(New-Secret 6)",
        "CLOUDFLARE_TUNNEL_TOKEN=",
        "TS_AUTHKEY=",
        "TS_HOSTNAME=asigner-train"
    )
    [IO.File]::WriteAllLines($EnvFile, [string[]]$lines, (New-Object Text.UTF8Encoding $false))
    Write-Host "Wrote .env with new random passwords." -ForegroundColor Green
}

$funnelExists = [bool](Compose --profile funnel ps -a -q funnel 2>$null | Select-Object -First 1)
if (-not $funnelExists -and -not (Read-EnvValue "TS_AUTHKEY")) {
    $key = Read-AuthKey
    if ($key) { Set-EnvValue "TS_AUTHKEY" $key }
}
$useFunnel = $funnelExists -or [bool](Read-EnvValue "TS_AUTHKEY")

# --- 3. Build and start --------------------------------------------------------------------

Write-Step "Building and starting (the first time takes 5-15 minutes)"
if ($useFunnel) {
    Compose --profile funnel up -d --build
} else {
    Compose up -d --build
}
if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose failed (see above). Fix it and run setup again."
}

# --- 4. Sleep ------------------------------------------------------------------------------

if (-not $NoSleepPrompt) {
    Write-Step "Power"
    Write-Host "The site is offline while this PC sleeps."
    $answer = Read-Host "Stop this PC from going to sleep while it is plugged in? [Y/n]"
    if ($answer -notmatch "^[nN]") {
        & powercfg /change standby-timeout-ac 0
        & powercfg /change hibernate-timeout-ac 0
        Write-Host "Done. The screen can still turn off." -ForegroundColor Green
    }
}

# --- 5. Show the link ----------------------------------------------------------------------

Write-Step "Checking the site"
$startArgs = @{}
if (-not $useFunnel) { $startArgs["NoTunnel"] = $true }
# Throws, and so ends setup, if the site or the link does not come up.
& (Join-Path $Here "start-on-windows.ps1") @startArgs

$password = Read-EnvValue "POSTGRES_PASSWORD"
$hostname = Read-EnvValue "TS_HOSTNAME"
if (-not $hostname) { $hostname = "asigner-train" }
Write-Host ""
Write-Host "Send these to the owner privately (not in a public chat):" -ForegroundColor Green
if ($useFunnel) {
    Write-Host "  Database:    postgresql://asigner:$password@$($hostname):5432/asigner"
    Write-Host "               (reachable only from the owner's Tailscale devices)"
} else {
    Write-Host "  No public link yet: run setup again with a Tailscale auth key."
}
Write-Host ""
Write-Host "Nothing needs to be run after a restart, as long as Windows signs in (Docker Desktop"
Write-Host "starts then). After pulling new code, run setup-on-windows.cmd again."
