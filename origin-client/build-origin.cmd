@echo off
setlocal
cd /d "%~dp0"

set "ROOT=%~dp0"
set "NODE=node"
where node >nul 2>nul
if errorlevel 1 set "NODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"

if not exist "%NODE%" goto no_node

echo [1/3] generate mqtt proto json
"%NODE%" "scripts\generate-mqtt-proto-json.mjs"
if errorlevel 1 goto fail

echo [2/3] build frontend
"%NODE%" "node_modules\vite\bin\vite.js" build
if errorlevel 1 goto fail

echo [3/3] build rust client
pushd src-tauri
cargo build --offline
set "CODE=%errorlevel%"
popd
if not "%CODE%"=="0" goto fail

echo.
echo done: src-tauri\target\debug\OriginClientRustVersion.exe
pause
exit /b 0

:no_node
echo [ERROR] node not found
pause
exit /b 1

:fail
echo [ERROR] build failed
pause
exit /b 1
