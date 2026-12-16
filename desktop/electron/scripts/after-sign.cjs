#!/usr/bin/env node
/**
 * Re-apply exe icon after electron-builder signing, then re-sign.
 * Icon stamping rewrites the PE and invalidates Authenticode — must sign again.
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { stampWindowsExeIcon } = require("./stamp-exe-icon.cjs");

function findSignTool() {
  const cacheRoot = path.join(
    process.env.LOCALAPPDATA || "",
    "electron-builder",
    "Cache",
    "winCodeSign"
  );
  if (!fs.existsSync(cacheRoot)) return null;
  const preferred = [];
  const fallback = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      if (name.toLowerCase() !== "signtool.exe") continue;
      const norm = full.replace(/\\/g, "/").toLowerCase();
      if (norm.includes("/windows-10/x64/")) preferred.push(full);
      else fallback.push(full);
    }
  };
  walk(cacheRoot);
  return preferred[0] || fallback[0] || null;
}

function resolveCertFile() {
  const link = String(process.env.CSC_LINK || process.env.WIN_CSC_LINK || "").trim();
  if (!link) return "";
  if (link.includes("://") || link.startsWith("data:")) return "";
  return path.resolve(link);
}

function resignWindowsExe(context) {
  if (process.platform !== "win32") return;
  if (context?.electronPlatformName && context.electronPlatformName !== "win32") return;

  const certFile = resolveCertFile();
  const password = String(process.env.CSC_KEY_PASSWORD || process.env.WIN_CSC_KEY_PASSWORD || "");
  if (!certFile || !fs.existsSync(certFile)) {
    console.warn("[after-sign] skip re-sign: CSC_LINK PFX not set/found");
    return;
  }

  const appOutDir = context.appOutDir || "";
  const productName = context.packager?.appInfo?.productFilename
    || context.packager?.appInfo?.productName
    || "VPhone";
  const exePath = path.join(appOutDir, `${productName}.exe`);
  if (!fs.existsSync(exePath)) {
    console.warn("[after-sign] skip re-sign: missing", exePath);
    return;
  }

  const signtool = findSignTool();
  if (!signtool) {
    console.warn("[after-sign] skip re-sign: signtool.exe not found in electron-builder cache");
    return;
  }

  const args = [
    "sign",
    "/fd", "SHA256",
    "/td", "SHA256",
    "/tr", "http://timestamp.digicert.com",
    "/f", certFile,
    "/p", password,
    exePath
  ];
  const result = spawnSync(signtool, args, { encoding: "utf8" });
  if (result.status !== 0) {
    // Retry without timestamp (offline / firewall).
    const localArgs = ["sign", "/fd", "SHA256", "/f", certFile, "/p", password, exePath];
    const local = spawnSync(signtool, localArgs, { encoding: "utf8" });
    if (local.status !== 0) {
      console.warn(
        "[after-sign] re-sign failed:",
        (local.stderr || local.stdout || result.stderr || result.stdout || "").trim()
      );
      return;
    }
    console.log("[after-sign] re-signed (no timestamp):", exePath);
    return;
  }
  console.log("[after-sign] re-signed:", exePath);
}

module.exports = async function afterSign(context) {
  try {
    stampWindowsExeIcon(context, "after-sign");
  } catch (error) {
    console.warn("[after-sign] icon stamp failed:", error && error.message ? error.message : error);
  }
  try {
    resignWindowsExe(context);
  } catch (error) {
    console.warn("[after-sign] re-sign failed:", error && error.message ? error.message : error);
  }
};
