@echo off
cd /d "%~dp0"
start "" /b node desk.mjs
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8768/
pause
