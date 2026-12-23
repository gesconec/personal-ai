@echo off
setlocal
cd /d "%~dp0.."
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop';try{$s=Get-Content -LiteralPath 'data/owner-staging.dpapi' -Raw | ConvertTo-SecureString; $h=@{Authorization='Bearer '+[Net.NetworkCredential]::new('',$s).Password};$r=Invoke-RestMethod -Method Post -Uri 'https://personal-ai-memory-staging.konungatt.workers.dev/v1/access/code' -Headers $h -ContentType 'application/json' -Body '{}' -MaximumRedirection 0;Write-Host 'Life OS - one-time code (5 minutes)' -ForegroundColor Cyan;Write-Host $r.code -ForegroundColor Green; Start-Process 'https://personal-ai-memory-staging.konungatt.workers.dev/'}catch{Write-Host 'Cannot issue a code. Try opening from the original Windows account.';exit 1}finally{if($h){$h.Clear()}}"
pause
cls
