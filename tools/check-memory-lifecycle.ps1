param([switch]$WithoutChat)
$ErrorActionPreference = 'Stop'
$base = 'https://personal-ai-memory-staging.konungatt.workers.dev'
$protectedKey = Get-Content -Raw (Join-Path $PSScriptRoot '../data/owner-staging.dpapi') | ConvertTo-SecureString
$auth = @{Authorization = 'Bearer ' + [Net.NetworkCredential]::new('', $protectedKey).Password}
$prefix = 'acceptance-' + [Guid]::NewGuid().ToString('N')
$fixtureIds = [Collections.Generic.List[string]]::new()
function Invoke-MemoryCheckRequest($route, $data) {
    $uri = "$base/v1/$route"
    if ($null -eq $data) {
        return Invoke-WebRequest $uri -Headers $auth -SkipHttpErrorCheck -MaximumRedirection 0
    }
    $body = [Text.Encoding]::UTF8.GetBytes(($data | ConvertTo-Json -Compress))
    return Invoke-RestMethod $uri -Method Post -ContentType 'application/json; charset=utf-8' -Body $body -Headers $auth -MaximumRedirection 0
}
function Assert-MemoryCheck([bool]$condition, [string]$label) {
    if (-not $condition) { throw "Failed $label" }
    Write-Output "Passed $label"
}
try {
    $marker = 'Полярис' + (Get-Random -Minimum 100000 -Maximum 999999)
    $input = @{key="$prefix-original"; body="$marker лежит за рамой."}
    $original = (Invoke-MemoryCheckRequest messages $input).id
    $fixtureIds.Add($original)
    Assert-MemoryCheck ((Invoke-MemoryCheckRequest messages $input).id -eq $original) duplicate
    $query = @{query=$marker; mode='lexical'}
    Assert-MemoryCheck ((Invoke-MemoryCheckRequest memory/search $query).sources[0].id -eq $original) immediate-search
    $updated = (Invoke-MemoryCheckRequest memory/corrections @{id=$original; key="$prefix-correction"; body="$marker теперь в бирюзовом ящике."}).id
    $fixtureIds.Add($updated)
    $ranked = (Invoke-MemoryCheckRequest memory/search $query).sources.id
    Assert-MemoryCheck (($updated -in $ranked) -and ($original -notin $ranked)) correction
    Assert-MemoryCheck ((Invoke-MemoryCheckRequest "memory/sources/$original" $null).StatusCode -eq 200) history
    $long = ('Предыстория. ' * 500) + "Контейнер $marker находится на балконе."
    $longId = (Invoke-MemoryCheckRequest messages @{key="$prefix-long"; body=$long}).id
    $fixtureIds.Add($longId)
    $result = Invoke-MemoryCheckRequest memory/search @{query="Контейнер $marker"; mode='lexical'; budget=600}
    $excerpt = $result.sources | Where-Object id -eq $longId | Select-Object -First 1
    Assert-MemoryCheck ($null -ne $excerpt -and $excerpt.body.Contains('на балконе') -and $excerpt.body -ceq $long.Substring($excerpt.offset,$excerpt.body.Length)) long-excerpt
    Invoke-MemoryCheckRequest memory/deletions @{id=$longId} | Out-Null
    $order = Get-Random -Minimum 100000 -Maximum 999999
    $cancelled = (Invoke-MemoryCheckRequest messages @{key="$prefix-cancelled"; body="Заказ $order отменён. Товар не получен."}).id
    $fixtureIds.Add($cancelled)
    $delivered = (Invoke-MemoryCheckRequest messages @{key="$prefix-delivered"; body="Заказ $order доставлен на склад во вторник."}).id
    $fixtureIds.Add($delivered)
    foreach ($text in @("Was order $order delivered?", "Ist die Bestellung $order eingetroffen?", "Доставлен ли заказ $order?")) {
        $result = Invoke-MemoryCheckRequest memory/search @{query=$text; mode='mixed'}
        Assert-MemoryCheck ($result.sources[0].id -eq $delivered -and $result.ranked -contains $cancelled) completed-delivery-ranking
    }
    if (-not $WithoutChat) {
        $questions = @(
            @{query='Where is my spare apartment key?'; known=$true},
            @{query='¿Cuándo tengo cita con el dentista?'; known=$true},
            @{query='Wer hat meinen Autoschlüssel?'; known=$true},
            @{query="Where is $marker now?"; known=$true},
            @{query='Какой у меня номер паспорта?'; known=$false},
            @{query='At what address is my rehearsal studio?'; known=$false},
            @{query='¿De qué color es mi bicicleta plegable?'; known=$false},
            @{query='Welchen Monat habe ich für meinen Flug nach Oslo gebucht?'; known=$false}
        )
        $expected = @('6fe01a1a-ac64-4013-873a-8415da78bf66','41659396-e06d-4033-8bc6-9c535e6f3a3d','2bc0aa3e-a60b-4426-af84-6a37039040db',$updated)
        for ($i=0; $i -lt $questions.Count; $i++) {
            $q = $questions[$i]
            $result = Invoke-MemoryCheckRequest chat @{query=$q.query;mode='mixed'}
            Assert-MemoryCheck ($result.partial.Count -eq 0) "provider-$i"
            if ($q.known) {
                Assert-MemoryCheck ($result.sources.Count -eq 1 -and $result.sources[0].id -eq $expected[$i]) "grounded-$i"
            } else {
                Assert-MemoryCheck ($result.sources.Count -eq 0 -and $result.answer.Contains('не найдено')) "abstained-$i"
            }
        }
    }
    Invoke-MemoryCheckRequest memory/deletions @{id=$updated} | Out-Null
    Assert-MemoryCheck ((Invoke-MemoryCheckRequest "memory/sources/$updated" $null).StatusCode -eq 404) deleted-original
    Assert-MemoryCheck ((Invoke-MemoryCheckRequest memory/search $query).sources.Count -eq 0) deleted-search
} finally {
    foreach ($id in $fixtureIds) {
        Invoke-MemoryCheckRequest memory/deletions @{id=$id} | Out-Null
    }
    $auth.Clear()
    $protectedKey.Dispose()
}
