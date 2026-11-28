@echo off
rem Starts the Banking Transactions API with demo data (demo\sample-data.json).
rem Usage: demo\run.bat                           (from anywhere)
rem        set "PORT=4000" && demo\run.bat       (custom port; the quotes keep a
rem                                               trailing space out of PORT)
setlocal

cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js 22 or newer: https://nodejs.org 1>&2
  exit /b 1
)

for /f %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 22 (
  echo Node.js 22 or newer is required. 1>&2
  exit /b 1
)

if not exist node_modules (
  echo Installing dependencies...
  call npm install --no-audit --no-fund
  if errorlevel 1 exit /b 1
)

set SEED=true
if "%PORT%"=="" set PORT=3000
echo Starting API on http://localhost:%PORT% with demo data (Ctrl+C to stop)
node src\server.js
