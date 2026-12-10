@echo off
rem Double-click to set up (or update) the training site on this PC with Docker Desktop.
rem Runs setup-on-windows.ps1 in this folder; see that file for what it does.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-on-windows.ps1" %*
echo.
pause
