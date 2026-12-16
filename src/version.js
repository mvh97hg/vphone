/**
 * Build identity for SIP User-Agent and packaging.
 * Bundlers replace __VPHONE_BUILD_VERSION__ with yy.mm.dd at build time.
 */

function pad2(value) {
  return String(value).padStart(2, "0");
}

/** @param {Date} [date] */
export function formatBuildVersion(date = new Date()) {
  const yy = date.getFullYear() % 100;
  const mm = date.getMonth() + 1;
  const build = date.getDate() * 2000 + date.getHours() * 60 + date.getMinutes();
  return `${yy}.${mm}.${build}.0`;
}

// esbuild `define` injects a string literal; fallback is today's date for raw source.
export const VPHONE_BUILD_VERSION =
  typeof __VPHONE_BUILD_VERSION__ !== "undefined"
    ? __VPHONE_BUILD_VERSION__
    : formatBuildVersion();

export function getSipUserAgentString(version = VPHONE_BUILD_VERSION) {
  const ver = String(version || formatBuildVersion()).trim() || formatBuildVersion();
  return `VPhone/${ver}`;
}
