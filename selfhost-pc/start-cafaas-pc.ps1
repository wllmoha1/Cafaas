param(
  [ValidateSet('auto', 'cloudflare', 'ssh', 'local')]
  [string]$TunnelMode = 'auto'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$SelfDir = $PSScriptRoot
$LogsDir = Join-Path $SelfDir 'logs'
$EnvFile = Join-Path $SelfDir '.env'
$PidFile = Join-Path $SelfDir 'pids.json'
$UrlFile = Join-Path $SelfDir 'current_url.txt'
$Cloudflared = Join-Path $SelfDir 'cloudflared.exe'
$BackendDir = Join-Path $Root 'backend'
$BackendEntry = Join-Path $BackendDir 'dist\server.js'
$DbPath = Join-Path $BackendDir 'data\cafaas.sqlite'

New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $DbPath) | Out-Null

function Write-Utf8NoBom([string]$Path, [string]$Content) {
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function New-RandomHex([int]$Bytes = 32) {
  $buf = New-Object byte[] $Bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($buf)
  $rng.Dispose()
  return ([System.BitConverter]::ToString($buf) -replace '-', '').ToLowerInvariant()
}

# 1) Create private .env on first run with strong random secrets (never overwrites existing file)
if (-not (Test-Path $EnvFile)) {
  $jwt = New-RandomHex 32
  $wh = New-RandomHex 24
  $envContent = (@(
    "PORT=4000"
    "NODE_ENV=production"
    "JWT_SECRET=$jwt"
    "PAYMENT_WEBHOOK_SECRET=$wh"
    "DATABASE_PATH=$DbPath"
    "CORS_ORIGIN=*"
    "SMS_SENDER_ID=CAFAAS"
    "CF_TUNNEL_TOKEN="
    "PUBLIC_BASE_URL="
  ) -join "`n") + "`n"
  Write-Utf8NoBom -Path $EnvFile -Content $envContent
  Write-Host "[OK] Waxaa la abuuray selfhost-pc\.env oo leh sir cusub oo ammaan ah." -ForegroundColor Green
}

# 2) Load .env into current process environment
$cfg = @{}
foreach ($line in Get-Content $EnvFile) {
  $t = $line.Trim()
  if (-not $t -or $t.StartsWith('#') -or -not $t.Contains('=')) { continue }
  $parts = $t.Split('=', 2)
  $k = $parts[0].Trim()
  $v = $parts[1].Trim()
  $cfg[$k] = $v
  [Environment]::SetEnvironmentVariable($k, $v, 'Process')
}

$Port = if ($cfg['PORT']) { $cfg['PORT'] } else { '4000' }
if (-not $env:DATABASE_PATH) { $env:DATABASE_PATH = $DbPath }
if (-not $env:NODE_ENV) { $env:NODE_ENV = 'production' }

# Stop any previous CAFAAS PC processes cleanly
$stopScript = Join-Path $SelfDir 'stop-cafaas-pc.ps1'
if (Test-Path $stopScript) {
  & $stopScript -Quiet
}

# Ensure backend dist exists
if (-not (Test-Path $BackendEntry)) {
  Write-Host "[BUILD] backend\dist\server.js lama helin — dhisayaa..." -ForegroundColor Yellow
  Push-Location $BackendDir
  npm run build
  Pop-Location
}

# 3) Start CAFAAS Node backend (0.0.0.0:4000)
$serverOut = Join-Path $LogsDir 'server.out.log'
$serverErr = Join-Path $LogsDir 'server.err.log'
Remove-Item -Force $serverOut, $serverErr -ErrorAction SilentlyContinue

$nodeExe = (Get-Command node -ErrorAction Stop).Source
$serverProc = Start-Process -FilePath $nodeExe `
  -ArgumentList @('dist/server.js') `
  -WorkingDirectory $BackendDir `
  -WindowStyle Hidden `
  -RedirectStandardOutput $serverOut `
  -RedirectStandardError $serverErr `
  -PassThru

$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 500
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 3
    if ($r.StatusCode -eq 200) { $healthy = $true; break }
  } catch { }
}
if (-not $healthy) {
  Write-Host "[ERROR] Server-ka maxalliga ah wuu ku guuldareystay inuu bilaabo. Fiiri logs\server.err.log" -ForegroundColor Red
  if (Test-Path $serverErr) { Get-Content $serverErr -Tail 20 }
  exit 1
}
Write-Host "[OK] CAFAAS Backend wuxuu ka shaqeynayaa http://127.0.0.1:$Port" -ForegroundColor Green

# Detect LAN IP for local Wi-Fi testing
$lanIp = ''
try {
  $lanIp = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
    $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown'
  } | Select-Object -First 1).IPAddress
} catch { }

# 4) Start Public HTTPS Tunnel (Cloudflare if binary present, else built-in Windows SSH localhost.run!)
$cfOut = Join-Path $LogsDir 'tunnel.out.log'
$cfErr = Join-Path $LogsDir 'tunnel.err.log'
Remove-Item -Force $cfOut, $cfErr, $UrlFile -ErrorAction SilentlyContinue

$token = $cfg['CF_TUNNEL_TOKEN']
$publicUrl = $cfg['PUBLIC_BASE_URL']
$cfProc = $null
$usedEngine = 'local'

$useCloudflare = ($TunnelMode -eq 'cloudflare' -or ($TunnelMode -eq 'auto' -and (Test-Path $Cloudflared)))
$useSsh = ($TunnelMode -eq 'ssh' -or ($TunnelMode -eq 'auto' -and -not $useCloudflare))

if ($useCloudflare -and (Test-Path $Cloudflared)) {
  if ($token -and $token.Length -gt 20) {
    $cfProc = Start-Process -FilePath $Cloudflared `
      -ArgumentList @('tunnel', '--no-autoupdate', '--protocol', 'http2', 'run', '--token', $token) `
      -WorkingDirectory $SelfDir `
      -WindowStyle Hidden `
      -RedirectStandardOutput $cfOut `
      -RedirectStandardError $cfErr `
      -PassThru
    $usedEngine = 'cloudflare-named'
    Start-Sleep -Seconds 3
  } else {
    $cfProc = Start-Process -FilePath $Cloudflared `
      -ArgumentList @('tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', "http://127.0.0.1:$Port") `
      -WorkingDirectory $SelfDir `
      -WindowStyle Hidden `
      -RedirectStandardOutput $cfOut `
      -RedirectStandardError $cfErr `
      -PassThru
    $usedEngine = 'cloudflare-quick'
    $publicUrl = ''
    for ($i = 0; $i -lt 50; $i++) {
      Start-Sleep -Milliseconds 500
      $text = ''
      if (Test-Path $cfErr) { $text += (Get-Content $cfErr -Raw -ErrorAction SilentlyContinue) }
      if (Test-Path $cfOut) { $text += "`n" + (Get-Content $cfOut -Raw -ErrorAction SilentlyContinue) }
      if ($text -match '(https://[a-z0-9-]+\.trycloudflare\.com)') {
        $publicUrl = $Matches[1]
        break
      }
    }
  }
} elseif ($useSsh) {
  $sshCmd = Get-Command ssh -ErrorAction SilentlyContinue
  if ($sshCmd) {
    $cfProc = Start-Process -FilePath $sshCmd.Source `
      -ArgumentList @('-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes', '-T', '-R', "80:127.0.0.1:$Port", 'nokey@localhost.run') `
      -WorkingDirectory $SelfDir `
      -WindowStyle Hidden `
      -RedirectStandardOutput $cfOut `
      -RedirectStandardError $cfErr `
      -PassThru
    $usedEngine = 'ssh-localhost.run'
    $publicUrl = ''
    for ($i = 0; $i -lt 45; $i++) {
      Start-Sleep -Milliseconds 500
      $text = ''
      if (Test-Path $cfOut) { $text += (Get-Content $cfOut -Raw -ErrorAction SilentlyContinue) }
      if (Test-Path $cfErr) { $text += "`n" + (Get-Content $cfErr -Raw -ErrorAction SilentlyContinue) }
      if ($text -match '(https://[a-z0-9-]+\.lhr\.life)') {
        $publicUrl = $Matches[1]
        break
      }
    }
  }
}

if ($publicUrl) {
  $cleanUrl = $publicUrl.TrimEnd('/')
  Write-Utf8NoBom -Path $UrlFile -Content ($cleanUrl + "`n")

  # Auto-publish live HTTPS URL to public server.json (STRICT UTF-8 WITHOUT BOM!) so ALL mobile APKs auto-discover it forever
  try {
    $ServerJsonPath = Join-Path $Root 'server.json'
    $prevUrl = ''
    $prevHadBom = $false
    if (Test-Path $ServerJsonPath) {
      try {
        $rawBytes = [System.IO.File]::ReadAllBytes($ServerJsonPath)
        if ($rawBytes.Length -ge 3 -and $rawBytes[0] -eq 239 -and $rawBytes[1] -eq 187 -and $rawBytes[2] -eq 191) {
          $prevHadBom = $true
        }
        $prevText = [System.Text.Encoding]::UTF8.GetString($rawBytes).TrimStart([char]0xFEFF)
        $prevObj = $prevText | ConvertFrom-Json
        $prevUrl = [string]$prevObj.apiUrl
      } catch { }
    }
    if ($prevHadBom -or ($prevUrl.TrimEnd('/') -ne $cleanUrl)) {
      $isoNow = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
      $modeLabel = if ($usedEngine -eq 'cloudflare-named') { 'pc-named' } else { 'pc-selfhost' }
      $jsonBody = (@{
        apiUrl = $cleanUrl
        updatedAt = $isoNow
        mode = $modeLabel
      } | ConvertTo-Json) -replace "`r`n", "`n"
      Write-Utf8NoBom -Path $ServerJsonPath -Content ($jsonBody + "`n")

      Write-Host "[SYNC] Cusbooneysiinayaa server.json ee GitHub si apps-ku u helaan URL-ka cusub..." -ForegroundColor Cyan
      Push-Location $Root
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = 'Continue'
      try {
        $env:GIT_TERMINAL_PROMPT = '0'
        cmd /c "git -c core.autocrlf=false add server.json >nul 2>&1"
        cmd /c "git -c core.autocrlf=false commit --only server.json -m ""chore: update live CAFAAS server URL"" >nul 2>&1"
        cmd /c "git push origin main >nul 2>&1"
        $pushExit = $LASTEXITCODE
      } finally {
        $ErrorActionPreference = $prevEap
        Pop-Location
      }
      if ($pushExit -eq 0) {
        try {
          Invoke-WebRequest -Uri 'https://purge.jsdelivr.net/gh/wllmoha1/Cafaas@main/server.json' -UseBasicParsing -TimeoutSec 8 | Out-Null
        } catch { }
        Write-Host "[OK] server.json waa la riixay (UTF-8 no-BOM + jsDelivr purge)! 3-da app si otomaatig ah ayay ugu xirmayaan URL-ka cusub." -ForegroundColor Green
      } else {
        Write-Host "[DIGNIIN] git push wuu fashilmay (internet-ka hubi). Apps-ku wali waxay sugayaan URL-kii hore ee server.json." -ForegroundColor Yellow
      }
    } else {
      Write-Host "[OK] server.json horey ayuu u lahaa URL-kan." -ForegroundColor Green
    }
  } catch {
    Write-Host "[DIGNIIN] Auto-publish server.json: $_" -ForegroundColor Yellow
  }
}

$pidsJson = (@{
  serverPid = $serverProc.Id
  cloudflaredPid = if ($cfProc) { $cfProc.Id } else { $null }
  tunnelEngine = $usedEngine
  port = [int]$Port
  publicUrl = $publicUrl
  startedAt = (Get-Date).ToString('o')
} | ConvertTo-Json) -replace "`r`n", "`n"
Write-Utf8NoBom -Path $PidFile -Content ($pidsJson + "`n")

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  CAFAAS PC SERVER — SHAQEYNAYA (`$0/bil, 0 Limited Access)" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  Local Admin : http://localhost:$Port/admin/"
if ($lanIp) {
  Write-Host "  Wi-Fi Admin : http://${lanIp}:$Port/admin/"
}
Write-Host "  Tunnel Mode : $usedEngine"
if ($publicUrl) {
  Write-Host "  Public URL  : $publicUrl" -ForegroundColor Yellow
  Write-Host "  Public Admin: $publicUrl/admin/" -ForegroundColor Yellow
  try { Set-Clipboard -Value $publicUrl } catch { }
  Write-Host "  (Public URL waa lagu koobiyay clipboard-kaaga!)" -ForegroundColor Gray
} else {
  Write-Host "  [DIGNIIN] Public HTTPS Tunnel wali lama helin (internet-ku wuu gaabiyaa)." -ForegroundColor Yellow
  Write-Host "  Fiiri logs\tunnel.err.log ama ku soo deji cloudflared.exe markii internet-ku fiicnaado." -ForegroundColor Gray
}
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  Joojinta: ku dhufo stop-cafaas-pc.bat"
Write-Host ""
