@echo off
title My money tracker
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo This needs Node.js, which is free. Install the LTS version from https://nodejs.org
  echo Then open this file again.
  pause
  exit /b 1
)
node server.js
if errorlevel 1 pause
