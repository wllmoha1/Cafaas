@echo off
title Enable CAFAAS Auto-Start on Windows Login
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $startup = [Environment]::GetFolderPath('Startup'); $lnk = $ws.CreateShortcut((Join-Path $startup 'CAFAAS-PC-Server.lnk')); $lnk.TargetPath = 'powershell.exe'; $lnk.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File \"' + '%~dp0start-cafaas-pc.ps1' + '\"'; $lnk.WorkingDirectory = '%~dp0'; $lnk.Save(); Write-Host 'OK: CAFAAS PC Server wuxuu si otomaatig ah u bilaabmayaa marka Windows shidmo!' -ForegroundColor Green"
pause
