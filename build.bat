@echo off
setlocal
cd /d "%~dp0"
call scripts\dev\node.bat %*
if errorlevel 1 goto failed
"%NODE%" scripts\dev\build.mjs %*
if not errorlevel 1 exit /b 0
:failed
if not defined AUTO pause
exit /b 1
