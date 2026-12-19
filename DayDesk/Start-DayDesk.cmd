@echo off
cd /d "%~dp0"
set "runtime=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%runtime%" set "runtime=node"
start "" /b "%runtime%" desk.mjs
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8768/
pause
