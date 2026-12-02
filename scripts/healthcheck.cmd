@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0healthcheck.ps1" %*
if errorlevel 1 (
  echo.
  echo run with -Fix to start missing services:
  echo   healthcheck.cmd -Fix -LaunchDesktop
)
pause
exit /b %ERRORLEVEL%
