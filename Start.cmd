@echo off
setlocal
cd /d "%~dp0"
if exist "%~dp0runtime\node.exe" (
  "%~dp0runtime\node.exe" --no-warnings server.mjs --open
) else (
  node --no-warnings server.mjs --open
)
if errorlevel 1 pause
endlocal
