#!/usr/bin/env node
/**
 * Static file server for docs/examples/demo.html (and the rest of the repo).
 *
 * Camera/mic require a secure context. http://192.168.x.x is NOT secure —
 * use one of:
 *   1) adb reverse (phone opens http://127.0.0.1:PORT)  ← easiest on Android
 *   2) HTTPS with a local cert (--https)
 *   3) Chrome flag: unsafely-treat-insecure-origin-as-secure (dev only)
 */
const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");

const projectRoot = path.resolve(__dirname, "..");
const certDir = path.join(projectRoot, ".certs");
const keyPath = path.join(certDir, "dev-key.pem");
const certPath = path.join(certDir, "dev-cert.pem");

const args = new Set(process.argv.slice(2));
const wantHttps = args.has("--https") || process.env.VPHONE_HTTPS === "1";
const port = Number(process.env.VPHONE_DEMO_PORT || process.env.PORT || 5555);
const host = process.env.VPHONE_DEMO_HOST || "0.0.0.0";

function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".mp3": "audio/mpeg",
    ".map": "application/json"
  };
  return map[ext] || "application/octet-stream";
}

function lanAddresses() {
  const nets = os.networkInterfaces();
  const out = [];
  for (const list of Object.values(nets || {})) {
    for (const net of list || []) {
      if (!net || net.internal) continue;
      if (net.family !== "IPv4" && net.family !== 4) continue;
      out.push(net.address);
    }
  }
  return out;
}

function ensureHttpsCerts() {
  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath)
    };
  }
  fs.mkdirSync(certDir, { recursive: true });
  const subj = "/CN=localhost/O=VPhoneDev/C=VN";
  try {
    execFileSync(
      "openssl",
      [
        "req", "-x509", "-newkey", "rsa:2048",
        "-keyout", keyPath,
        "-out", certPath,
        "-days", "825",
        "-nodes",
        "-subj", subj
      ],
      { stdio: "inherit" }
    );
  } catch (err) {
    console.error("\n[serve-demo] Could not create TLS certs with openssl.");
    console.error("Install openssl, or use adb reverse / Chrome insecure-origin flag instead.\n");
    throw err;
  }
  return {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath)
  };
}

function handler(req, res) {
  const reqPath = decodeURIComponent((req.url || "/").split("?")[0]);
  let rel = reqPath === "/" ? "/docs/examples/demo.html" : reqPath;
  rel = rel.replace(/^\/+/, "");
  const filePath = path.normalize(path.join(projectRoot, rel));
  if (!filePath.startsWith(projectRoot)) {
    res.statusCode = 403;
    res.end("Forbidden");
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.statusCode = 404;
    res.end("Not found");
    return;
  }
  res.setHeader("Content-Type", contentTypeFor(filePath));
  res.setHeader("Cache-Control", "no-store");
  res.statusCode = 200;
  fs.createReadStream(filePath).pipe(res);
}

function printTips(scheme) {
  const lans = lanAddresses();
  console.log("");
  console.log(`VPhone demo server (${scheme}) on ${host}:${port}`);
  console.log(`  Local:  ${scheme}://127.0.0.1:${port}/docs/examples/demo.html`);
  for (const ip of lans) {
    console.log(`  LAN:    ${scheme}://${ip}:${port}/docs/examples/demo.html`);
  }
  console.log("");
  if (scheme === "http") {
    console.log("Camera/mic on a phone over HTTP LAN IP will be BLOCKED (not a secure context).");
    console.log("Pick one:");
    console.log(`  A) Android USB:  adb reverse tcp:${port} tcp:${port}`);
    console.log(`     then on phone open http://127.0.0.1:${port}/docs/examples/demo.html`);
    console.log("  B) HTTPS:        node scripts/serve-demo.cjs --https");
    console.log("  C) Chrome only:  chrome://flags → Insecure origins treated as secure");
    console.log(`     add http://<pc-lan-ip>:${port}`);
  } else {
    console.log("First visit: accept the self-signed certificate warning on the phone.");
    console.log("Certs: .certs/dev-cert.pem + .certs/dev-key.pem");
  }
  console.log("");
}

let server;
if (wantHttps) {
  const tls = ensureHttpsCerts();
  server = https.createServer(tls, handler);
  server.listen(port, host, () => printTips("https"));
} else {
  server = http.createServer(handler);
  server.listen(port, host, () => printTips("http"));
}
