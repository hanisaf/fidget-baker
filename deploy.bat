@echo off
setlocal
cd /d "%~dp0"

rem npm and firebase are batch files too. Without "call", this script would end after the first one.
echo Step 1 of 2: building
call npm run build
if errorlevel 1 (
  echo Build failed. Nothing was deployed.
  exit /b 1
)

echo Step 2 of 2: deploying
call firebase deploy --only hosting
if errorlevel 1 (
  echo Deploy failed.
  exit /b 1
)
