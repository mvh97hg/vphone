# VPhone Library

Single-file WebRTC SIP phone widget for embedding in web apps.

**Canonical docs for the embed library.** Package files: `lib/vphone.min.js` and `lib/fonts/fontawesome-webfont.woff2` (font loaded at runtime; not embedded in the JS).

```bash
cd lib
npm install
npm run build:release   # writes vphone.min.js + fonts/fontawesome-webfont.woff2
npm test
```

Serve `fonts/` next to `vphone.min.js` (same CDN folder). Override with `fontUrl` if needed.

## Quick start (load config from backend)

After login, fetch extension credentials from your backend and pass them into `Vphone.mount({ config })`. Only set fields that differ from defaults. Do not show SIP fields on the host page.

SIP secrets stay **in memory** for the mounted session (not written to `localStorage` on web). Reload/F5 requires the host to fetch again and remount (or use `onCredentialsRequired`).

```html
<script src="vphone.min.js"></script>
<script>
  async function fetchPhoneConfigFromBackend() {
    // Host owns auth — return SIP fields for the signed-in user.
    return fetch("/api/me/phone").then(function (r) { return r.json(); });
    // Expected shape (only overrides; omit defaults):
    // {
    //   Server, Port, Domain, ServerPath?,
    //   Username, Password, PasswordType?,
    //   profileName?, EnableNotifications?, IncomingHeaders?
    // }
  }

  fetchPhoneConfigFromBackend().then(function (sip) {
    var widget = Vphone.mount({
      floating: true,
      config: sip,
      onCredentialsRequired: fetchPhoneConfigFromBackend,
      onStatusChange: function (ev) {
        // ev.status: 'online' | 'offline' | 'register-failed'
      },
      onCallEvent: function (ev) {
        // ev.phase: incoming | outgoing | answered | ended
      }
    });

    // Later:
    // widget.makeCall("1002", { extraHeaders: ["X-Source: web"] });
    // widget.configure(nextSip); // after re-fetch
  });
</script>
```

Floating mounts bottom-right. Defaults: `startCollapsed`, `expandOnIncomingCall`, `collapseOnCallEnd` = `true`. Ringtone is always on. Panel size is fixed to the UI frame (`250×457`) — do not pass `width` / `height`.

Live demo (same pattern): [`docs/examples/demo.html`](../examples/demo.html).

### Registration status

| `status` | Meaning |
| --- | --- |
| `online` | REGISTER OK |
| `offline` | User intentionally unregistered (no auto re-register until register again). F5 remount still auto-registers. |
| `register-failed` | Auth, transport, missing config, … |

`widget.configure(partialConfig)` merges into memory and retries register (unless currently `offline` from intentional unregister).

## Mount options

| Option | Default | Description |
| --- | --- | --- |
| `phoneUrl` | `embedded` | Use embedded UI (default). External URL only if you host UI yourself. |
| `fontUrl` | `fonts/fontawesome-webfont.woff2` beside the script | Font Awesome woff2 URL (absolute or relative). |
| `container` | `null` | CSS selector or element for inline mode. |
| `floating` | `!container` | Floating launcher vs inline. |
| `title` | `VPhone` | Accessibility title. |
| `showStatus` | `true` | Status dot in host chrome. |
| `startCollapsed` | `true` | Floating starts as launcher. |
| `expandOnIncomingCall` | `true` | Expand on inbound / notification click. |
| `collapseOnCallEnd` | `true` | Collapse when call ends. |
| `config` | `{}` | Phone provisioning object. |
| `onStatusChange` | `null` | Registration/status callback (`online` / `offline` / `register-failed`). |
| `onCredentialsRequired` | `null` | Optional `() => config \| Promise<config>` when auth missing. |
| `onCallEvent` | `null` | Call lifecycle callback. |

Instance helpers: `expand()`, `collapse()`, `toggle()`, `isCollapsed()`, `makeCall(number, options?)`, `configure()`, `destroy()`, `iframe`.

`makeCall` options: `extraHeaders` (string array), `callType` (`audio` default, or `video`). Local From display name uses configured `profileName`.

Host `makeCall` returns a `Promise<boolean>`: it first requests mic/camera on the **parent page** (so the browser can show the permission prompt on the user click), then forwards the call into the widget iframe. Prefer `Promise.resolve(phone.makeCall(...)).then(...)`.

Incoming INVITE headers: set `IncomingHeaders: ['X-Ticket-ID', …]` in config; values appear on `onCallEvent` when `phase === 'incoming'`.

## Config toggles

Only include keys that differ from defaults. No legacy aliases.

| Config | Default | Description |
| --- | --- | --- |
| `EnableVideoCalling` | `false` | Video call features. |
| `EnableTransfer` | `true` | Transfer controls. |
| `EnableConference` | `false` | Conference controls. |
| `EnableRingtone` | always `true` | Cannot be disabled. |
| `EnableFreeDial` | `true` | Free-dial control. |
| `EnableSettings` | `false` (web) | Settings gear/menu. |
| `EnableRecordAllCalls` | `false` | Record-all toggle. |
| `EnableBuddies` | `true` | Contacts. |
| `EnableNotifications` | `false` | OS notifications (click focuses tab + expands). |
| `EnableMultiTabLeader` | `true` (browser) | One REGISTER per extension across tabs. |
| `PasswordType` | unset = `plain` | `plain` or `ha1` (explicit HA1 only). |
| `MaxDidLength` | `24` | Max dial length. |

## SIP / media

| Config | Description |
| --- | --- |
| `Server` | WebSocket host. |
| `Port` | WebSocket port. |
| `ServerPath` | Path (default `/ws`). |
| `Domain` | SIP domain; defaults to `Server`. |
| `Username` | Extension. |
| `Password` | Password or HA1. |
| `PasswordType` | `plain` (default) or `ha1`. |
| `IceStunServerJson` | ICE servers JSON string. |
| `MediaConfig` | Optional `ringtone`, `holdMusic`, `busy`, `callWaiting`, `congestion`, `earlyMedia`. |

## Requirements

- Secure origin: HTTPS, localhost, or secure Electron renderer.
- SIP WebSocket + WebRTC/DTLS-SRTP.
- Mic/camera permissions for calls (embedded UI loads in a same-origin Blob iframe with `allow="microphone *; camera *"` — do not strip the iframe `allow` attribute if you wrap the widget).

## Develop

- `lib/vphone.js` — host runtime (build input, not published).
- `lib/scripts/build-single-file.js` — embeds `src/ui` into `vphone.min.js`; copies FA woff2 to `lib/fonts/`.
- Published package: `vphone.min.js` + `fonts/fontawesome-webfont.woff2` + short `lib/README.md` (this guide is under `docs/library`).
