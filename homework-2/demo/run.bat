@echo off
rem One-command demo (Windows): installs dependencies on the first run, starts the app on
rem port 3000 and imports the three sample files, so the UI opens with 100 tickets.
rem
rem   demo\run.bat                  http://localhost:3000
rem   set PORT=4000 && demo\run.bat another port
rem
rem The app runs in this window: press Ctrl+C to stop it. Data is in memory, so the next
rem run starts empty and imports the samples again.
setlocal enabledelayedexpansion
cd /d "%~dp0.."
if "%PORT%"=="" set PORT=3000
set "BASE=http://localhost:%PORT%"

if /i "%~1"=="--import-only" goto import_samples

where node >nul 2>nul || (echo error: Node.js 22 or newer is required but was not found 1>&2 & exit /b 1)
where npm >nul 2>nul || (echo error: npm is required but was not found 1>&2 & exit /b 1)
where curl >nul 2>nul || (echo error: curl is required. It ships with Windows 10 and later. 1>&2 & exit /b 1)
node -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" || (echo error: Node.js 22 or newer is required 1>&2 & exit /b 1)

if not exist node_modules (
  echo First run: installing dependencies...
  call npm install || exit /b 1
)

curl -s -m 2 "%BASE%/health" >nul 2>nul && (
  echo error: something already answers at %BASE%. Stop it first, or use another port with: set PORT=4000
  exit /b 1
)

rem Import the samples from a background copy of this script while the app runs in this window.
start "" /b cmd /c call "%~f0" --import-only
call npm start
exit /b %errorlevel%

:import_samples
set /a tries=0
:wait_loop
curl -s -m 2 "%BASE%/health" >nul 2>nul && goto ready
set /a tries+=1
if !tries! geq 60 (
  echo error: the app did not start within 60 s. Samples not imported. 1>&2
  exit /b 1
)
ping -n 2 127.0.0.1 >nul
goto wait_loop

:ready
echo Importing the sample files...
for %%f in (sample_tickets.csv sample_tickets.json sample_tickets.xml) do (
  set "STATUS="
  for /f %%s in ('curl -s -o nul -w "%%{http_code}" -F "file=@tests/fixtures/%%f" "%BASE%/tickets/import"') do set "STATUS=%%s"
  echo   %%f -^> HTTP !STATUS!
)
set "TOTAL="
for /f "tokens=2 delims= " %%t in ('curl -s -D - -o nul "%BASE%/tickets" ^| findstr /i "X-Total-Count"') do set "TOTAL=%%t"
echo Ready: !TOTAL! tickets. Open %BASE% in your browser. Press Ctrl+C in the app window to stop it.
exit /b 0
