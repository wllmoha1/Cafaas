@echo off
title CAFAAS Desktop Auto-Sender
cd /d "%~dp0"

if not exist "node_modules" (
  echo Ku rakibaya xirmooyinka Desktop Sender...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo Khalad ayaa ka dhacay npm install! Hubi in Node.js rakiban yahay.
    pause
    exit /b 1
  )
)

echo Bilaabaya CAFAAS Desktop Auto-Sender (http://127.0.0.1:4555)...
start "CAFAAS Sender Engine" /min cmd /c "node server.js"
timeout /t 2 /nobreak >nul

set "URL=http://127.0.0.1:4555"
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=%URL%
) else if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=%URL%
) else (
  start "" %URL%
)
