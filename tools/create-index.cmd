@echo off
setlocal
set "CLOUDFLARE_API_TOKEN="
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $s=Read-Host 'Cloudflare Vectorize token' -AsSecureString; $h=@{Authorization='Bearer '+[Net.NetworkCredential]::new('',$s).Password}; $uri='https://api.cloudflare.com/client/v4/accounts/1b36d76b7e10595c601fc16dc2cae0fa/vectorize/v2/indexes'; $body=@{name='personal-ai-memory-staging-v1';config=@{dimensions=1024;metric='cosine'}} | ConvertTo-Json; try{$r=Invoke-RestMethod -Method Post -Uri $uri -Headers $h -Body $body -ContentType 'application/json' -MaximumRedirection 0; if($r.success){Write-Host 'Index created';exit 0};exit 1}catch{Write-Host 'Cloudflare HTTP status:' ([int]$_.Exception.Response.StatusCode);exit 1}finally{$h.Clear();$s.Dispose()}"
pause
