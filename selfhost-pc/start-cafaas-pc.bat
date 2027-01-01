@echo off
title CAFAAS Self-Hosted PC Server
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-cafaas-pc.ps1"
echo.
echo Ku dhufo fure si aad u xirto daaqaddan (server-ku wuu sii shaqeynayaa gadaasha!).
pause
