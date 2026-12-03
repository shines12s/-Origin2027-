@echo off
setlocal
cd /d "%~dp0"
title Origin 2027 Desktop

echo [1/3] checking simulator...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0healthcheck.ps1" -Fix

echo [2/3] starting Origin desktop...
rem Do NOT disable GPU: software rendering drops video to ~10 fps and makes buttons feel frozen.
set "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="
set "EXE=%~dp0origin-client-build2\release\OriginClientRustVersion.exe"
if not exist "%EXE%" set "EXE=%~dp0origin-client-build2\release\OriginClientRustVersion.exe"
start "" "%EXE%"

echo [3/3] waiting for window...
timeout /t 8 >nul
tasklist /FI "IMAGENAME eq OriginClientRustVersion.exe" | find /I "OriginClientRustVersion.exe" >nul
if errorlevel 1 (
  echo [ERROR] Origin exited. See: %TEMP%\origin-boot-error.log
  echo.
  type "%TEMP%\origin-boot-error.log" 2>nul
  pause
) else (
  echo Origin desktop started.
  timeout /t 3 >nul
)
exit /b 0
