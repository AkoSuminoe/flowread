@echo off
setlocal
cd /d "%~dp0"
call scripts\dev\node.bat %*
if errorlevel 1 goto failed
"%NODE%" scripts\release\release.mjs %*
if errorlevel 1 goto failed
if not defined AUTO pause
exit /b 0
:failed
if not defined AUTO pause
exit /b 1
