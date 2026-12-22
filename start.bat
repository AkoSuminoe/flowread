@echo off
rem Starts FlowRead from this folder.
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
if not exist "node_modules\electron\dist\electron.exe" (
  echo Installing FlowRead, this can take a minute...
  call npm install
  if errorlevel 1 (
    echo Installation failed. Is Node.js installed? https://nodejs.org
    pause
    exit /b 1
  )
)
start "" "node_modules\electron\dist\electron.exe" .
