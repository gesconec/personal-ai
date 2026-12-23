param(
    [Parameter(Mandatory)][ValidateSet('export','verify','restore')][string]$Mode,
    [Parameter(Mandatory)][string]$Archive,
    [string]$Destination
)
$ErrorActionPreference = 'Stop'
$archivePath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Archive)
$restoreArgs = @()
if ($Mode -eq 'restore') {
    if (!$Destination) { throw 'Specify a new destination SQLite file' }
    $restoreArgs += $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
} elseif ($Destination) {
    throw 'Destination applies only to restore'
}
$previousKey = $env:PERSONAL_AI_BACKUP_KEY
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $keyPath = Join-Path $PWD 'data/recovery/staging-key.dpapi'
    if ($env:PERSONAL_AI_BACKUP_KEY) {
        $keyHex = $env:PERSONAL_AI_BACKUP_KEY
    } else {
        if (!(Test-Path -LiteralPath $keyPath)) {
            if ($Mode -ne 'export') { throw 'No recovery key in this Windows profile' }
            New-Item -ItemType Directory -Force (Split-Path $keyPath -Parent) | Out-Null
            $secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) | ConvertTo-SecureString -AsPlainText -Force
            $protected = $secret | ConvertFrom-SecureString
            $file = [IO.File]::Open($keyPath,[IO.FileMode]::CreateNew)
            try {
                $writer = [IO.StreamWriter]::new($file)
                try { $writer.Write($protected) } finally { $writer.Dispose() }
            } finally {
                $file.Dispose()
                $secret.Dispose()
            }
        }
        $secret = Get-Content -Raw -LiteralPath $keyPath | ConvertTo-SecureString
        try { $keyHex = [Net.NetworkCredential]::new('', $secret).Password } finally { $secret.Dispose() }
    }
    $env:PERSONAL_AI_BACKUP_KEY = $keyHex
    $nodePath = Join-Path $PWD '.wrangler/tools/node_modules/node-win-x64/bin/node.exe'
    if (!(Test-Path -LiteralPath $nodePath)) { $nodePath = (Get-Command node -CommandType Application).Source }
    & $nodePath --experimental-sqlite dist/staging-backup.js $Mode $archivePath @restoreArgs
    if ($LASTEXITCODE) { throw "Backup $Mode failed" }
} finally {
    $env:PERSONAL_AI_BACKUP_KEY = $previousKey
    $keyHex = $null
    Pop-Location
}
