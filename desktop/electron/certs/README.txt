VPhone local test code-signing certificate (SELF-SIGNED)

Files
  vphone-dev-codesign.pfx  — private key (gitignored). Password: vphone-dev-sign
  vphone-dev-codesign.cer  — public cert to trust on each test PC

This machine
  User trust (exe):
    certutil -user -addstore Root .\vphone-dev-codesign.cer
    certutil -user -addstore TrustedPublisher .\vphone-dev-codesign.cer
  AppX sideload also needs Administrator once:
    certutil -addstore TrustedPeople .\vphone-dev-codesign.cer
    certutil -addstore Root .\vphone-dev-codesign.cer
  Or: pnpm run cert:trust  (elevated)

Other personal test PC
  1) Copy vphone-dev-codesign.cer to that PC
  2) Elevated PowerShell: pnpm run cert:trust
  3) Install/run the signed build / AppX

Build signed package on the signing PC
  pnpm run package:dev-signed          # portable / dir exe
  pnpm run dist:appx:sideload          # AppX for local install/test
  Add-AppxPackage -Path ..\release\VPhoneSoft-Sideload.appx

Notes (AppX)
  - Store AppX (pnpm run dist:store) is UNSIGNED — will not install locally
  - Sideload AppX publisher is CN=VPhone Dev Test (must match this cert)
  - Turn on Developer Mode if Add-AppxPackage is blocked

Limits
  - Only works on PCs that trust this .cer
  - Does NOT pass Windows 11 Smart App Control Enforcement for strangers
  - For public installs buy OV / Azure Trusted Signing
  - Partner Center Store upload still uses unsigned dist:store (MS re-signs)
