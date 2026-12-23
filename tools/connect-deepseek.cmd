@echo off
setlocal
cd /d "%~dp0.."
set "WRANGLER_SEND_METRICS=false"
set "WRANGLER_HIDE_BANNER=true"
set "CLOUDFLARE_API_TOKEN="
set "CLOUDFLARE_ACCOUNT_ID=1b36d76b7e10595c601fc16dc2cae0fa"
echo Destination: Cloudflare Secrets / personal-ai-memory-staging / DEEPSEEK_API_KEY
echo Enables DeepSeek API usage. Requests may incur charges.
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $s=Read-Host 'Paste DeepSeek API key and press Enter' -AsSecureString; try { $k=[Net.NetworkCredential]::new('',$s).Password.Trim(); if($k -notmatch '^sk-[a-zA-Z0-9_-]{16,}$'){throw 'Invalid key format'}; $k | & '.\.wrangler\tools\node_modules\node-win-x64\bin\node.exe' 'node_modules/wrangler/bin/wrangler.js' secret put DEEPSEEK_API_KEY --config wrangler.staging.jsonc --name personal-ai-memory-staging; exit $LASTEXITCODE } finally { $k=$null; $s.Dispose() }"
if errorlevel 1 (echo Setup failed.) else (echo Secret uploaded.)
pause
