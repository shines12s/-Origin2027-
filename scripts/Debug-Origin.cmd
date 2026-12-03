@echo off
setlocal
cd /d "%~dp0"
title Origin 2027 - Debug Mode

rem ?? CDP ???????????????GPU ????????? 10fps?
set "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222"

echo Debug port: http://127.0.0.1:9222
echo.
echo launching Origin...
start "" "origin-client-build2\release\OriginClientRustVersion.exe"

echo.
echo keep this window open. press any key to close it.
pause >nul
