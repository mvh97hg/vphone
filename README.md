# VPhone

WebRTC SIP softphone for Asterisk/FreeSWITCH, with a reusable **single-file** embed library and an Electron desktop shell.

## Layout

- `src/` — source of truth (UI, SIP core, SDK, vendor)
- `lib/vphone.min.js` — **release** embed library (+ `lib/fonts/` for Font Awesome)
- `desktop/electron/` — Electron app
- `docs/` — all project documentation

## Docs

- [`docs/library/README.md`](docs/library/README.md) — embed library (`Vphone.mount`, config, build)
- [`docs/electron/README.md`](docs/electron/README.md) — desktop
- [`docs/examples/README.md`](docs/examples/README.md) — demos
- [`docs/examples/demo.html`](docs/examples/demo.html) — load SIP from backend + `makeCall`

## Embed (web)

```bash
cd lib && npm install && npm run build:release
```

```html
<script src="lib/vphone.min.js"></script>
<script>
  fetch("/api/me/phone")
    .then(function (r) { return r.json(); })
    .then(function (sip) {
      var phone = Vphone.mount({
        floating: true,
        config: sip,
        onCredentialsRequired: function () {
          return fetch("/api/me/phone").then(function (r) { return r.json(); });
        }
      });
      // phone.makeCall("1002", { extraHeaders: ["X-Source: web"] });
    });
</script>
```

Serve `lib/fonts/fontawesome-webfont.woff2` next to `vphone.min.js`. Full API: [`docs/library/README.md`](docs/library/README.md).

## Build / test library

```bash
cd lib
npm test
npm run build:release
```

## Electron

```bash
cd desktop/electron
pnpm install
pnpm start
```

See [`docs/electron/README.md`](docs/electron/README.md).

## Requirements

- HTTPS / localhost / secure Electron for mic/camera
- SIP WebSocket + WebRTC
- Asterisk 13/16+ or compatible PBX

## License

GNU Affero General Public License v3.0. See `LICENSE`.
