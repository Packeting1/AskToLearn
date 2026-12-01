@echo off
rem AskToLearn backend launcher for Windows. Double-click it, or run it from any folder.
rem Settings come from backend\.env and backend\data\config.json, or the environment (ASKTOLEARN_*).
rem Close the window or press Ctrl+C to stop the server.
setlocal EnableExtensions

where uv >nul 2>nul
if errorlevel 1 goto :no_uv

cd /d "%~dp0backend"
echo Starting the AskToLearn backend. The first run installs dependencies and can take a minute.
uv run asktolearn
set "CODE=%errorlevel%"
if not "%CODE%"=="0" pause
exit /b %CODE%

:no_uv
echo ERROR: uv was not found in PATH. Install it from https://docs.astral.sh/uv/getting-started/installation/
pause
exit /b 1
