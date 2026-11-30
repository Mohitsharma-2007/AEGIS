@echo off
setlocal
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
powershell -ExecutionPolicy Bypass -File "%~dp0start.ps1"
endlocal
