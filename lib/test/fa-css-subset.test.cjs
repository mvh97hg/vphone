const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  subsetFontAwesomeCss,
  collectUsedFaIconNames,
  buildFontAwesomeCss,
  FA_FONT_URL_PLACEHOLDER
} = require("../scripts/build-embedded-ui.js");

module.exports = function testFaCssSubset() {
  const used = collectUsedFaIconNames();
  assert.ok(used.has("fa-phone"));
  assert.ok(used.has("fa-expand"));
  assert.ok(used.size >= 20);

  const sample =
    "@font-face{font-family:'FontAwesome'}" +
    ".fa{display:inline-block}" +
    '.fa-glass:before{content:"\\f000"}' +
    '.fa-phone:before{content:"\\f095"}' +
    '.fa-remove,.fa-close,.fa-times:before{content:"\\f00d"}' +
    ".sr-only{position:absolute}";

  const out = subsetFontAwesomeCss(sample, new Set(["fa-phone", "fa-times"]));
  assert.match(out, /@font-face/);
  assert.match(out, /\.fa\{/);
  assert.match(out, /\.fa-phone:before/);
  assert.match(out, /\.fa-times:before/);
  assert.doesNotMatch(out, /\.fa-glass:before/);
  assert.match(out, /\.sr-only\{/);

  const fa = buildFontAwesomeCss();
  assert.equal(fa.embedFont, false);
  assert.match(fa.css, new RegExp(FA_FONT_URL_PLACEHOLDER));
  assert.doesNotMatch(fa.css, /data:font\/woff2;base64,/);
  assert.ok(fa.cssBytes < 20 * 1024, "subset CSS without embed should be small");

  const fontPath = path.join(__dirname, "..", "fonts", "fontawesome-webfont.woff2");
  assert.equal(fs.existsSync(fontPath), true, "release build ships fonts/fontawesome-webfont.woff2");
};

if (require.main === module) {
  module.exports();
  console.log("fa-css-subset: ok");
}
