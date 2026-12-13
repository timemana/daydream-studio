@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\open-page.ps1" %*
if errorlevel 1 (
  echo.
  echo Unable to open Daydream. Press any key to close this window.
  pause >nul
)
endlocal
