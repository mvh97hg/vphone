#!/usr/bin/env node
/**
 * electron-builder defaults to build/icon.ico (+ build/icon.icns on mac).
 * Keep icons/ as the source of truth and sync into build/ before packaging so
 * the Windows .exe / installer do not fall back to the stock Electron icon.
 */
const fs = require("node:fs");
const path = require("node:path");
const { PNG } = require("pngjs");

const desktopRoot = path.resolve(__dirname, "..");
const buildDir = path.join(desktopRoot, "build");
const appxDir = path.join(buildDir, "appx");

const copies = [
  ["icons/win/icon.ico", "icon.ico"],
  ["icons/mac/icon.icns", "icon.icns"],
  ["icons/png/256x256.png", "icon.png"],
  ["icons/png/512x512.png", "icon@2x.png"],
  // NSIS include lives under buildResources (build/).
  ["scripts/installer.nsh", "installer.nsh"]
];

function resizeRgbaBilinear(src, dstWidth, dstHeight) {
  const dst = new PNG({ width: dstWidth, height: dstHeight });
  const xRatio = src.width / dstWidth;
  const yRatio = src.height / dstHeight;
  for (let y = 0; y < dstHeight; y += 1) {
    const sy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * yRatio - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const wy = sy - y0;
    for (let x = 0; x < dstWidth; x += 1) {
      const sx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * xRatio - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const wx = sx - x0;
      const dstIdx = (y * dstWidth + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const p00 = src.data[(y0 * src.width + x0) * 4 + c];
        const p10 = src.data[(y0 * src.width + x1) * 4 + c];
        const p01 = src.data[(y1 * src.width + x0) * 4 + c];
        const p11 = src.data[(y1 * src.width + x1) * 4 + c];
        const top = p00 + (p10 - p00) * wx;
        const bot = p01 + (p11 - p01) * wx;
        dst.data[dstIdx + c] = Math.round(top + (bot - top) * wy);
      }
    }
  }
  return dst;
}

function writeContainedPng(src, outPath, canvasWidth, canvasHeight, logoSize) {
  const resized = resizeRgbaBilinear(src, logoSize, logoSize);
  const canvas = new PNG({ width: canvasWidth, height: canvasHeight });
  const offsetX = Math.floor((canvasWidth - logoSize) / 2);
  const offsetY = Math.floor((canvasHeight - logoSize) / 2);
  PNG.bitblt(resized, canvas, 0, 0, logoSize, logoSize, offsetX, offsetY);
  fs.writeFileSync(outPath, PNG.sync.write(canvas));
}

function ensureAppxAssets() {
  const sourcePath = path.join(desktopRoot, "icons/png/256x256.png");
  if (!fs.existsSync(sourcePath)) {
    console.warn("[ensure-build-icons] missing icons/png/256x256.png for appx assets");
    return;
  }
  fs.mkdirSync(appxDir, { recursive: true });
  const src = PNG.sync.read(fs.readFileSync(sourcePath));
  const specs = [
    ["Square44x44Logo.png", 44, 44, 44],
    ["Square150x150Logo.png", 150, 150, 120],
    ["StoreLogo.png", 50, 50, 50],
    ["Wide310x150Logo.png", 310, 150, 120]
  ];
  for (const [name, w, h, logoSize] of specs) {
    const outPath = path.join(appxDir, name);
    writeContainedPng(src, outPath, w, h, logoSize);
    console.log(`[ensure-build-icons] generated build/appx/${name} (${w}x${h})`);
  }
}

function main() {
  fs.mkdirSync(buildDir, { recursive: true });
  for (const [fromRel, toName] of copies) {
    const from = path.join(desktopRoot, fromRel);
    const to = path.join(buildDir, toName);
    if (!fs.existsSync(from)) {
      console.warn(`[ensure-build-icons] missing source: ${fromRel}`);
      continue;
    }
    fs.copyFileSync(from, to);
    console.log(`[ensure-build-icons] ${fromRel} -> build/${toName}`);
  }
  ensureAppxAssets();
}

main();
