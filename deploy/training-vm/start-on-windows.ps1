<#
.SYNOPSIS
  Starts the training site on a Windows PC and shows the link to share.

.DESCRIPTION
  For running this folder's Docker stack on Windows instead of a VM, with either Docker Desktop
  or Docker Engine inside WSL. With Docker Desktop the site comes back by itself after a restart
  and this only shows the link; with Docker inside WSL, run it after every restart (or
  double-click start-on-windows.cmd next to it). It:
    1. with Docker Desktop: starts it if it is not running. With Docker inside WSL: starts WSL
       in the background and keeps it running (WSL otherwise stops when idle, taking the
       containers with it),
    2. waits until https://localhost/train answers (on HTTPS_PORT from .env, if set),
    3. starts the public link, unless -NoTunnel:
         - Tailscale Funnel when it is set up (TS_AUTHKEY in .env, or the funnel container
           already exists): a permanent https://<name>.<tailnet>.ts.net link,
         - otherwise the quick tunnel: a trycloudflare.com link that changes on every start,
    4. prints the link and the access code, and copies the link to the clipboard.

  Setup comes first. Docker Desktop: setup-on-windows.ps1 does it. Docker inside WSL: WSL with
  Ubuntu, Docker Engine inside it, .env filled in, and one "docker compose up -d --build"
  (see README.md).

.PARAMETER Distro
  The WSL distribution that has Docker, when Docker Desktop is not installed. Default: Ubuntu-22.04.

.PARAMETER NoTunnel
  Do not start a public link; only this PC can reach the site.

.PARAMETER QuickTunnel
  Use the quick tunnel even when Tailscale Funnel is set up.

.PARAMETER StopTunnel
  Take the public link (Funnel or quick tunnel) offline and exit. The site keeps running on this PC.
#>
param(
    [string]$Distro = "Ubuntu-22.04",
    [switch]$NoTunnel,
    [switch]$QuickTunnel,
    [switch]$StopTunnel
)

# Not "Stop": in Windows PowerShell 5.1, anything docker writes to stderr (such as compose's
# progress lines) would then abort the script. Failures are checked explicitly instead.
$ErrorActionPreference = "Continue"
$Here = $PSScriptRoot
$EnvFile = Join-Path $Here ".env"

# Docker Desktop puts docker.exe on the Windows PATH; Docker Engine inside WSL does not.
$UseWsl = -not (Get-Command docker -ErrorAction SilentlyContinue)

function Docker([string[]]$Arguments) {
    if ($UseWsl) {
        # Inside WSL, as root so the docker group does not matter.
        & wsl.exe -d $Distro --cd $Here -u root -- docker @Arguments
    } else {
        & docker @Arguments
    }
}

function Compose([string[]]$Arguments) {
    # Runs "docker compose" with this folder's docker-compose.yml and .env.
    if ($UseWsl) {
        Docker (@("compose") + $Arguments)
    } else {
        Docker (@("compose", "-f", (Join-Path $Here "docker-compose.yml")) + $Arguments)
    }
}

function Read-EnvValue([string]$Name) {
    $line = Get-Content $EnvFile | Where-Object { $_ -match "^$Name=" } | Select-Object -First 1
    if ($line) { return ($line -replace "^$Name=", "").Trim() }
    return ""
}

function Wait-ForPage([string]$Url, [int]$Tries, [switch]$Insecure) {
    # curl.exe ships with Windows. -k only for Caddy's self-signed certificate on localhost.
    $flags = if ($Insecure) { "-sk" } else { "-s" }
    for ($i = 0; $i -lt $Tries; $i++) {
        $status = & curl.exe $flags -o NUL -w "%{http_code}" --max-time 8 $Url 2>$null
        if ($status -eq "200") { return $true }
        Start-Sleep -Seconds 3
    }
    return $false
}

if (-not (Test-Path $EnvFile)) {
    throw "No .env in $Here. Copy .env.example to .env and fill it in first (see README.md)."
}

if ($StopTunnel) {
    Compose @("--profile", "quick-tunnel", "--profile", "funnel", "stop", "quick-tunnel", "funnel") 2>$null | Out-Null
    Write-Host "Public link is offline. The site still runs on this PC." -ForegroundColor Yellow
    exit 0
}

# 1. Get Docker running.
if ($UseWsl) {
    # Keep WSL running. One hidden "sleep infinity" is enough; do not start a second.
    $keeper = Get-CimInstance Win32_Process -Filter "name='wsl.exe'" |
        Where-Object { $_.CommandLine -match "sleep infinity" -and $_.CommandLine -match [regex]::Escape($Distro) }
    if ($keeper) {
        Write-Host "WSL is already being kept running."
    } else {
        Write-Host "Starting WSL ($Distro) in the background..."
        Start-Process wsl.exe -ArgumentList "-d", $Distro, "-u", "root", "--exec", "sleep", "infinity" -WindowStyle Hidden
    }
} else {
    & docker info *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Starting Docker Desktop..."
        $desktop = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
        if (Test-Path $desktop) { Start-Process $desktop }
        for ($i = 0; $i -lt 60; $i++) {
            Start-Sleep -Seconds 3
            & docker info *> $null
            if ($LASTEXITCODE -eq 0) { break }
        }
        if ($LASTEXITCODE -ne 0) { throw "Docker Desktop did not start. Open it and run this again." }
    }
}

# 2. Wait for the site. Its containers start with Docker.
$httpsPort = Read-EnvValue "HTTPS_PORT"
$local = if ($httpsPort -and $httpsPort -ne "443") { "https://localhost:$httpsPort" } else { "https://localhost" }
Write-Host "Waiting for $local/train ..."
if (-not (Wait-ForPage "$local/train" 60 -Insecure)) {
    Write-Host "The site did not come up. Containers:" -ForegroundColor Red
    Compose @("--profile", "quick-tunnel", "--profile", "funnel", "ps", "-a")
    throw "Check the containers above; 'docker compose logs server' shows server errors."
}
Write-Host "Site is up: $local/train" -ForegroundColor Green

$code = Read-EnvValue "TRAINING_ACCESS_CODE"

if ($NoTunnel) {
    Write-Host "Access code: $code"
    exit 0
}

# 3. Pick the public link. Funnel once it has been set up: an auth key in .env, or a funnel
# container from an earlier start (its login is kept, so the key may since have been blanked).
$funnelExists = [bool](Compose @("--profile", "funnel", "ps", "-a", "-q", "funnel") 2>$null | Select-Object -First 1)
$useFunnel = (-not $QuickTunnel) -and ((Read-EnvValue "TS_AUTHKEY") -or $funnelExists)

if ($useFunnel) {
    Write-Host "Starting Tailscale Funnel..."
    # Only one public link at a time.
    Compose @("--profile", "quick-tunnel", "stop", "quick-tunnel") 2>$null | Out-Null
    Compose @("--profile", "funnel", "up", "-d", "funnel") 2>$null | Out-Null

    $link = $null
    $state = $null
    for ($i = 0; $i -lt 30; $i++) {
        $json = (Compose @("exec", "-T", "funnel", "tailscale", "status", "--json") 2>$null) -join "`n"
        try { $status = $json | ConvertFrom-Json } catch { $status = $null }
        if ($status) {
            $state = $status.BackendState
            if ($state -eq "Running" -and $status.Self.DNSName) {
                $link = "https://" + $status.Self.DNSName.TrimEnd(".")
                break
            }
            if ($state -eq "NeedsLogin") { break }
        }
        Start-Sleep -Seconds 2
    }
    if ($state -eq "NeedsLogin") {
        throw "Tailscale is not logged in. Put a fresh auth key in TS_AUTHKEY in .env and run this again (README.md, 'Tailscale Funnel')."
    }
    if (-not $link) {
        throw "Tailscale did not come up. See: docker compose logs funnel"
    }

    # The first start fetches a certificate for the name, which can take a minute.
    Write-Host "Waiting for $link/train ..."
    if (-not (Wait-ForPage "$link/train" 40)) {
        Write-Host "The link does not answer yet. Funnel settings:" -ForegroundColor Yellow
        Compose @("exec", "-T", "funnel", "tailscale", "funnel", "status")
        throw "Check that HTTPS and Funnel are allowed for your tailnet (README.md, 'Tailscale Funnel'), then: docker compose logs funnel"
    }

    Set-Clipboard -Value "$link"
    Write-Host ""
    Write-Host "Share this (it stays the same after restarts):" -ForegroundColor Green
    Write-Host "  Link:        $link   (copied to the clipboard)"
    Write-Host "  Access code: $code"
    Write-Host ""
    Write-Host "To take it offline:  .\start-on-windows.ps1 -StopTunnel"
    exit 0
}

# Quick tunnel (a no-op if it is already running); wait for its link.
Write-Host "Starting the quick tunnel..."
Compose @("--profile", "quick-tunnel", "up", "-d", "quick-tunnel") 2>$null | Out-Null
# The container's log keeps links from earlier starts, so read only since its latest start.
$id = (Compose @("ps", "-q", "quick-tunnel") | Select-Object -First 1)
if (-not $id) { throw "The quick-tunnel container is not running. Try: docker compose --profile quick-tunnel up -d" }
$since = (Docker @("inspect", "-f", "{{.State.StartedAt}}", $id.Trim())) | Select-Object -First 1
$link = $null
for ($i = 0; $i -lt 45; $i++) {
    $log = (Compose @("logs", "--no-log-prefix", "--since", $since.Trim(), "quick-tunnel") 2>&1) -join "`n"
    $found = [regex]::Matches($log, "https://[a-z0-9-]+\.trycloudflare\.com")
    if ($found.Count -gt 0 -and $log -match "Registered tunnel connection") {
        $link = $found[$found.Count - 1].Value
        break
    }
    Start-Sleep -Seconds 2
}
if (-not $link) {
    throw "The quick tunnel did not report a link. See: docker compose logs quick-tunnel"
}

# Cloudflare can take a few seconds before a new link answers.
Wait-ForPage "$link/train" 10 | Out-Null

Set-Clipboard -Value "$link"
Write-Host ""
Write-Host "Share this with your friend:" -ForegroundColor Green
Write-Host "  Link:        $link   (copied to the clipboard)"
Write-Host "  Access code: $code"
Write-Host ""
Write-Host "The link changes whenever the tunnel restarts. For one that does not, set up"
Write-Host "Tailscale Funnel (README.md). To take it offline:"
Write-Host "  .\start-on-windows.ps1 -StopTunnel"
