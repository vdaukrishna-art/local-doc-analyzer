@echo off
setlocal
set "deskApp=%~dp0dist\offline-desk\win-unpacked\Offline PDF Desk.exe"
if not exist "%deskApp%" (
    echo Build Offline PDF Desk with npm run package:desk, or use the Windows installer.
    pause
    exit /b 1
)
start "" "%deskApp%"
