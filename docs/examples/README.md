# VPhone examples

## `demo.html`

Host-style embed using `lib/vphone.min.js`:

- Simulate / fetch SIP config from backend, then `Vphone.mount({ floating: true, config })`
- `makeCall(number, { extraHeaders })`
- Status: `online` / `offline` / `register-failed`
- Optional `onCredentialsRequired`
- Incoming caller + `IncomingHeaders` in status

**Run:** from repo root:

```bash
node scripts/serve-demo.cjs
```

Open `http://127.0.0.1:5555/docs/examples/demo.html` on the PC.  
Override SIP via query/hash: `?Server=…&Username=…&Password=…`

### Phone + camera/mic (important)

Browsers only allow camera/mic in a **secure context** (`https://` or `http://127.0.0.1` / `localhost`).  
`http://192.168.x.x` on a phone is **not** secure — getUserMedia fails even if the app “asked for permission”.

Because the PC may have no camera, test video on the phone with one of these:

1. **Android USB reverse (recommended)** — phone uses localhost, traffic goes to the PC:
   ```bash
   adb reverse tcp:5555 tcp:5555
   ```
   On the phone open `http://127.0.0.1:5555/docs/examples/demo.html`

2. **HTTPS on the LAN:**
   ```bash
   node scripts/serve-demo.cjs --https
   ```
   Open `https://<pc-lan-ip>:5555/...` and accept the self-signed cert warning.

3. **Chrome/Edge flag (dev only):** `chrome://flags` → *Insecure origins treated as secure* → add `http://<pc-lan-ip>:5555`

Full API: [`docs/library/README.md`](../library/README.md).
