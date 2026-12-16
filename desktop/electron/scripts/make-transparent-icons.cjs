#!/usr/bin/env node
/**
 * Brand icons from source-brand.png (gradient plate + alpha-cutout glyph):
 * - lib: orange glyph only (transparent)
 * - electron: keep cyan→magenta plate, fill glyph (trial: white)
 */
const fs = require("node:fs");
const path = require("node:path");
const { PNG } = require("pngjs");

const desktopRoot = path.resolve(__dirname, "..");
const pngDir = path.join(desktopRoot, "icons", "png");
const sourcePath = path.join(pngDir, "source-brand.png");

// Lib float icon (transparent): orange reads on light + dark pages.
const LIB_GLYPH_COLOR = { r: 255, g: 92, b: 0 }; // #FF5C00
// Electron plate icon: white glyph on cyan→magenta circle.
const ELECTRON_GLYPH_COLOR = { r: 255, g: 255, b: 255 }; // #FFFFFF

function plateRadius(png) {
  const { width: w, height: h, data } = png;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  let maxR = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const a = data[((w * y + x) << 2) + 3];
      if (a < 200) continue;
      const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      if (dist > maxR) maxR = dist;
    }
  }
  return { cx, cy, maxR };
}

function buildCoverage(png) {
  const { width: w, height: h, data } = png;
  const { cx, cy, maxR } = plateRadius(png);
  const inner = maxR * 0.88;
  const coverage = new Float32Array(w * h);
  let marked = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      if (dist > inner) continue;
      const a = data[((w * y + x) << 2) + 3];
      const cov = 1 - a / 255;
      if (cov <= 0.08) continue;
      coverage[y * w + x] = Math.min(1, cov);
      marked += 1;
    }
  }
  return { coverage, marked, maxR, inner };
}

function dilateCoverage(coverage, w, h, radius = 1) {
  if (radius <= 0) return coverage;
  const next = new Float32Array(coverage.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let best = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const v = coverage[yy * w + xx];
          if (v > best) best = v;
        }
      }
      next[y * w + x] = best;
    }
  }
  return next;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Approximate original plate gradient under cutouts (cyan → magenta). */
function plateColorAt(x, y, w, h) {
  const t = (x / Math.max(1, w - 1) + (1 - y / Math.max(1, h - 1))) / 2;
  const u = Math.max(0, Math.min(1, t));
  return {
    r: Math.round(lerp(34, 217, u)),
    g: Math.round(lerp(211, 70, u)),
    b: Math.round(lerp(238, 239, u))
  };
}

function renderTransparent(png, coverage) {
  const { width: w, height: h } = png;
  const out = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const di = (w * y + x) << 2;
      const cov = coverage[y * w + x];
      if (cov <= 0) {
        out.data[di] = 0;
        out.data[di + 1] = 0;
        out.data[di + 2] = 0;
        out.data[di + 3] = 0;
        continue;
      }
      out.data[di] = LIB_GLYPH_COLOR.r;
      out.data[di + 1] = LIB_GLYPH_COLOR.g;
      out.data[di + 2] = LIB_GLYPH_COLOR.b;
      out.data[di + 3] = Math.round(255 * cov);
    }
  }
  return out;
}

/** Keep circular gradient plate; paint glyph holes with electron color. */
function renderPlateWithGlyph(png, coverage, glyphColor) {
  const { width: w, height: h, data } = png;
  const out = new PNG({ width: w, height: h });
  out.data.set(data);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const cov = coverage[y * w + x];
      if (cov <= 0) continue;
      const di = (w * y + x) << 2;
      const plate = plateColorAt(x, y, w, h);
      // Blend glyph over estimated plate so AA edges stay smooth.
      out.data[di] = Math.round(lerp(plate.r, glyphColor.r, cov));
      out.data[di + 1] = Math.round(lerp(plate.g, glyphColor.g, cov));
      out.data[di + 2] = Math.round(lerp(plate.b, glyphColor.b, cov));
      out.data[di + 3] = 255;
    }
  }
  return out;
}

function resizeBox(src, size) {
  const dst = new PNG({ width: size, height: size });
  const xRatio = src.width / size;
  const yRatio = src.height / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.floor(x * xRatio);
      const x1 = Math.min(src.width, Math.ceil((x + 1) * xRatio));
      const y0 = Math.floor(y * yRatio);
      const y1 = Math.min(src.height, Math.ceil((y + 1) * yRatio));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const si = (src.width * sy + sx) << 2;
          const aa = src.data[si + 3] / 255;
          r += src.data[si] * aa;
          g += src.data[si + 1] * aa;
          b += src.data[si + 2] * aa;
          a += aa;
          n += 1;
        }
      }
      const di = (size * y + x) << 2;
      if (a < 0.001 || n === 0) {
        dst.data[di] = 0;
        dst.data[di + 1] = 0;
        dst.data[di + 2] = 0;
        dst.data[di + 3] = 0;
        continue;
      }
      dst.data[di] = Math.round(r / a);
      dst.data[di + 1] = Math.round(g / a);
      dst.data[di + 2] = Math.round(b / a);
      dst.data[di + 3] = Math.round(255 * (a / n));
    }
  }
  return dst;
}

function writePng(filePath, png) {
  fs.writeFileSync(filePath, PNG.sync.write(png));
  console.log(`[make-transparent-icons] wrote ${path.relative(desktopRoot, filePath)}`);
}

/** Minimal ICO with embedded PNG images (Vista+). */
function writeIco(filePath, pngBuffers) {
  const count = pngBuffers.length;
  const headerSize = 6 + count * 16;
  let offset = headerSize;
  const entries = [];
  for (const buf of pngBuffers) {
    const png = PNG.sync.read(buf);
    const size = png.width >= 256 ? 0 : png.width;
    entries.push({ size, buf, offset, bytes: buf.length });
    offset += buf.length;
  }
  const out = Buffer.alloc(offset);
  out.writeUInt16LE(0, 0);
  out.writeUInt16LE(1, 2);
  out.writeUInt16LE(count, 4);
  for (let i = 0; i < count; i += 1) {
    const e = entries[i];
    const o = 6 + i * 16;
    out[o] = e.size;
    out[o + 1] = e.size;
    out[o + 2] = 0;
    out[o + 3] = 0;
    out.writeUInt16LE(1, o + 4);
    out.writeUInt16LE(32, o + 6);
    out.writeUInt32LE(e.bytes, o + 8);
    out.writeUInt32LE(e.offset, o + 12);
    e.buf.copy(out, e.offset);
  }
  fs.writeFileSync(filePath, out);
  console.log(`[make-transparent-icons] wrote ${path.relative(desktopRoot, filePath)}`);
}

function main() {
  const alsoElectron = !process.argv.includes("--lib-only");
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Missing source icon: ${sourcePath}`);
  }
  const raw = PNG.sync.read(fs.readFileSync(sourcePath));
  let { coverage, marked, maxR, inner } = buildCoverage(raw);
  console.log(
    `[make-transparent-icons] glyph=${marked} plateR=${maxR.toFixed(1)} innerR=${inner.toFixed(1)} electron=${alsoElectron}`
  );
  const coverageLib = dilateCoverage(
    coverage,
    raw.width,
    raw.height,
    Math.max(1, Math.round(raw.width / 512))
  );
  const libClean = renderTransparent(raw, coverageLib);

  const libIconDir = path.join(desktopRoot, "..", "..", "src", "ui", "media", "icons");
  fs.mkdirSync(libIconDir, { recursive: true });
  writePng(path.join(libIconDir, "app-icon.png"), resizeBox(libClean, 128));

  if (!alsoElectron) return;

  // Electron: slightly thicker glyph so tray sizes stay readable on the plate.
  const coverageElectron = dilateCoverage(
    coverage,
    raw.width,
    raw.height,
    Math.max(2, Math.round(raw.width / 400))
  );
  const electronClean = renderPlateWithGlyph(raw, coverageElectron, ELECTRON_GLYPH_COLOR);

  const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
  const pngBySize = new Map();
  for (const size of sizes) {
    const scaled =
      size === electronClean.width ? electronClean : resizeBox(electronClean, size);
    const filePath = path.join(pngDir, `${size}x${size}.png`);
    writePng(filePath, scaled);
    pngBySize.set(size, fs.readFileSync(filePath));
  }

  const winDir = path.join(desktopRoot, "icons", "win");
  fs.mkdirSync(winDir, { recursive: true });
  writeIco(
    path.join(winDir, "icon.ico"),
    [16, 24, 32, 48, 64, 128, 256].map((s) => pngBySize.get(s))
  );
}

main();
