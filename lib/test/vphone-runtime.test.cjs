const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createElement(tag) {
  const listeners = {};
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    style: { cssText: '' },
    attributes: {},
    className: '',
    classList: {
      toggle() {},
      add() {},
      remove() {},
      contains() { return false; }
    },
    innerHTML: '',
    textContent: '',
    appendChild(child) {
      this.children.push(child);
      child.parentNode = this;
      return child;
    },
    removeChild(child) {
      this.children = this.children.filter((item) => item !== child);
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    getAttribute(name) {
      return name in this.attributes ? this.attributes[name] : null;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener(type, handler) { listeners[type] = handler; },
    removeEventListener(type) { delete listeners[type]; },
    dispatchEvent(event) {
      const handler = listeners[event && event.type];
      if (typeof handler === 'function') handler.call(this, event);
    },
    get listeners() { return listeners; },
    focus() { this.focused = true; }
  };

  if (String(tag).toLowerCase() === 'div') {
    el.attachShadow = function attachShadow() {
      const sr = createElement('shadow-root');
      el.shadowRoot = sr;
      return sr;
    };
  }
  return el;
}

function loadVphone() {
  const host = createElement('div');
  const head = createElement('head');
  head.querySelector = () => null;
  const body = createElement('body');
  const document = {
    head,
    body,
    createElement,
    querySelector(selector) { return selector === '#host' ? host : null; },
    getElementsByTagName(tag) {
      if (String(tag).toLowerCase() !== 'script') return [];
      return [{ src: 'https://cdn.example.test/vphone.min.js' }];
    },
    currentScript: { src: 'https://cdn.example.test/vphone.min.js' }
  };
  const messageListeners = [];
  const context = {
    console,
    setTimeout,
    clearTimeout,
    URL: globalThis.URL,
    navigator: { userAgent: 'node-test', mediaDevices: undefined },
    Element: function Element() {},
    window: null,
    location: { href: 'https://cdn.example.test/app/' },
    document,
    module: undefined,
    define: undefined,
    addEventListener(type, handler) {
      if (type === 'message' && typeof handler === 'function') messageListeners.push(handler);
    },
    removeEventListener(type, handler) {
      if (type !== 'message') return;
      const idx = messageListeners.indexOf(handler);
      if (idx >= 0) messageListeners.splice(idx, 1);
    },
    postMessage(data) {
      messageListeners.slice().forEach((handler) => handler({ data }));
    }
  };
  context.window = context;
  context.window.location = context.location;
  vm.createContext(context);
  const code = fs.readFileSync(path.join(__dirname, '..', 'vphone.min.js'), 'utf8');
  vm.runInContext(code, context);
  assert.ok(context.__VPhoneEmbeddedAssets, 'min bundle must expose __VPhoneEmbeddedAssets');
  return {
    Vphone: context.Vphone,
    legacyVPhone: context.VPhone,
    legacyOldGlobal: context['Browser' + 'Phone'],
    host,
    head,
    context,
    dispatchMessage(data) {
      messageListeners.slice().forEach((handler) => handler({ data }));
    },
    findShadowHost(node) {
      const walk = (n) => {
        if (!n) return null;
        if (n.className === 'bp-embed-shadow-host' || n.attributes?.['data-vphone-embed'] === 'shadow') {
          return n;
        }
        for (const child of n.children || []) {
          const found = walk(child);
          if (found) return found;
        }
        return null;
      };
      return walk(node);
    }
  };
}

module.exports = function testVphoneRuntime() {
  const { Vphone, legacyVPhone, legacyOldGlobal, host } = loadVphone();
  assert.equal(legacyVPhone, undefined);
  assert.equal(legacyOldGlobal, Vphone);

  // phoneUrl iframe path removed — mount still works via Shadow assets; iframe always null.
  const instance = legacyOldGlobal.mount({
    container: '#host',
    phoneUrl: 'https://phone.example.test/index.html',
    floating: false,
    config: { Language: 'vi', sip: { Username: '1001' } }
  });
  assert.equal(instance.iframe, null);
  assert.ok(instance.shadowRoot);
  assert.equal(host.children.length, 1);
  instance.destroy();

  const focusTest = loadVphone();
  const focusInstance = focusTest.Vphone.mount({
    container: '#host',
    floating: false,
    config: { Language: 'vi', Username: '1005' }
  });
  const shadowHost = focusTest.findShadowHost(focusTest.host.children[0]);
  assert.ok(shadowHost);
  assert.equal(shadowHost.attributes.tabindex, '-1');
  assert.equal(shadowHost.attributes['data-vphone-embed'], 'shadow');
  focusInstance.destroy();

  const { Vphone: VphoneWithSettings, host: settingsHost, head: settingsHead } = loadVphone();
  const settingsInstance = VphoneWithSettings.mount({
    container: '#host',
    floating: false,
    config: { EnableSettings: true, EnableRecordAllCalls: true, Username: '1001' }
  });
  assert.equal(settingsInstance.iframe, null);
  assert.ok(settingsInstance.shadowRoot);
  assert.equal(settingsHost.children.length, 1);
  // FA @font-face injected on document.head (not into host page CSS tree otherwise).
  assert.ok(settingsHead.children.length >= 1);
  assert.match(settingsHead.children[0].textContent, /fontawesome-webfont\.woff2|FontAwesome/);
  settingsInstance.destroy();

  const { Vphone: VphoneLegacyConfig } = loadVphone();
  const legacyInstance = VphoneLegacyConfig.mount({
    container: '#host',
    floating: false,
    wssServer: 'ignored.example.test',
    config: {
      Server: 'pbx.example.test',
      Port: 7443,
      Domain: 'pbx.example.test',
      Username: '1001',
      Password: 'secret',
      EnableSettings: true
    }
  });
  assert.equal(legacyInstance.iframe, null);
  assert.ok(legacyInstance.shadowRoot);
  legacyInstance.destroy();

  const { Vphone: VphonePhoneConfig } = loadVphone();
  const phoneConfigInstance = VphonePhoneConfig.mount({
    container: '#host',
    floating: false,
    config: {
      phone: {
        Server: 'nested.example.test',
        Port: 8443,
        Username: '1002'
      },
      EnableSettings: true
    }
  });
  assert.equal(phoneConfigInstance.iframe, null);
  phoneConfigInstance.destroy();

  const embeddedLoad = loadVphone();
  const { Vphone: VphoneEmbedded, host: embeddedHost } = embeddedLoad;
  const embeddedInstance = VphoneEmbedded.mount({
    container: '#host',
    floating: false,
    width: '999px',
    height: '999px',
    config: {
      Language: 'en',
      Server: 'embedded.example.test',
      Username: '1003'
    }
  });
  assert.equal(embeddedInstance.iframe, null);
  assert.ok(embeddedInstance.shadowRoot);
  assert.equal(embeddedHost.children.length, 1);
  const styles = [];
  (function walk(node) {
    if (!node) return;
    if (node.style && node.style.cssText) styles.push(String(node.style.cssText));
    (node.children || []).forEach(walk);
  })(embeddedHost.children[0]);
  const frameCss = styles.join('\n');
  assert.match(frameCss, /width:280px/);
  assert.match(frameCss, /height:457px/);
  assert.doesNotMatch(frameCss, /999px/);
  // Shadow CSS must include isolation preamble.
  const shadowCss = String(
    (embeddedInstance.shadowRoot.children || [])
      .map((c) => c.textContent || '')
      .join('\n')
  );
  assert.match(shadowCss, /:host\{all:initial/);
  assert.doesNotMatch(shadowCss, /bp-embed-frame/);
  embeddedInstance.destroy();

  const floatingLoad = loadVphone();
  const floatingDefault = floatingLoad.Vphone.mount({
    floating: true,
    config: { Username: '7001' }
  });
  assert.equal(floatingDefault.isCollapsed(), true);
  floatingDefault.expand();
  assert.equal(floatingDefault.isCollapsed(), false);
  floatingLoad.dispatchMessage({ type: 'vphone-call', payload: { phase: 'ended' } });
  assert.equal(floatingDefault.isCollapsed(), true);
  floatingDefault.destroy();

  const floatingKeepOpen = loadVphone();
  const floatingOpen = floatingKeepOpen.Vphone.mount({
    floating: true,
    startCollapsed: false,
    expandOnIncomingCall: false,
    collapseOnCallEnd: false,
    config: { Username: '7002' }
  });
  assert.equal(floatingOpen.isCollapsed(), false);
  floatingKeepOpen.dispatchMessage({ type: 'vphone-call', payload: { phase: 'ended' } });
  assert.equal(floatingOpen.isCollapsed(), false);
  floatingOpen.destroy();

  const minLoad = loadVphone();
  const { Vphone: VphoneAgain, host: minHost, context: minCtx } = minLoad;
  const minifiedInstance = VphoneAgain.mount({
    container: '#host',
    floating: false,
    config: {
      Language: 'en',
      Server: 'minified.example.test',
      Username: '1004'
    }
  });
  assert.equal(minifiedInstance.iframe, null);
  assert.ok(minifiedInstance.shadowRoot);
  assert.equal(minHost.children.length, 1);

  assert.equal(typeof minifiedInstance.configure, 'function');
  assert.equal(typeof VphoneAgain.configure, 'function');
  const configurePosts = [];
  const origPost = minCtx.postMessage;
  minCtx.postMessage = (msg) => { configurePosts.push(msg); };
  assert.equal(minifiedInstance.configure({ Username: '1004', Password: 'secret' }), true);
  assert.equal(configurePosts.some((msg) => msg && msg.action === 'configure'), true);
  minCtx.postMessage = origPost;
  minifiedInstance.destroy();

  const runtimeSrc = fs.readFileSync(path.join(__dirname, '..', 'vphone.js'), 'utf8');
  assert.match(runtimeSrc, /onCredentialsRequired/);
  assert.match(runtimeSrc, /vphone-credentials-required/);
  assert.match(runtimeSrc, /REGISTER_FAILED/);
  assert.match(runtimeSrc, /mountEmbeddedShadow|attachShadow/);
  assert.match(runtimeSrc, /:host\{all:initial/);
  assert.match(runtimeSrc, /Shadow DOM only|iframe embed was removed|Shadow DOM \(attachShadow\) is required/);
  assert.doesNotMatch(runtimeSrc, /createElement\(['"]iframe['"]\)/);
  assert.doesNotMatch(runtimeSrc, /bp-embed-frame/);
  assert.doesNotMatch(runtimeSrc, /IFRAME_ALLOW_POLICY/);
  assert.match(runtimeSrc, /FA_FONT_CDN_FALLBACK|cdnjs\.cloudflare\.com.*font-awesome/);
  assert.match(runtimeSrc, /ensureFaFontWithFallback|probeFontUrl/);
  // Host makeCall still primes getUserMedia on the click gesture.
  assert.match(runtimeSrc, /primeParentMediaAccess/);
  assert.match(runtimeSrc, /media-failed/);

  // Shadow mount path end-to-end again after destroy.
  const shadowLoad = loadVphone();
  const directInstance = shadowLoad.Vphone.mount({
    container: '#host',
    floating: false,
    config: { Server: 'direct.example.test', Username: '1009' }
  });
  assert.equal(directInstance.iframe, null);
  assert.ok(directInstance.shadowRoot);
  assert.equal(shadowLoad.host.children.length, 1);
  assert.ok(shadowLoad.head.children.length >= 1);
  assert.match(
    shadowLoad.head.children[0].textContent,
    /https:\/\/cdn\.example\.test\/fonts\/fontawesome-webfont\.woff2|FontAwesome/
  );
  directInstance.destroy();
};
