@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>&1
if errorlevel 1 (
  echo Python was not found. Install Python 3 or run this from the NELA project terminal.
  pause
  exit /b 1
)

start "NELA Server - keep this window open" cmd /k python -u server.py

for /l %%I in (1,1,30) do (
  curl.exe --silent --fail http://127.0.0.1:8766/api/status >nul 2>&1
  if not errorlevel 1 goto :ready
  timeout /t 1 /nobreak >nul
)

echo NELA did not start. Check the NELA Server window for an error.
pause
exit /b 1

:ready
start "" http://127.0.0.1:8766/
echo NELA is running. Keep the NELA Server window open while you use it.
timeout /t 4 /nobreak >nul

