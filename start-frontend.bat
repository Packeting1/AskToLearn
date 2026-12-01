@echo off
rem AskToLearn desktop app launcher for Windows (Tauri dev mode). Double-click it, or run it from any folder.
rem The backend address is set inside the app. Run start-backend.bat for a local backend.
rem Close the app window to stop.
setlocal EnableExtensions

rem rustup puts cargo here; a terminal opened before the install does not have it in PATH.
set "PATH=%PATH%;%USERPROFILE%\.cargo\bin"

call :need pnpm https://pnpm.io/installation
if errorlevel 1 goto :fail
call :need cargo https://rustup.rs
if errorlevel 1 goto :fail

rem The dev server port is fixed in frontend\vite.config.ts.
netstat -ano | findstr /r /c:":1420 .*LISTENING" >nul
if not errorlevel 1 echo ERROR: port 1420 is already in use. Is the app already running?& goto :fail

cd /d "%~dp0frontend"
if exist node_modules goto :run
echo First run, installing dependencies...
call pnpm install --frozen-lockfile
if errorlevel 1 goto :fail

:run
echo Starting the desktop app. The first build compiles Rust and can take minutes.
call pnpm tauri dev
set "CODE=%errorlevel%"
if not "%CODE%"=="0" pause
exit /b %CODE%

:fail
pause
exit /b 1

:need
where %~1 >nul 2>nul
if errorlevel 1 echo ERROR: %~1 was not found in PATH. Install it from %~2& exit /b 1
exit /b 0
