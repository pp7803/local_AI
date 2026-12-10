$ErrorActionPreference = 'Stop'
try {
    $null = Get-Command docker -ErrorAction Stop
    # Windows PowerShell can turn redirected native stderr into a terminating error.
    $ErrorActionPreference = 'Continue'
    docker info --format '{{.OSType}}' *> $null
    $engineStatus = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($engineStatus -ne 0) {
        docker desktop start --timeout 90
        if ($LASTEXITCODE -ne 0) { throw 'Open Docker Desktop (Linux containers) and retry.' }
    }
    if (-not $env:SEARXNG_SECRET) {
        $file = Join-Path $PSScriptRoot '..\.local\searxng-secret'
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
        if (-not [IO.File]::Exists($file)) {
            $bytes = New-Object byte[] 32
            $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
            [IO.File]::WriteAllText($file, [Convert]::ToBase64String($bytes))
        }
        $env:SEARXNG_SECRET = [IO.File]::ReadAllText($file).Trim()
    }
    docker compose -f (Join-Path $PSScriptRoot 'compose.searxng.yml') up -d --wait --wait-timeout 60
    exit $LASTEXITCODE
} catch {
    Write-Warning $_.Exception.Message
    exit 1
}