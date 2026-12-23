# PowerShell 7, same Windows account that provisioned the staging secret.
$ErrorActionPreference = 'Stop'
$base = 'https://personal-ai-memory-staging.konungatt.workers.dev'
$path = Join-Path $PSScriptRoot '../data/owner-staging.dpapi'
if (-not (Test-Path $path)) { throw 'Missing local DPAPI credential' }
$stored = Get-Content -Raw $path | ConvertTo-SecureString
$auth = @{ Authorization = 'Bearer ' + [Net.NetworkCredential]::new('', $stored).Password }
function Invoke-StagingRequest($route, $data) {
    $url = "$base/v1/$route"
    if ($null -eq $data) {
        return Invoke-RestMethod $url -Headers $auth -MaximumRedirection 0
    }
    $body = [Text.Encoding]::UTF8.GetBytes(($data | ConvertTo-Json -Compress))
    return Invoke-RestMethod $url -Method Post -Headers $auth -MaximumRedirection 0 -ContentType 'application/json; charset=utf-8' -Body $body
}
try {
    if (-not (Invoke-RestMethod "$base/health").ok) { throw 'Health failed' }
    if ((Invoke-WebRequest "$base/v1/messages" -Method Post -SkipHttpErrorCheck).StatusCode -ne 401) { throw 'Expected 401' }
    $samples = @(
        @('smoke-e5-0001','Запасной ключ от квартиры лежит в синей коробке.','Where is my spare apartment key?'),
        @('smoke-e5-0002','Я записался на приём к зубному врачу в пятницу.','¿Cuándo tengo cita con el dentista?'),
        @('smoke-e5-0003','Ключ от автомобиля остался у механика.','Wer hat meinen Autoschlüssel?')
    )
    $ids = foreach ($sample in $samples) {
        $payload = @{ key = $sample[0]; body = $sample[1] }
        $id = (Invoke-StagingRequest messages $payload).id
        if (-not $id -or (Invoke-StagingRequest messages $payload).id -ne $id) { throw 'Idempotency failed' }
        $id
    }
    $ready = $true
    foreach ($id in $ids) {
        $job = Invoke-StagingRequest "jobs/$id" $null
        if ($job.state -ne 'done') { $ready = $false }
        Write-Output "$id $($job.state) attempt=$($job.attempt)"
    }
    if (-not $ready) { throw 'Index incomplete. Check after the next Cron run.' }
    $hits = 0
    for ($i=0; $i -lt $samples.Count; $i++) {
        $result = Invoke-StagingRequest memory/search @{ query=$samples[$i][2]; mode='mixed' }
        if ($result.vectorBackend -ne "vectorize") { throw "Vectorize not ready" }
        if ($result.partial.Count -gt 0) { throw 'Degraded retrieval' }
        if ($result.sources[0].id -eq $ids[$i]) { $hits++ }
    }
    Write-Output "Top-1: $hits/3"
    if ($hits -ne 3) { throw 'Unexpected ranking' }
} finally {
    $auth.Clear()
}

