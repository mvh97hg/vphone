# Trust the local VPhone self-signed code-signing cert for exe + AppX sideload.
# AppX install requires the cert in LocalMachine TrustedPeople/Root (not only CurrentUser).
$ErrorActionPreference = "Stop"
$cer = Join-Path $PSScriptRoot "..\certs\vphone-dev-codesign.cer"
if (-not (Test-Path $cer)) {
  throw "Missing $cer — generate with scripts/create-dev-cert.ps1 first."
}

function Add-UserStore([string]$store) {
  certutil -user -addstore $store $cer | Out-Host
}

function Add-MachineStore([string]$store) {
  # LocalMachine needs elevation for AppX trust chain.
  $p = Start-Process -FilePath "certutil.exe" -ArgumentList @("-addstore", $store, $cer) -Wait -PassThru -WindowStyle Hidden
  if ($p.ExitCode -ne 0) {
    throw "certutil -addstore $store failed (exit $($p.ExitCode)). Run PowerShell as Administrator once: pnpm run cert:trust"
  }
}

Add-UserStore "Root"
Add-UserStore "TrustedPublisher"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).
  IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if ($isAdmin) {
  Add-MachineStore "TrustedPeople"
  Add-MachineStore "Root"
  Write-Host "Trusted (LocalMachine TrustedPeople + Root, CurrentUser Root + TrustedPublisher): $cer"
} else {
  Write-Host "Trusted (CurrentUser Root + TrustedPublisher): $cer"
  Write-Host ""
  Write-Host "AppX sideload also needs LocalMachine trust. Run once as Administrator:"
  Write-Host "  pnpm run cert:trust"
  Write-Host "or:"
  Write-Host "  certutil -addstore TrustedPeople `"$cer`""
  Write-Host "  certutil -addstore Root `"$cer`""
}
