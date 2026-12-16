# Build a Windows dir/portable package signed with the local dev PFX.
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $root
$pfx = Join-Path $root "certs\vphone-dev-codesign.pfx"
if (-not (Test-Path $pfx)) {
  & (Join-Path $PSScriptRoot "create-dev-cert.ps1")
}
$env:CSC_LINK = $pfx
$env:CSC_KEY_PASSWORD = "vphone-dev-sign"
# Avoid electron-builder trying to publish / use unknown Windows store certs.
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
Write-Host "Signing with $pfx"
pnpm run package
