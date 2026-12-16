# Build a sideload-ready AppX signed with the local self-signed PFX.
# Store AppX (dist:store) is unsigned for Partner Center re-sign and will NOT install locally.
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $root

$pfx = Join-Path $root "certs\vphone-dev-codesign.pfx"
$cer = Join-Path $root "certs\vphone-dev-codesign.cer"
if (-not (Test-Path $pfx) -or -not (Test-Path $cer)) {
  & (Join-Path $PSScriptRoot "create-dev-cert.ps1")
} else {
  & (Join-Path $PSScriptRoot "trust-dev-cert.ps1")
}

$publisher = "CN=VPhone Dev Test"
$env:CSC_LINK = $pfx
$env:CSC_KEY_PASSWORD = "vphone-dev-sign"
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
$env:VPHONE_APPX_SIDELOAD = "1"
$env:VPHONE_SIDELOAD_PUBLISHER = $publisher
$env:VPHONE_SIDELOAD_PUBLISHER_DISPLAY_NAME = "VPhone Dev Test"

Write-Host "Sideload AppX publisher must match cert Subject: $publisher"
Write-Host "Signing with $pfx"
node (Join-Path $PSScriptRoot "build-store-package.cjs") --target=appx --sideload
if ($LASTEXITCODE -ne 0) {
  throw "AppX sideload build failed (exit $LASTEXITCODE)"
}

Write-Host ""
Write-Host "1) Trust cert for AppX (Administrator PowerShell, once per PC):"
Write-Host "     pnpm run cert:trust"
Write-Host "2) Install (Windows PowerShell 5.1 — not pwsh 7):"
Write-Host '     Add-AppxPackage -Path .\release\VPhoneSoft-Sideload.appx'
Write-Host "If blocked: Settings → For developers → Developer Mode ON"
