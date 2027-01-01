@echo off
title CAFAAS PC Server Status
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$u = ''; if (Test-Path 'current_url.txt') { $u = (Get-Content 'current_url.txt' -Raw).Trim() }; Write-Host '=== LOCAL ==='; try { $r = Invoke-WebRequest 'http://127.0.0.1:4000/api/health' -UseBasicParsing -TimeoutSec 5; Write-Host ('OK ' + $r.StatusCode + ' ' + $r.Content) -ForegroundColor Green } catch { Write-Host 'LOCAL OFFLINE' -ForegroundColor Red }; if ($u) { Write-Host ''; Write-Host ('=== PUBLIC: ' + $u + ' ==='); try { $p = Invoke-WebRequest ($u + '/api/health') -UseBasicParsing -TimeoutSec 8; Write-Host ('OK ' + $p.StatusCode + ' ' + $p.Content) -ForegroundColor Green } catch { Write-Host 'PUBLIC TUNNEL ERROR' -ForegroundColor Red }; Write-Host ('Admin: ' + $u + '/admin/') }"
pause
