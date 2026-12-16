# Create a self-signed code-signing PFX for personal test machines only.
$ErrorActionPreference = "Stop"
$certs = Join-Path $PSScriptRoot "..\certs"
New-Item -ItemType Directory -Force -Path $certs | Out-Null
$pfx = Join-Path $certs "vphone-dev-codesign.pfx"
$cer = Join-Path $certs "vphone-dev-codesign.cer"
$password = "vphone-dev-sign"
$secure = ConvertTo-SecureString -String $password -Force -AsPlainText

$existing = Get-ChildItem Cert:\CurrentUser\My |
  Where-Object { $_.Subject -eq "CN=VPhone Dev Test" -and $_.HasPrivateKey } |
  Select-Object -First 1
if ($existing) {
  Write-Host "Reusing existing cert $($existing.Thumbprint)"
  $cert = $existing
} else {
  # Custom + Code Signing EKU — required for AppX/MSIX sideload signing.
  $cert = New-SelfSignedCertificate `
    -Type Custom `
    -Subject "CN=VPhone Dev Test" `
    -KeyUsage DigitalSignature `
    -FriendlyName "VPhone Dev Code Signing" `
    -CertStoreLocation "Cert:\CurrentUser\My" `
    -KeyExportPolicy Exportable `
    -KeySpec Signature `
    -KeyLength 3072 `
    -HashAlgorithm SHA256 `
    -NotAfter (Get-Date).AddYears(3) `
    -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
  Write-Host "Created cert $($cert.Thumbprint)"
}

Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $secure | Out-Null
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
& (Join-Path $PSScriptRoot "trust-dev-cert.ps1")
Write-Host ""
Write-Host "PFX: $pfx"
Write-Host "Password: $password"
Write-Host "CER: $cer (copy to other test PCs + run trust-dev-cert.ps1)"
