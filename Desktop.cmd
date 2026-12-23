@echo off
setlocal
cd /d "%~dp0"
set "TANDEM_NODE=node.exe"
if exist "%~dp0runtime\node.exe" set "TANDEM_NODE=%~dp0runtime\node.exe"
if /i "%~1"=="--check" goto check
"%TANDEM_NODE%" --no-warnings "%~dp0desktop.mjs"
if not errorlevel 1 exit /b 0
if errorlevel 9009 echo Tandem needs Node.js 24 or the complete Windows portable package.
pause
exit /b 1
:check
"%TANDEM_NODE%" --no-warnings "%~dp0desktop.mjs" --check
exit /b %errorlevel%
