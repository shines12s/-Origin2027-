@echo off
setlocal
echo stopping simulator on port 9130 ...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /r /c:"127.0.0.1:9130" ^| findstr /r /c:"LISTENING"') do (
  echo   kill pid %%a
  taskkill /F /PID %%a >nul 2>nul
)
echo done.
timeout /t 2 >nul
exit /b 0
