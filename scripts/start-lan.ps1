using namespace System.Security.Cryptography
using namespace System.Security.Cryptography.X509Certificates

$ErrorActionPreference = 'Stop'
if ($env:UI_PORT -notmatch '^[1-9][0-9]{0,4}$' -or [int]$env:UI_PORT -gt 65535) {
    throw 'UI_PORT phai la so tu 1 den 65535.'
}

# Prefer the default route over virtual adapters (WSL, Hyper-V). Bind one private IPv4 only.
$addresses = Get-NetIPAddress -AddressFamily IPv4 -AddressState Preferred | Where-Object {
    -not $_.SkipAsSource -and $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)'
}
$ip = $env:LAN_IP
if (-not $ip) {
    $ip = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
        Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | ForEach-Object {
            $index = $_.InterfaceIndex
            $addresses | Where-Object InterfaceIndex -eq $index
        } | Select-Object -First 1 -ExpandProperty IPAddress
}
if (-not $ip -or $ip -notin $addresses.IPAddress) {
    throw 'Khong tim thay IPv4 LAN. Dat LAN_IP bang IPv4 noi bo cua may roi chay lai lan.bat.'
}
if (Get-NetTCPConnection -State Listen -LocalPort $env:UI_PORT -LocalAddress $ip,'0.0.0.0','::' -ErrorAction SilentlyContinue) {
    throw "Cong ${ip}:$env:UI_PORT dang duoc su dung. Khong dung tien trinh dang chay."
}

$env:TESTAI_LAN_ORIGIN = ([uri]"https://${ip}:$env:UI_PORT").GetLeftPart('Authority')
$env:NODE_ENV = 'production'
npm.cmd run build
if ($LASTEXITCODE) { exit $LASTEXITCODE }

# Keep the public certificate reusable; only this Windows user can decrypt its key.
Add-Type -AssemblyName System.Security
$dir = New-Item -ItemType Directory -Force -Path "$PSScriptRoot\..\.local"
$cer = Join-Path $dir.FullName "lan-$ip.cer"
$keyFile = Join-Path $dir.FullName "lan-$ip.key"
if ((Test-Path $keyFile) -and (Test-Path $cer) -and [X509Certificate2]::new($cer).NotAfter -gt (Get-Date).AddDays(1)) {
    $key = [ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyFile), $null, 'CurrentUser')
} else {
    $rsa = [RSACng]::new(2048)
    $req = [CertificateRequest]::new("CN=$ip", $rsa, [HashAlgorithmName]::SHA256, [RSASignaturePadding]::Pkcs1)
    $san = [SubjectAlternativeNameBuilder]::new()
    $san.AddIpAddress([ipaddress]$ip)
    $req.CertificateExtensions.Add($san.Build())
    $req.CertificateExtensions.Add([X509BasicConstraintsExtension]::new($false, $false, 0, $true))
    $usage = [OidCollection]::new()
    [void]$usage.Add([Oid]::new('1.3.6.1.5.5.7.3.1')) # TLS server authentication
    $req.CertificateExtensions.Add([X509EnhancedKeyUsageExtension]::new($usage, $false))
    $now = [DateTimeOffset]::UtcNow
    $cert = $req.CreateSelfSigned($now.AddMinutes(-5), $now.AddDays(365))
    $key = $rsa.Key.Export([CngKeyBlobFormat]::Pkcs8PrivateBlob)
    [IO.File]::WriteAllBytes($keyFile, [ProtectedData]::Protect($key, $null, 'CurrentUser'))
    [IO.File]::WriteAllBytes($cer, $cert.RawData)
    $cert.Dispose()
    $rsa.Dispose()
}

# Pipe the private key, never put it in the command line or environment.
[Convert]::ToBase64String($key) | node.exe lan.mjs
exit $LASTEXITCODE