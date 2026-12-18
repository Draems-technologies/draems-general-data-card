# Create and verify a detached Authenticode catalog for the exact Windows ZIP.
# Use the Windows SDK SignTool and a CurrentUser\My code signing certificate.
# A rehearsal creates an unsigned temporary catalog and tests the ZIP binding.
[CmdletBinding()]
param(
    [string] $Kit = (Get-Location).Path,
    [string] $Thumbprint,
    [string] $Timestamp,
    [string] $Out,
    [switch] $Rehearse
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $Kit).FullName
$name = 'Draems Assessment for Windows.zip'
$archive = Join-Path (Join-Path $root 'Distribution') $name
$receipt = Get-Content -Raw -LiteralPath (Join-Path $root 'Verification\Windows package.json') | ConvertFrom-Json
function Get-PackageDigest([string] $File) {
    return (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash
}
if ($receipt.zip_sha256 -notmatch '^[A-Fa-f0-9]{64}$' -or
    (Get-PackageDigest $archive) -ne $receipt.zip_sha256) {
    throw 'The archived Windows package does not match the release receipt.'
}
if ($Rehearse) {
    if ($Thumbprint -or $Timestamp -or $Out) { throw 'Rehearsal has no identity, timestamp service or output.' }
} else {
    if ($Thumbprint -notmatch '^[A-Fa-f0-9]{40}$') { throw 'Supply the exact certificate thumbprint.' }
    if ($Timestamp -notmatch '^https?://[^ \s]+$') { throw 'Supply the RFC 3161 timestamp service URL.' }
    $tool = (Get-Command signtool.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $certificate = Get-Item -LiteralPath ("Cert:\CurrentUser\My\" + $Thumbprint)
    if (-not $certificate.HasPrivateKey -or $certificate.NotAfter -le (Get-Date) -or $certificate.NotBefore -gt (Get-Date)) {
        throw 'A currently valid code signing certificate and private key are required.'
    }
    if (-not $Out) { $Out = Join-Path (Split-Path -Parent $root) ($name + '.cat') }
    $Out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out)
    if ((Test-Path -LiteralPath $Out) -or [IO.Path]::GetExtension($Out) -ne '.cat') {
        throw 'Choose a new .cat file.'
    }
}
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('draems-catalog-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -Path $scratch -ItemType Directory
try {
    $payload = Join-Path $scratch 'payload'
    $null = New-Item -Path $payload -ItemType Directory
    $copy = Join-Path $payload $name
    Copy-Item -LiteralPath $archive -Destination $copy
    if ((Get-PackageDigest $copy) -ne $receipt.zip_sha256) { throw 'The temporary copy changed.' }
    $catalog = Join-Path $scratch ($name + '.cat')
    $null = New-FileCatalog -Path $payload -CatalogFilePath $catalog -CatalogVersion 2
    if (-not $Rehearse) {
        & $tool sign /s My /sha1 $Thumbprint /fd SHA256 /tr $Timestamp /td SHA256 $catalog
        if ($LASTEXITCODE -ne 0) { throw 'SignTool signing or timestamping failed.' }
        & $tool verify /pa /all /tw $catalog
        if ($LASTEXITCODE -ne 0) { throw 'SignTool did not verify the catalog and timestamp.' }
        $signature = Get-AuthenticodeSignature -LiteralPath $catalog
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $Thumbprint -or
            $null -eq $signature.TimeStamperCertificate) { throw 'Check catalog identity and timestamp.' }
    }
    $check = Test-FileCatalog -Path $payload -CatalogFilePath $catalog -Detailed
    if ($check.Status -ne 'Valid' -or $check.CatalogItems.Count -ne 1 -or $check.PathItems.Count -ne 1) {
        throw 'The catalog did not verify the single ZIP.'
    }
    if ((Get-PackageDigest $archive) -ne $receipt.zip_sha256) { throw 'The original ZIP changed during the operation.' }
    if ($Rehearse) {
        [IO.File]::AppendAllText($copy, 'test')
        if ((Test-FileCatalog -Path $payload -CatalogFilePath $catalog -Detailed).Status -eq 'Valid') {
            throw 'The catalog accepted a modified package.'
        }
        Write-Output 'Offline rehearsal passed. An altered copy failed. No certificate used.'
    } else {
        [IO.File]::Copy($catalog, $Out, $false)
        if ((Get-PackageDigest $catalog) -ne (Get-PackageDigest $Out)) { throw 'Check the destination volume.' }
        Write-Output ('Verified detached catalog ' + $Out)
        Write-Output (Get-PackageDigest $Out)
    }
} finally {
    Remove-Item -LiteralPath $scratch -Recurse -Force
}
