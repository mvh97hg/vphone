# VPhone Library

Single-file WebRTC SIP phone widget for embedding in web apps (`vphone.min.js`).

**Full docs:** [`docs/library/README.md`](../docs/library/README.md)  
**Demo:** [`docs/examples/demo.html`](../docs/examples/demo.html)

## Build

```bash
cd lib
npm install
npm run build:release   # writes vphone.min.js + fonts/fontawesome-webfont.woff2
npm test
```

Serve `fonts/` next to `vphone.min.js`. Override with `fontUrl` if needed.

## Sample — load SIP config from backend

```html
<script src="vphone.min.js"></script>
<script>
  async function fetchPhoneConfigFromBackend() {
    return fetch("/api/me/phone").then(function (r) { return r.json(); });
  }

  fetchPhoneConfigFromBackend().then(function (sip) {
    Vphone.mount({
      floating: true,
      config: sip,
      onCredentialsRequired: fetchPhoneConfigFromBackend
    });
  });
</script>
```
