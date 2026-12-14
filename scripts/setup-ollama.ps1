<#
.SYNOPSIS
  Installs Ollama (Windows) and pulls a small model so the TestAI Web UI can use it.

.DESCRIPTION
  1. Finds ollama.exe, or installs it with winget (Ollama.Ollama).
  2. Makes sure the Ollama server answers on http://127.0.0.1:11434 (starts `ollama serve` if needed).
  3. Pulls the model (default qwen2.5:0.5b, about 400 MB).
  4. Sends one tiny chat request through the OpenAI-compatible endpoint the Web UI uses.

  Nothing here changes the firewall, kills a process or touches Web UI files.
  After it succeeds, open http://127.0.0.1:3100/models, press "Them mo hinh", choose "Ollama (may nay)" and save.

.PARAMETER Model
  Model to pull. Default: qwen2.5:0.5b.

.PARAMETER OllamaUrl
  Address of the Ollama server. Default: http://127.0.0.1:11434.

.PARAMETER SkipChatTest
  Skip the final one-message chat check.
#>
[CmdletBinding()]
param(
  [string]$Model = "qwen2.5:0.5b",
  [string]$OllamaUrl = "http://127.0.0.1:11434",
  [switch]$SkipChatTest
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-Step([string]$text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Ok([string]$text) { Write-Host "    OK  $text" -ForegroundColor Green }
function Write-Warn2([string]$text) { Write-Host "    !!  $text" -ForegroundColor Yellow }

if ($Model -notmatch '^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$') { throw "Ten mo hinh khong hop le: $Model" }
$uri = [Uri]$OllamaUrl
if ($uri.Scheme -notin @("http", "https")) { throw "OllamaUrl phai bat dau bang http:// hoac https://" }
$base = $uri.GetLeftPart([UriPartial]::Authority)

function Find-Ollama {
  $cmd = Get-Command ollama -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"),
    (Join-Path $env:ProgramFiles "Ollama\ollama.exe")
  )
  foreach ($path in $candidates) { if ($path -and (Test-Path $path)) { return $path } }
  return $null
}

function Test-Server {
  try {
    Invoke-RestMethod -Uri "$base/api/version" -TimeoutSec 3 -Method Get | Out-Null
    return $true
  } catch { return $false }
}

# 1. Ollama binary
Write-Step "Kiem tra Ollama"
$ollama = Find-Ollama
if (-not $ollama) {
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if (-not $winget) {
    Write-Warn2 "Khong thay Ollama va cung khong co winget."
    Write-Host "    Tai bo cai tai https://ollama.com/download roi chay lai script nay." -ForegroundColor Yellow
    exit 1
  }
  Write-Host "    Dang cai Ollama bang winget (co the hien hop thoai UAC)..."
  # Ollama is distributed by the winget source; do not query unrelated sources such as msstore.
  & winget install -e --id Ollama.Ollama --source winget --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0) {
    Write-Warn2 "winget cai Ollama that bai (ma $LASTEXITCODE). Tai bo cai tai https://ollama.com/download roi chay lai."
    exit 1
  }
  $ollama = Find-Ollama
  if (-not $ollama) {
    Write-Warn2 "Da cai xong nhung chua tim thay ollama.exe. Mo PowerShell moi roi chay lai script nay."
    exit 1
  }
}
Write-Ok "ollama: $ollama"

# 2. Server
Write-Step "Kiem tra may chu Ollama tai $base"
if (-not (Test-Server)) {
  if ($uri.Host -notin @("127.0.0.1", "localhost", "::1", "[::1]")) {
    Write-Warn2 "$base khong tra loi va khong phai may nay; khong tu khoi dong. Kiem tra may chu Ollama tu xa."
    exit 1
  }
  Write-Host "    Chua chay, dang khoi dong 'ollama serve' o nen..."
  Start-Process -FilePath $ollama -ArgumentList "serve" -WindowStyle Hidden | Out-Null
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    if (Test-Server) { $ready = $true; break }
  }
  if (-not $ready) {
    Write-Warn2 "Ollama chua tra loi sau 30 giay. Chay 'ollama serve' trong mot cua so rieng roi thu lai."
    exit 1
  }
}
$version = (Invoke-RestMethod -Uri "$base/api/version" -TimeoutSec 5).version
Write-Ok "Ollama $version dang chay"

# 3. Model
Write-Step "Tai mo hinh $Model"
$tags = Invoke-RestMethod -Uri "$base/api/tags" -TimeoutSec 10
$have = @($tags.models | ForEach-Object { $_.name }) -contains $Model -or @($tags.models | ForEach-Object { $_.name }) -contains "${Model}:latest"
if ($have) {
  Write-Ok "$Model da co san"
} else {
  & $ollama pull $Model
  if ($LASTEXITCODE -ne 0) { Write-Warn2 "ollama pull that bai (ma $LASTEXITCODE). Kiem tra ten mo hinh va ket noi mang."; exit 1 }
  Write-Ok "Da tai $Model"
}

# 4. Chat check through the OpenAI-compatible endpoint
if (-not $SkipChatTest) {
  Write-Step "Thu chat qua $base/v1/chat/completions"
  $body = @{
    model = $Model
    messages = @(@{ role = "user"; content = "Tra loi dung mot tu: xin chao" })
    max_tokens = 16
    stream = $false
  } | ConvertTo-Json -Depth 5
  try {
    $reply = Invoke-RestMethod -Uri "$base/v1/chat/completions" -Method Post -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 120
    $text = $reply.choices[0].message.content
    Write-Ok "Mo hinh tra loi: $text"
  } catch {
    Write-Warn2 "Chat thu that bai: $($_.Exception.Message)"
    exit 1
  }
}

Write-Host ""
Write-Host "Xong. Buoc tiep theo:" -ForegroundColor Green
Write-Host "  1. Chay run.bat (neu Web UI chua chay) va mo http://127.0.0.1:3100/models"
Write-Host "  2. Bam 'Them nha cung cap' > 'Ollama (may nay)' > 'Tai danh sach model' > 'Luu'"
Write-Host "     Endpoint: $base/v1   Model: $Model"
