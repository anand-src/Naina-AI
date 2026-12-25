@echo off
setlocal

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
pushd "%ROOT%" >nul 2>&1
if errorlevel 1 (
  echo [Naina AI] Could not access project directory: "%ROOT%"
  pause
  exit /b 1
)

set "ELECTRON_EXE=%ROOT%\node_modules\electron\dist\electron.exe"
set "MAIN_JS=%ROOT%\dist-electron\main.js"
set "DIST_HTML=%ROOT%\dist\index.html"

if not exist "%ELECTRON_EXE%" (
  echo [Naina AI] Electron binary is missing at:
  echo   "%ELECTRON_EXE%"
  echo Run "npm.cmd install" inside the project directory first.
  popd
  pause
  exit /b 1
)

if not exist "%DIST_HTML%" (
  echo [Naina AI] Production web UI build is missing at:
  echo   "%DIST_HTML%"
  echo Run "npm.cmd run desktop:build" inside the project directory first.
  popd
  pause
  exit /b 1
)

if not exist "%MAIN_JS%" (
  echo [Naina AI] Desktop runtime build is missing at:
  echo   "%MAIN_JS%"
  echo Run "npm.cmd run desktop:build" inside the project directory first.
  popd
  pause
  exit /b 1
)

start "Naina AI" /D "%ROOT%" "%ELECTRON_EXE%" "%MAIN_JS%"
popd
exit /b 0
