const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createElement(tag) {
  const listeners = {};
  const contentWindow = {
    postMessage() {},
    focus() { contentWindow.focused = true; }
  };
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    style: {},
    attributes: {},
    className: '',
    innerHTML: '',
    textContent: '',
    _src: undefined,
    _srcdoc: undefined,
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
    removeChild(child) { this.children = this.children.filter((item) => item !== child); },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === 'src') this._src = String(value);
      if (name === 'srcdoc') this._srcdoc = String(value);
    },
    removeAttribute(name) {
      delete this.attributes[name];
      if (name === 'src') this._src = undefined;
      if (name === 'srcdoc') this._srcdoc = undefined;
    },
    addEventListener(type, handler) { listeners[type] = handler; },
    removeEventListener(type) { delete listeners[type]; },
    dispatchEvent(event) {
      const handler = listeners[event && event.type];
      if (typeof handler === 'function') handler.call(this, event);
    },
    get listeners() { return listeners; },
    focus() { this.focused = true; },
    get contentWindow() { return contentWindow; },
    get src() { return this._src; },
    set src(value) {
      this._src = value == null ? undefined : String(value);
      if (this._src === undefined) delete this.attributes.src;
      else this.attributes.src = this._src;
    },
    get srcdoc() { return this._srcdoc; },
    set srcdoc(value) {
      this._srcdoc = value == null ? undefined : String(value);
      if (this._srcdoc === undefined) delete this.attributes.srcdoc;
      else this.attributes.srcdoc = this._srcdoc;
    }
  };
  return el;
}

function loadVphone(options = {}) {
  const host = createElement('div');
  const body = createElement('body');
  const document = {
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
  const blobHtmlByUrl = new Map();
  let lastEmbedHtml = '';
  function MockBlob(parts) {
    this.parts = parts || [];
    this.type = 'text/html';
  }
  const RealURL = globalThis.URL;
  function MockURL(input, base) {
    return base === undefined ? new RealURL(input) : new RealURL(input, base);
  }
  MockURL.createObjectURL = function createObjectURL(blob) {
    const html = Array.isArray(blob?.parts) ? blob.parts.join('') : String(blob || '');
    lastEmbedHtml = html;
    const url = `blob:https://cdn.example.test/vphone-embed-${blobHtmlByUrl.size}`;
    blobHtmlByUrl.set(url, html);
    return url;
  };
  MockURL.revokeObjectURL = function revokeObjectURL(url) {
    blobHtmlByUrl.delete(url);
  };
  const context = {
    console,
    setTimeout,
    clearTimeout,
    Blob: MockBlob,
    URL: MockURL,
    window: null,
    location: { href: 'https://cdn.example.test/app/' },
    document,
    module: undefined,
    define: undefined,
    __VPhoneEmbeddedUIHtml:
      '<!doctype html><html><head><style>@font-face{src:url(\'__VPHONE_FA_FONT_URL__\')}</style></head><body>Embedded phone</body></html>',
    atob(value) { return Buffer.from(value, 'base64').toString('binary'); },
    addEventListener(type, handler) {
      if (type === 'message' && typeof handler === 'function') messageListeners.push(handler);
    },
    removeEventListener(type, handler) {
      if (type !== 'message') return;
      const idx = messageListeners.indexOf(handler);
      if (idx >= 0) messageListeners.splice(idx, 1);
    }
  };
  context.window = context;
  context.window.location = context.location;
  vm.createContext(context);
  const code = fs.readFileSync(path.join(__dirname, '..', 'vphone.min.js'), 'utf8');
  vm.runInContext(code, context);
  return {
    Vphone: context.Vphone,
    legacyVPhone: context.VPhone,
    legacyOldGlobal: context['Browser' + 'Phone'],
    host,
    getLastEmbedHtml: () => lastEmbedHtml,
    dispatchMessage(data) {
      messageListeners.slice().forEach((handler) => handler({ data }));
    }
  };
}

module.exports = function testVphoneRuntime() {
  const { Vphone, legacyVPhone, legacyOldGlobal, host } = loadVphone();
  assert.equal(legacyVPhone, undefined);
  assert.equal(legacyOldGlobal, Vphone);
  const instance = legacyOldGlobal.mount({
    container: '#host',
    phoneUrl: 'https://phone.example.test/index.html',
    floating: false,
    config: { Language: 'vi', sip: { Username: '1001' } }
  });

  assert.equal(instance.iframe.attributes.src.startsWith('https://phone.example.test/index.html#bpConfig='), true);
  assert.equal(instance.iframe.attributes.tabindex, '-1');
  assert.match(instance.iframe.attributes.allow, /microphone/);
  assert.match(instance.iframe.attributes.allow, /camera/);
  assert.match(instance.iframe.attributes.allow, /autoplay/);
  assert.doesNotMatch(instance.iframe.attributes.allow, /speaker-selection/);
  assert.doesNotMatch(instance.iframe.attributes.allow, /notifications/);
  const encodedConfig = instance.iframe.attributes.src.split('#bpConfig=')[1];
  const passedConfig = JSON.parse(decodeURIComponent(encodedConfig));
  // Defaults omitted from payload.
  assert.equal(passedConfig.EnableSettings, undefined);
  assert.equal(passedConfig.Language, undefined);
  assert.equal(passedConfig.Username, '1001');
  assert.equal(passedConfig.sip, undefined);
  assert.ok(!instance.iframe.srcdoc);
  assert.equal(host.children.length, 1);

  const focusTest = loadVphone();
  const focusInstance = focusTest.Vphone.mount({
    container: '#host',
    phoneUrl: 'https://phone.example.test/index.html',
    floating: false,
    config: { Language: 'vi', Username: '1005' }
  });
  assert.equal(typeof focusInstance.iframe.listeners.load, 'function');
  focusInstance.iframe.dispatchEvent({ type: 'load' });
  assert.equal(focusInstance.iframe.focused, true);
  assert.equal(focusInstance.iframe.contentWindow.focused, true);

  const { Vphone: VphoneWithSettings, host: settingsHost } = loadVphone();
  const settingsInstance = VphoneWithSettings.mount({
    container: '#host',
    phoneUrl: 'https://phone.example.test/index.html',
    floating: false,
    config: { EnableSettings: true, EnableRecordAllCalls: true }
  });
  const settingsConfig = JSON.parse(decodeURIComponent(settingsInstance.iframe.attributes.src.split('#bpConfig=')[1]));
  assert.equal(settingsConfig.EnableSettings, true);
  assert.equal(settingsConfig.EnableRecordAllCalls, true);
  assert.equal(settingsHost.children.length, 1);

  const { Vphone: VphoneLegacyConfig } = loadVphone();
  const legacyInstance = VphoneLegacyConfig.mount({
    container: '#host',
    phoneUrl: 'https://phone.example.test/index.html',
    floating: false,
    // Legacy keys must be ignored (no aliases).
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
  const legacyConfig = JSON.parse(decodeURIComponent(legacyInstance.iframe.attributes.src.split('#bpConfig=')[1]));
  assert.equal(legacyConfig.Server, 'pbx.example.test');
  assert.equal(legacyConfig.Port, 7443);
  assert.equal(legacyConfig.Username, '1001');
  assert.equal(legacyConfig.Password, 'secret');
  assert.equal(legacyConfig.Domain, 'pbx.example.test');
  assert.equal(legacyConfig.wssServer, undefined);
  assert.equal(legacyConfig.ServerPath, undefined);
  assert.equal(legacyConfig.Language, undefined);
  assert.equal(legacyConfig.EnableSettings, true);

  const { Vphone: VphonePhoneConfig } = loadVphone();
  const phoneConfigInstance = VphonePhoneConfig.mount({
    container: '#host',
    phoneUrl: 'https://phone.example.test/index.html',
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
  const phoneConfig = JSON.parse(decodeURIComponent(phoneConfigInstance.iframe.attributes.src.split('#bpConfig=')[1]));
  assert.equal(phoneConfig.Server, 'nested.example.test');
  assert.equal(phoneConfig.Port, 8443);
  assert.equal(phoneConfig.Username, '1002');
  assert.equal(phoneConfig.EnableSettings, true);

  const embeddedLoad = loadVphone();
  const { Vphone: VphoneEmbedded, host: embeddedHost } = embeddedLoad;
  const embeddedInstance = VphoneEmbedded.mount({
    container: '#host',
    floating: false,
    // width/height ignored — always UI frame size
    width: '999px',
    height: '999px',
    config: {
      Language: 'en',
      Server: 'embedded.example.test',
      Username: '1003'
    }
  });
  const embeddedHtml = embeddedLoad.getLastEmbedHtml();
  assert.match(embeddedHtml, /window\.__VPhoneEmbedConfig/);
  assert.equal(embeddedInstance.iframe.attributes.tabindex, '-1');
  assert.match(String(embeddedInstance.iframe.src || embeddedInstance.iframe.attributes.src || ''), /^blob:/);
  assert.match(embeddedHtml, /window\.__VphoneEmbedConfig = window\.__VPhoneEmbedConfig/);
  assert.match(embeddedHtml, /embedded\.example\.test/);
  assert.match(embeddedHtml, /"Language":"en"/);
  assert.match(embeddedHtml, /"Username":"1003"/);
  assert.match(
    embeddedHtml,
    /https:\/\/cdn\.example\.test\/fonts\/fontawesome-webfont\.woff2/
  );
  assert.doesNotMatch(embeddedHtml, /__VPHONE_FA_FONT_URL__/);
  assert.equal(embeddedHost.children.length, 1);
  // width/height mount options are ignored — panel always uses UI frame 250x457
  const styles = [];
  (function walk(node) {
    if (!node) return;
    if (node.style && node.style.cssText) styles.push(String(node.style.cssText));
    (node.children || []).forEach(walk);
  })(embeddedHost.children[0]);
  const frameCss = styles.join('\n');
  assert.match(frameCss, /width:250px/);
  assert.match(frameCss, /height:457px/);
  assert.doesNotMatch(frameCss, /999px/);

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

  const minLoad = loadVphone();
  const { Vphone: VphoneAgain, host: minHost } = minLoad;
  const minifiedInstance = VphoneAgain.mount({
    container: '#host',
    floating: false,
    config: {
      Language: 'en',
      Server: 'minified.example.test',
      Username: '1004'
    }
  });
  const minHtml = minLoad.getLastEmbedHtml();
  assert.match(String(minifiedInstance.iframe.src || minifiedInstance.iframe.attributes.src || ''), /^blob:/);
  assert.match(minHtml, /window\.__VPhoneEmbedConfig/);
  assert.match(minHtml, /minified\.example\.test/);
  assert.equal(minHost.children.length, 1);

  assert.equal(typeof minifiedInstance.configure, 'function');
  assert.equal(typeof VphoneAgain.configure, 'function');
  const configurePosts = [];
  minifiedInstance.iframe.contentWindow.postMessage = (msg) => { configurePosts.push(msg); };
  assert.equal(minifiedInstance.configure({ Username: '1004', Password: 'secret' }), true);
  assert.equal(configurePosts.some((msg) => msg && msg.action === 'configure'), true);

  const runtimeSrc = fs.readFileSync(path.join(__dirname, '..', 'vphone.js'), 'utf8');
  assert.match(runtimeSrc, /onCredentialsRequired/);
  assert.match(runtimeSrc, /vphone-credentials-required/);
  assert.match(runtimeSrc, /REGISTER_FAILED/);
  // Embedded UI must use Blob URL (not srcdoc) so getUserMedia has a real origin.
  assert.match(runtimeSrc, /createObjectURL/);
  assert.match(runtimeSrc, /revokeObjectURL/);
  assert.match(runtimeSrc, /Do NOT use iframe\.srcdoc/);
  // Host makeCall primes getUserMedia on the parent (keeps user-gesture for the prompt).
  assert.match(runtimeSrc, /primeParentMediaAccess/);
  assert.match(runtimeSrc, /media-failed/);
};
