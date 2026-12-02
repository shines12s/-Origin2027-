@echo off
setlocal
cd /d "%~dp0"

rem Legacy entry point (kept for the old desktop shortcut).
rem Delegates to Start-Origin-2027.cmd:
rem   healthcheck -Fix  ->  simulator + web backend
rem   launch desktop exe ->  fallback to browser UI
call "%~dp0Start-Origin-2027.cmd"
exit /b %ERRORLEVEL%
