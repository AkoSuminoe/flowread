@echo off
setlocal
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
if exist "node_modules\electron\dist\electron.exe" goto launch
call scripts\dev\node.bat
if errorlevel 1 goto failed
if not exist "node_modules\" (
  call npm.cmd ci
  if errorlevel 1 goto failed
  if not exist "node_modules\electron\dist\electron.exe" "%NODE%" node_modules\electron\install.js
)
if not exist "node_modules\electron\dist\electron.exe" goto failed
:launch
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0
:failed
echo Could not start FlowRead. Run build.bat to check your installation.
pause
exit /b 1
