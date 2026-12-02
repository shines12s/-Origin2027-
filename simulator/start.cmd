@echo off
setlocal
cd /d "%~dp0"

set "NODE=node"
where node >nul 2>nul
if errorlevel 1 set "NODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"

if not exist "%NODE%" goto no_node

rem ????????????????? 3333 ?? EADDRINUSE
netstat -ano | findstr /r /c:"127.0.0.1:9130" | findstr /r /c:"LISTENING" >nul
if not errorlevel 1 goto already_running

if not exist "node_modules\aedes" goto install_deps

:run
echo starting simulator
echo.
echo   console  http://127.0.0.1:9130/
echo   client   run origin-2027\origin-2027.exe separately
echo.
echo   keep this window open. press Ctrl+C to stop.
echo.
"%NODE%" simulator\src\server.ts 2>&1
echo.
echo simulator exited with code %errorlevel%
pause
exit /b 0

:already_running
echo [INFO] simulator is already running on port 9130.
echo.
echo   console  http://127.0.0.1:9130/
echo.
echo   use stop.cmd to stop it first if you want a fresh start.
pause
exit /b 0

:install_deps
echo [1/2] installing dependencies...
call pnpm install
if errorlevel 1 goto fail_install
goto run

:no_node
echo [ERROR] node not found. Install Node.js 22+ or keep the DSH runtime path.
pause
exit /b 1

:fail_install
echo [ERROR] dependency install failed.
pause
exit /b 1
