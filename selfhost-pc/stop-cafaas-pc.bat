@echo off
title Stop CAFAAS PC Server
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-cafaas-pc.ps1"
pause
