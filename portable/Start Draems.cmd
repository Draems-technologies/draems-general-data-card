@echo off
setlocal
cd /d "%~dp0"
title Draems - Archive assessment
echo Draems ^| Archive assessment
echo.
if not exist "Support\Python\python.exe" (
  echo Extract the entire ZIP into a local folder before you start.
  pause
  exit /b 1
)
if /i "%~1"=="--no-open" (
  "Support\Python\python.exe" -I -B -X utf8 "Support\service.py" --no-open
) else (
  "Support\Python\python.exe" -I -B -X utf8 "Support\service.py"
)
if errorlevel 1 (
  echo Draems could not start. Extract a complete, verified copy into a short folder path.
  pause
  exit /b 1
)
