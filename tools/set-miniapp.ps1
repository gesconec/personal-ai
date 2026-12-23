$ErrorActionPreference = 'Stop'
$url = 'https://personal-ai-memory-staging.konungatt.workers.dev/'
$sec = Read-Host 'Paste the bot token (from BotFather)' -AsSecureString
$tok = [Net.NetworkCredential]::new('', $sec).Password
if (-not $tok) { Write-Host 'Empty token, cancelled.'; exit 1 }
$body = @{ menu_button = @{ type = 'web_app'; text = 'Life OS'; web_app = @{ url = $url } } } | ConvertTo-Json -Depth 5
try {
    $r = Invoke-RestMethod -Uri ("https://api.telegram.org/bot$tok/setChatMenuButton") -Method Post -Body $body -ContentType 'application/json'
    if ($r.ok) { Write-Host 'Success: the bot menu button now opens Life OS as a Mini App.' }
    else { Write-Host ('Telegram returned: ' + ($r | ConvertTo-Json -Compress)) }
} catch {
    Write-Host ('Error: ' + $_.Exception.Message)
}