param([switch]$Quiet)
$PidFile = Join-Path $PSScriptRoot 'pids.json'
if (Test-Path $PidFile) {
  try {
    $data = Get-Content $PidFile -Raw | ConvertFrom-Json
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
if (-not $Quiet) {
  Write-Host "CAFAAS PC Server & Cloudflare Tunnel waa la joojiyay." -ForegroundColor Yellow
}
