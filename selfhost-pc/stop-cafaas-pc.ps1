param([switch]$Quiet)
$PidFile = Join-Path $PSScriptRoot 'pids.json'
$Port = 4000
if (Test-Path $PidFile) {
  try {
    $data = Get-Content $PidFile -Raw | ConvertFrom-Json
    if ($data.port) { $Port = [int]$data.port }
    foreach ($procId in @($data.cloudflaredPid, $data.serverPid)) {
      if ($procId) {
        $p = Get-Process -Id ([int]$procId) -ErrorAction SilentlyContinue
        if ($p) {
          Stop-Process -Id ([int]$procId) -Force -ErrorAction SilentlyContinue
          if (-not $Quiet) { Write-Host "[OK] La joojiyay PID $procId ($($p.ProcessName))" -ForegroundColor Green }
        }
      }
    }
  } catch { }
  Remove-Item -Force $PidFile -ErrorAction SilentlyContinue
}
# Clean up any orphan node process still holding port 4000 so restarts never hit EADDRINUSE
try {
  $owners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
  foreach ($ownerId in $owners) {
    if ($ownerId -and $ownerId -ne 0) {
      $op = Get-Process -Id ([int]$ownerId) -ErrorAction SilentlyContinue
      if ($op -and $op.ProcessName -eq 'node') {
        Stop-Process -Id ([int]$ownerId) -Force -ErrorAction SilentlyContinue
        if (-not $Quiet) { Write-Host "[OK] La nadiifiyay orphan node PID $ownerId (port $Port)" -ForegroundColor Green }
      }
    }
  }
} catch { }
if (-not $Quiet) {
  Write-Host "CAFAAS PC Server & Cloudflare Tunnel waa la joojiyay." -ForegroundColor Yellow
}
