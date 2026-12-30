# Starts CAFAAS Backend API + Admin Web Panel (http://localhost:4000/admin)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Building CAFAAS Backend..." -ForegroundColor Cyan
Set-Location (Join-Path $root 'backend')
npm run build

if (-not (Test-Path (Join-Path $root 'admin-web\dist\index.html'))) {
  Write-Host "Building CAFAAS Admin Web Panel..." -ForegroundColor Cyan
  Set-Location (Join-Path $root 'admin-web')
  npm run build
  Set-Location (Join-Path $root 'backend')
}

Write-Host ""
Write-Host "CAFAAS Backend API -> http://localhost:4000" -ForegroundColor Green
Write-Host "CAFAAS Admin Panel -> http://localhost:4000/admin" -ForegroundColor Green
Write-Host ""
npm start
