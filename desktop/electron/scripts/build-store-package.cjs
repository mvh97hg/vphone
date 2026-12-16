#!/usr/bin/env node
/**
 * Build a Microsoft Store upload package (AppX / .appxupload),
 * or a locally signed sideload AppX for personal test installs.
 *
 * Usage:
 *   node scripts/build-store-package.cjs
 *   node scripts/build-store-package.cjs --target=appx
 *   node scripts/build-store-package.cjs --target=appx --sideload
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const desktopRoot = path.resolve(__dirname, "..");
const packageJsonPath = path.join(desktopRoot, "package.json");
const identityPath = path.join(desktopRoot, "store-identity.json");
const examplePath = path.join(desktopRoot, "store-identity.example.json");
const DEFAULT_SIDELOAD_PUBLISHER = "CN=VPhone Dev Test";
const DEFAULT_SIDELOAD_PUBLISHER_DISPLAY = "VPhone Dev Test";

function readArgs(argv) {
  let target = "appx";
  let sideload = false;
  for (const arg of argv) {
    if (arg === "--msix" || arg === "--target=msix") target = "msix";
    if (arg === "--appx" || arg === "--target=appx") target = "appx";
    if (arg === "--sideload") sideload = true;
  }
  if (process.env.VPHONE_APPX_SIDELOAD === "1") sideload = true;
  return { target, sideload };
}

function loadIdentity() {
  if (!fs.existsSync(identityPath)) {
    console.error(`[build-store] Missing ${identityPath}`);
    console.error(`[build-store] Copy store-identity.example.json → store-identity.json`);
    console.error(`[build-store] Then paste Product identity from Partner Center.`);
    if (fs.existsSync(examplePath)) {
      console.error(`[build-store] Example: ${examplePath}`);
    }
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(identityPath, "utf8"));
  const identityName = String(raw.identityName || "").trim();
  const publisher = String(raw.publisher || "").trim();
  const publisherDisplayName = String(raw.publisherDisplayName || "").trim();
  const applicationId = String(raw.applicationId || "VPhoneSoft").trim();
  const displayName = String(raw.displayName || "VPhoneSoft").trim();
  const languages = Array.isArray(raw.languages) && raw.languages.length
    ? raw.languages.map((v) => String(v || "").trim()).filter(Boolean)
    : ["en-US", "vi-VN"];

  const missing = [];
  if (!identityName || identityName.includes("YOUR_")) missing.push("identityName");
  if (!publisher || publisher.includes("XXXX") || publisher === "CN=") missing.push("publisher");
  if (!publisherDisplayName || publisherDisplayName === "Your Name") missing.push("publisherDisplayName");
  if (missing.length) {
    console.error(`[build-store] Fill real Partner Center values in store-identity.json: ${missing.join(", ")}`);
    process.exit(1);
  }
  if (!publisher.startsWith("CN=")) {
    console.error(`[build-store] publisher must start with CN= (got: ${publisher})`);
    process.exit(1);
  }
  return { identityName, publisher, publisherDisplayName, applicationId, displayName, languages };
}

function applyIdentityToPackageJson(identity) {
  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  pkg.build = pkg.build || {};
  pkg.build.appx = {
    ...(pkg.build.appx || {}),
    identityName: identity.identityName,
    publisher: identity.publisher,
    publisherDisplayName: identity.publisherDisplayName,
    applicationId: identity.applicationId,
    displayName: identity.displayName,
    // Must be a real JSON array — CLI -c.appx.languages=... breaks makeappx.
    languages: identity.languages
  };
  fs.writeFileSync(packageJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
}

function run(command, args, env) {
  let result;
  if (command === "pnpm" && process.env.npm_execpath && /\.c?js$/i.test(process.env.npm_execpath)) {
    result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
      cwd: desktopRoot,
      env,
      stdio: "inherit"
    });
  } else if (process.platform === "win32") {
    result = spawnSync("cmd.exe", ["/d", "/c", command, ...args], {
      cwd: desktopRoot,
      env,
      stdio: "inherit"
    });
  } else {
    result = spawnSync(command, args, {
      cwd: desktopRoot,
      env,
      stdio: "inherit"
    });
  }
  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}

function findStorePackages() {
  const releaseDir = path.join(desktopRoot, "release");
  if (!fs.existsSync(releaseDir)) return [];
  const found = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) {
        if (name === "win-unpacked" || name === "node_modules") continue;
        walk(full);
        continue;
      }
      if (/\.(appx|appxupload|msix|msixupload)$/i.test(name)) found.push(full);
    }
  };
  walk(releaseDir);
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
}

function applySideloadIdentity(identity) {
  const publisher = String(
    process.env.VPHONE_SIDELOAD_PUBLISHER || DEFAULT_SIDELOAD_PUBLISHER
  ).trim();
  const publisherDisplayName = String(
    process.env.VPHONE_SIDELOAD_PUBLISHER_DISPLAY_NAME || DEFAULT_SIDELOAD_PUBLISHER_DISPLAY
  ).trim();
  if (!publisher.startsWith("CN=")) {
    console.error(`[build-store] sideload publisher must start with CN= (got: ${publisher})`);
    process.exit(1);
  }
  // AppX publisher must exactly match the signing certificate Subject.
  return {
    ...identity,
    publisher,
    publisherDisplayName,
    // Keep Store package family distinct from local test installs.
    identityName: identity.identityName.endsWith(".Dev")
      ? identity.identityName
      : `${identity.identityName}.Dev`
  };
}

function resolveSideloadPfx() {
  const fromEnv = String(process.env.CSC_LINK || "").trim();
  if (fromEnv && fs.existsSync(fromEnv)) return path.resolve(fromEnv);
  const defaultPfx = path.join(desktopRoot, "certs", "vphone-dev-codesign.pfx");
  if (fs.existsSync(defaultPfx)) return defaultPfx;
  return "";
}

function copySideloadAlias(appxPath) {
  const alias = path.join(desktopRoot, "release", "VPhoneSoft-Sideload.appx");
  fs.mkdirSync(path.dirname(alias), { recursive: true });
  fs.copyFileSync(appxPath, alias);
  return alias;
}

function main() {
  const { target, sideload } = readArgs(process.argv.slice(2));
  if (target === "msix") {
    console.error("[build-store] MSIX target needs electron-builder 27+ (current package uses 26.x AppX).");
    console.error("[build-store] Use: pnpm run dist:appx   (Store accepts .appxupload / .appx)");
    process.exit(1);
  }

  let identity = loadIdentity();
  if (sideload) identity = applySideloadIdentity(identity);
  applyIdentityToPackageJson(identity);

  const env = {
    ...process.env,
    CSC_IDENTITY_AUTO_DISCOVERY: "false"
  };

  if (sideload) {
    const pfx = resolveSideloadPfx();
    if (!pfx) {
      console.error("[build-store] Sideload AppX needs certs/vphone-dev-codesign.pfx");
      console.error("[build-store] Run: pnpm run cert:dev");
      process.exit(1);
    }
    env.CSC_LINK = pfx;
    env.CSC_KEY_PASSWORD = env.CSC_KEY_PASSWORD || "vphone-dev-sign";
    console.log("[build-store] mode=sideload (signed local test install)");
    console.log(`[build-store] CSC_LINK=${pfx}`);
  } else {
    // Store re-signs — do not use the local self-signed PFX.
    delete env.CSC_LINK;
    delete env.CSC_KEY_PASSWORD;
    delete env.WIN_CSC_LINK;
    delete env.WIN_CSC_KEY_PASSWORD;
    console.log("[build-store] mode=store (unsigned upload; Partner Center re-signs)");
  }

  console.log(`[build-store] identityName=${identity.identityName}`);
  console.log(`[build-store] publisher=${identity.publisher}`);
  console.log(`[build-store] publisherDisplayName=${identity.publisherDisplayName}`);
  console.log(`[build-store] languages=${identity.languages.join(", ")}`);

  run("pnpm", ["run", "set:version:build"], env);
  // set-build-version rewrites package.json — re-apply identity after it.
  applyIdentityToPackageJson(identity);
  run("pnpm", ["run", "build:desktop"], env);
  run("pnpm", ["exec", "electron-builder", "--win", "appx"], env);

  const uploads = findStorePackages();
  if (!uploads.length) {
    console.error("[build-store] No .appx / .appxupload found under release/");
    process.exit(1);
  }

  if (sideload) {
    const appx = uploads.find((f) => /\.appx$/i.test(f)) || uploads[0];
    const alias = copySideloadAlias(appx);
    console.log("[build-store] Sideload install (after cert trust):");
    console.log(`  Add-AppxPackage -Path "${alias}"`);
    console.log(`  (source) ${appx}`);
    console.log("[build-store] Enable Developer Mode if Windows blocks sideloading.");
  } else {
    console.log("[build-store] Upload these to Partner Center:");
    for (const file of uploads.slice(0, 5)) console.log(`  ${file}`);
    console.log("[build-store] Local install requires: pnpm run dist:appx:sideload");
  }
}

main();
