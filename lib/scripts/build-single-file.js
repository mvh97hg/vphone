#!/usr/bin/env node
/**
 * Build single-file VPhone library.
 * Output: lib/vphone.min.js
 */

const fs = require('fs');
const path = require('path');
const terser = require('terser');
const { buildEmbeddedPayloadModule } = require('./build-embedded-ui');

async function buildSingleFile() {
  const libDir = path.join(__dirname, '../');
  const sourceRuntimePath = path.join(libDir, 'vphone.js');
  const outputMinPath = path.join(libDir, 'vphone.min.js');

  const runtimeCode = fs.readFileSync(sourceRuntimePath, 'utf8');
  const embeddedPayload = await buildEmbeddedPayloadModule();
  const combinedCode = embeddedPayload.moduleCode + '\n\n' + runtimeCode;

  const minified = await terser.minify(combinedCode, {
    compress: true,
    mangle: true,
    format: { comments: false }
  });

  if (minified.error) {
    throw minified.error;
  }

  fs.writeFileSync(outputMinPath, minified.code, 'utf8');

  // Ship Font Awesome woff2 beside the min bundle (loaded at runtime; not embedded).
  const fontSource = path.join(
    libDir,
    '..',
    'src',
    'vendor',
    'font-awesome',
    'fonts',
    'fontawesome-webfont.woff2'
  );
  const fontOutDir = path.join(libDir, 'fonts');
  const fontOutPath = path.join(fontOutDir, 'fontawesome-webfont.woff2');
  if (fs.existsSync(fontSource)) {
    fs.mkdirSync(fontOutDir, { recursive: true });
    fs.copyFileSync(fontSource, fontOutPath);
  }

  [
    path.join(libDir, 'vphone.combined.js'),
    path.join(libDir, 'vphone.min.js.map'),
    path.join(libDir, 'embedded-ui-data.js'),
    path.join(libDir, 'vphone-widget.js'),
    path.join(libDir, 'vphone-widget.min.js')
  ].forEach((file) => {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  });

  console.log('Build complete');
  console.log('  Output:', outputMinPath);
  console.log('  Size:', Buffer.byteLength(minified.code, 'utf8'), 'bytes');
  console.log('  Embedded UI HTML size:', embeddedPayload.htmlLength, 'bytes');
  if (embeddedPayload.faIconCount != null) {
    console.log(
      '  FA CSS subset:',
      embeddedPayload.faIconCount,
      'icons,',
      embeddedPayload.faCssBytes,
      'bytes (font runtime)'
    );
  }
  if (fs.existsSync(fontOutPath)) {
    console.log('  Font file:', fontOutPath, `(${fs.statSync(fontOutPath).size} bytes)`);
  }
  console.log('  Languages embedded:', embeddedPayload.langCount);
}

buildSingleFile().catch((error) => {
  console.error('Build failed:', error && error.message ? error.message : error);
  process.exit(1);
});
