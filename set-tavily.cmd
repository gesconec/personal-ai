@echo off
setlocal
cd /d "%~dp0"
set "PATH=%~dp0.wrangler\tools\node_modules\node-win-x64\bin;%PATH%"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Portable Node not found. Run install.cmd first.
  pause
  exit /b 1
)
echo === Tavily API key ===
echo.
echo 1. Get a free key at https://tavily.com (sign up, copy the API key tvly-...).
echo 2. Below, when prompted "Enter a secret value", paste the key and press Enter.
echo    (the key is hidden while you paste - that is normal)
echo.
node node_modules\wrangler\bin\wrangler.js secret put TAVILY_API_KEY --config wrangler.staging.jsonc
echo.
echo If you see "Success" above, the key is saved. You can close this window.
pause