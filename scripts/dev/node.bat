@echo off
rem Called from the project root. Keep the chosen Node and npm on PATH.
set "NODE="
set "AUTO="
for %%A in (%*) do if /i "%%~A"=="--yes" set "AUTO=1"
call :findNode
if defined NODE goto ready
echo FlowRead needs Node.js 22.18 or newer.
if defined AUTO goto install
choice /m "Install Node.js LTS with winget"
if errorlevel 2 exit /b 1
:install
winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
if errorlevel 1 goto missing
call :findNode
if not defined NODE goto missing
:ready
for %%F in ("%NODE%") do set "PATH=%%~dpF;%PATH%"
set "ELECTRON_RUN_AS_NODE="
exit /b 0

:findNode
for /f "delims=" %%F in ('where.exe node.exe 2^>nul') do call :tryNode "%%F"
call :tryNode "%ProgramFiles%\nodejs\node.exe"
call :tryNode "%LocalAppData%\Programs\nodejs\node.exe"
exit /b 0

:tryNode
if defined NODE exit /b 0
if not exist "%~1" exit /b 0
"%~1" -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a>22 || a===22 && b>=18 ? 0 : 1)" >nul 2>&1
if not errorlevel 1 set "NODE=%~1"
exit /b 0

:missing
echo Install Node.js LTS from https://nodejs.org and try again.
exit /b 1
