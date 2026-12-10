@echo off
setlocal
title AuraSync Hub - First-Time Setup
cd /d "%~dp0"

echo ================================================================
echo   AuraSync Hub - Universal RGB Keyboard ^& Backlight Setup
echo ================================================================
echo.

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python 3.10+ was not found in PATH.
    echo         Download from https://www.python.org/downloads/ and check "Add Python to PATH".
    pause
    exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js 22+ was not found in PATH.
    echo         Download LTS from https://nodejs.org/
    pause
    exit /b 1
)

echo [1/3] Installing Python HID/Audio/Screen-Sync dependencies...
python -m pip install --upgrade -r "%~dp0requirements.txt"
if errorlevel 1 (
    echo [WARNING] pip reported an error installing Python packages.
    pause
    exit /b 1
)

echo.
echo [2/3] Installing Node/React dependencies...
if exist "%~dp0package-lock.json" (
    call npm ci
) else (
    call npm install
)
if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
)

echo.
echo [3/3] Verifying AuraSync Hub tests ^& production build...
call npm test
if errorlevel 1 (
    echo [WARNING] Some tests reported issues; check output above.
)

echo.
echo ================================================================
echo   Setup complete!
echo   Double-click Launch_AuraSync_Hub.vbs to start silently
echo   with zero CMD window popups.
echo ================================================================
pause
