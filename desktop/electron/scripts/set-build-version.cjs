#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");

const packageJsonPath = path.join(__dirname, "..", "package.json");

function pad2(value) {
  return String(value).padStart(2, "0");
}

function buildSemver(now) {
  const year = now.getFullYear() % 100;
  const month = now.getMonth() + 1;
  // Pack day + HH:mm into Build (<= 63439 < 65535) so each minute is unique
  // while keeping Revision=0 (required by Microsoft Store Partner Center).
  const build = now.getDate() * 2000 + now.getHours() * 60 + now.getMinutes();
  return `${year}.${month}.${build}`;
}

function buildRevision() {
  return "0";
}

function buildVersion(now) {
  return `${buildSemver(now)}.${buildRevision()}`;
}

function main() {
  const pkgRaw = fs.readFileSync(packageJsonPath, "utf8");
  const pkg = JSON.parse(pkgRaw);
  const now = new Date();
  const displayVersion = buildVersion(now);
  const semverVersion = buildSemver(now);
  const revision = buildRevision(now);

  pkg.version = semverVersion;
  pkg.build = pkg.build || {};
  pkg.build.buildNumber = revision;
  pkg.build.buildVersion = `${semverVersion}.${revision}`;
  pkg.build.appx = pkg.build.appx || {};
  pkg.build.appx.setBuildNumber = true;
  // Unique staging under release/ per build (no separate dist/).
  // finalize renames win-unpacked -> release/VPhone-<ver>-win.
  pkg.build.directories = pkg.build.directories || {};
  pkg.build.directories.output = `release/_pack-${displayVersion}`;
  pkg.build.directories.buildResources =
    pkg.build.directories.buildResources || "build";
  pkg.build.artifactName = `VPhone-${displayVersion}.\${ext}`;
  pkg.build.nsis = pkg.build.nsis || {};
  pkg.build.nsis.artifactName = `VPhone-Setup-${displayVersion}.\${ext}`;
  pkg.build.portable = pkg.build.portable || {};
  pkg.build.portable.artifactName = `VPhone-${displayVersion}-win`;

  fs.writeFileSync(packageJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
  console.log(`[set-build-version] app version: ${semverVersion}.${revision}`);
  console.log(`[set-build-version] artifact version: ${displayVersion}`);
  console.log(
    `[set-build-version] pack staging: ${pkg.build.directories.output}`
  );
}

main();
