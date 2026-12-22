@echo off
rem Sunum notlari overlay'ini tek tikla baslatir.
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
if not exist "node_modules\electron\dist\electron.exe" (
  echo Ilk kurulum yapiliyor, biraz surebilir...
  call npm install
  if errorlevel 1 (
    echo Kurulum basarisiz. Node.js kurulu mu? https://nodejs.org
    pause
    exit /b 1
  )
)
if not exist ".env" (
  echo .env dosyasi yok. .env.example dosyasini .env olarak kopyalayip DEEPGRAM_API_KEY'i doldur.
  pause
  exit /b 1
)
start "" "node_modules\electron\dist\electron.exe" .
