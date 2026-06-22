@echo off
rem One-click launcher for SKS Redactor.
rem Serves this folder over http://localhost:8137 and opens it in your browser.
rem (The app MUST be served over http -- opening index.html directly does not work.)

cd /d "%~dp0"

echo Starting SKS Redactor server on http://localhost:8137
echo Keep the server window that opens -- close it when you are done.
echo.

rem Start the static server in its own window (port 8137 = a fresh origin, no old cache).
start "SKS Redactor server (keep open)" cmd /k py -m http.server 8137

rem Give the server a moment, then open the browser.
timeout /t 2 /nobreak >nul
start "" "http://localhost:8137/"

echo If your browser did not open, go to:  http://localhost:8137/
echo You can close this window.
timeout /t 4 /nobreak >nul
