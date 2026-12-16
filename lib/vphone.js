/**
 * ============================================================================
 *                        Browser Phone Library
 * ============================================================================
 *
 * DOM-first single-file embedding runtime.
 *
 * @license GNU Affero General Public License v3.0
 * @copyright 2020-2026 Conrad de Wet & Contributors
 * @version 0.3.34
 * @repository https://github.com/mvh97hg/vphone
 *
 * ============================================================================
 */

(function(global, factory) {
    'use strict';

    if (typeof module === 'object' && typeof module.exports === 'object') {
        module.exports = factory(global);
    } else if (typeof define === 'function' && define.amd) {
        define([], function() { return factory(global); });
    } else {
        var api = factory(global);
        global.Vphone = api;
        global.BrowserPhone = api;
    }
}(typeof window !== 'undefined' ? window : global, function(global) {
    'use strict';

    var VERSION = '0.3.34';
    var LIBRARY_VERSION = '1.0.0';

    var PHONE_MODES = {
        STANDALONE: 'standalone',
        EMBEDDED: 'embed',
        FLOATING: 'floating',
        INLINE: 'inline'
    };

    var STATUS_COLORS = {
        ONLINE: '#22c55e',
        OFFLINE: '#9ca3af',
        CONNECTING: '#f59e0b',
        REGISTER_FAILED: '#ef4444'
    };

    // Embed mounts use Shadow DOM only (no iframe). CSS is injected into the shadow
    // root so host-page styles cannot override the phone UI.

    function safeClone(obj) {
        try {
            return JSON.parse(JSON.stringify(obj || {}));
        } catch (e) {
            console.warn('Vphone: Failed to clone object', e);
            return {};
        }
    }

    function createStatusDot(color) {
        var dot = document.createElement('span');
        dot.style.cssText = 'width:10px;height:10px;border-radius:50%;background:' +
            (color || STATUS_COLORS.OFFLINE) +
            ';display:inline-block;';
        return dot;
    }

    var MOUNT_OPTION_KEYS = {
        phoneUrl: true,
        config: true,
        floating: true,
        container: true,
        title: true,
        showStatus: true,
        startCollapsed: true,
        expandOnIncomingCall: true,
        collapseOnCallEnd: true,
        onStatusChange: true,
        onCallEvent: true,
        onCredentialsRequired: true
    };

    // Matches UI phoneFrame250 shell — not configurable via mount options.
    var PHONE_UI_FRAME_SIZE = { width: '280px', height: '457px' };

    var PHONE_CONFIG_DEFAULTS = {
        Language: 'vi',
        EnableSettings: false,
        EnableNotifications: false,
        EnableRingtone: true,
        EnableVideoCalling: false,
        EnableTransfer: true,
        EnableConference: false,
        EnableRecordAllCalls: false,
        EnableFreeDial: true,
        EnableBuddies: true,
        EnableMultiTabLeader: true,
        ServerPath: '/ws',
        MaxDidLength: 24,
    };

    var REMOVED_CONFIG_KEYS = {
        wssServer: true, WSSSERVER: true, WebSocketPort: true, webSocketPort: true, WSSPORT: true,
        SipDomain: true, sipDomain: true, DOMAIN: true,
        SipUsername: true, username: true, SIPUSER: true,
        SipPassword: true, password: true, sipPassword: true, SIPPASSWORD: true,
        SipPasswordType: true, SIPPASSWORDTYPE: true,
        NotificationsActive: true, SettingsButton: true,
        HideRecordAllCallsButton: true, DisableFreeDial: true, DisableBuddies: true,
        multiTabLeader: true, serverPath: true, WSSPATH: true,
        HoldMode: true,
        width: true, height: true
    };

    function normalizePhoneConfig(input) {
        var source = input && typeof input === 'object' ? input : {};
        var out = {};
        var key;

        for (key in source) {
            if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
            if (key === 'sip' || key === 'phone' || REMOVED_CONFIG_KEYS[key]) continue;
            out[key] = source[key];
        }

        if (source.phone && typeof source.phone === 'object') {
            for (key in source.phone) {
                if (!Object.prototype.hasOwnProperty.call(source.phone, key)) continue;
                if (REMOVED_CONFIG_KEYS[key]) continue;
                out[key] = source.phone[key];
            }
        }
        if (source.sip && typeof source.sip === 'object') {
            for (key in source.sip) {
                if (!Object.prototype.hasOwnProperty.call(source.sip, key)) continue;
                if (REMOVED_CONFIG_KEYS[key]) continue;
                out[key] = source.sip[key];
            }
        }

        out.EnableRingtone = true;

        if (out.IncomingHeaders !== undefined) {
            var rawHeaders = out.IncomingHeaders;
            var headerList = Array.isArray(rawHeaders)
                ? rawHeaders
                : (typeof rawHeaders === 'string' ? rawHeaders.split(/[\s,]+/) : []);
            out.IncomingHeaders = headerList
                .map(function(name) { return String(name || '').trim(); })
                .filter(Boolean);
        }

        return out;
    }

    function compactPhoneConfig(input) {
        var normalized = normalizePhoneConfig(input);
        var out = {};
        var key;
        for (key in normalized) {
            if (!Object.prototype.hasOwnProperty.call(normalized, key)) continue;
            if (normalized[key] === undefined || normalized[key] === null) continue;
            if (Object.prototype.hasOwnProperty.call(PHONE_CONFIG_DEFAULTS, key) &&
                PHONE_CONFIG_DEFAULTS[key] === normalized[key]) {
                continue;
            }
            if (key === 'EnableRingtone') continue;
            out[key] = normalized[key];
        }
        return out;
    }

    function mergePhoneConfig(target, source) {
        return Object.assign(target || {}, normalizePhoneConfig(source || {}));
    }

    function extractTopLevelPhoneConfig(opts) {
        var extracted = {};
        var key;

        for (key in opts) {
            if (!Object.prototype.hasOwnProperty.call(opts, key)) continue;
            if (MOUNT_OPTION_KEYS[key]) continue;
            if (REMOVED_CONFIG_KEYS[key]) continue;
            extracted[key] = opts[key];
        }

        return normalizePhoneConfig(extracted);
    }

    function applyStatus(statusRefs, payload) {
        var status = (payload && payload.status) || '';
        var online = !!(payload && (payload.online || payload.registered || status === 'online'));
        if (!status) status = online ? 'online' : 'offline';
        var text = (payload && payload.text)
            ? payload.text
            : (online ? 'Online' : (status === 'register-failed' ? 'Register failed' : 'Offline'));
        var color = online
            ? STATUS_COLORS.ONLINE
            : (status === 'register-failed' ? STATUS_COLORS.REGISTER_FAILED : STATUS_COLORS.OFFLINE);

        if (statusRefs.launcherDot) statusRefs.launcherDot.style.background = color;
        if (statusRefs.headerDot) statusRefs.headerDot.style.background = color;
        if (statusRefs.headerText) statusRefs.headerText.textContent = text;
    }

    function postToPhoneFrame(mountObj, message) {
        // Shadow mounts share the host window; widget listens on window.message.
        var targetWindow = mountObj.messageTarget || global;
        if (typeof targetWindow.postMessage === 'function') {
            targetWindow.postMessage(message, '*');
        }
    }

    function normalizeMakeCallOptions(options) {
        // Single host call API: makeCall(number, options?).
        // callType defaults to audio. Local From displayName uses configured profileName.
        var opts = (options && typeof options === 'object' && !Array.isArray(options)) ? options : {};
        return {
            callType: opts.callType === 'video' ? 'video' : 'audio',
            extraHeaders: Array.isArray(opts.extraHeaders) ? opts.extraHeaders : null,
            autoExpand: opts.autoExpand !== false
        };
    }

    /**
     * Host-page makeCall may lose user-activation before GUM inside the widget.
     * Prime mic/camera on the host click gesture first (Shadow DOM shares this page).
     */
    function primeParentMediaAccess(constraints) {
        try {
            if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
                return Promise.reject(new Error('Media devices unavailable'));
            }
            return navigator.mediaDevices.getUserMedia(constraints || { audio: true, video: false })
                .then(function(stream) {
                    try {
                        if (stream && typeof stream.getTracks === 'function') {
                            stream.getTracks().forEach(function(track) {
                                try { track.stop(); } catch (e) { /* ignore */ }
                            });
                        }
                    } catch (e2) { /* ignore */ }
                    return true;
                });
        } catch (err) {
            return Promise.reject(err);
        }
    }

    function mediaAccessErrorMessage(err) {
        var name = String(err && err.name || '');
        var message = String(err && err.message || err || '').trim();
        if (name === 'NotAllowedError' || /permission|not allowed|denied/i.test(message)) {
            return 'Microphone permission required. Allow access and try again.';
        }
        if (name === 'NotFoundError') {
            return 'No microphone/camera found.';
        }
        return message || 'Could not access microphone/camera.';
    }

    function normalizeMountConfig(options) {
        var opts = options || {};
        var phoneConfig = extractTopLevelPhoneConfig(opts);
        mergePhoneConfig(phoneConfig, opts.config || {});
        phoneConfig = compactPhoneConfig(phoneConfig);

        return {
            phoneUrl: opts.phoneUrl || 'embedded',
            // Optional absolute/relative URL to Font Awesome woff2 (default: fonts/ next to vphone.min.js).
            fontUrl: typeof opts.fontUrl === 'string' ? opts.fontUrl.trim() : '',
            config: phoneConfig,
            width: PHONE_UI_FRAME_SIZE.width,
            height: PHONE_UI_FRAME_SIZE.height,
            floating: (opts.floating !== undefined) ? !!opts.floating : !opts.container,
            container: opts.container || null,
            title: opts.title || 'VPhone',
            showStatus: opts.showStatus !== false,
            startCollapsed: opts.startCollapsed !== false,
            expandOnIncomingCall: opts.expandOnIncomingCall !== false,
            collapseOnCallEnd: opts.collapseOnCallEnd !== false,
            onStatusChange: opts.onStatusChange || null,
            onCallEvent: opts.onCallEvent || null,
            onCredentialsRequired: opts.onCredentialsRequired || null
        };
    }

    function resolveVphoneScriptUrl() {
        try {
            if (document.currentScript && document.currentScript.src) {
                return String(document.currentScript.src);
            }
        } catch (e) { /* ignore */ }
        try {
            var scripts = document.getElementsByTagName('script');
            for (var i = scripts.length - 1; i >= 0; i -= 1) {
                var src = scripts[i] && scripts[i].src ? String(scripts[i].src) : '';
                if (/vphone(?:\.min)?\.js(?:\?|#|$)/i.test(src)) return src;
            }
        } catch (e2) { /* ignore */ }
        return '';
    }

    // Public CDN fallback when host/bundle fonts/fontawesome-webfont.woff2 is missing.
    var FA_FONT_CDN_FALLBACK =
        'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/4.7.0/fonts/fontawesome-webfont.woff2';

    function resolveFaFontUrl(explicitUrl) {
        // Prefer absolute href so Shadow CSS @font-face resolves against the host origin.
        var baseHref = '';
        try {
            if (window.location && window.location.href) baseHref = String(window.location.href);
        } catch (e0) { /* ignore */ }
        if (explicitUrl) {
            try {
                return new URL(explicitUrl, baseHref || undefined).href;
            } catch (e) {
                return explicitUrl;
            }
        }
        var scriptUrl = resolveVphoneScriptUrl();
        if (scriptUrl) {
            try {
                return new URL('fonts/fontawesome-webfont.woff2', scriptUrl).href;
            } catch (e2) { /* ignore */ }
        }
        if (baseHref) {
            try {
                return new URL('fonts/fontawesome-webfont.woff2', baseHref).href;
            } catch (e3) { /* ignore */ }
        }
        return 'fonts/fontawesome-webfont.woff2';
    }

    function probeFontUrl(url) {
        if (!url) return Promise.resolve(false);
        if (typeof fetch !== 'function') return Promise.resolve(true);
        return fetch(String(url), {
            method: 'GET',
            mode: 'cors',
            cache: 'force-cache',
            credentials: 'omit'
        }).then(function(res) {
            return !!(res && res.ok);
        }).catch(function() {
            return false;
        });
    }

    function paintFaFontCss(faCss, fontUrl) {
        return String(faCss || '').split('__VPHONE_FA_FONT_URL__').join(
            String(fontUrl || '').replace(/'/g, '%27')
        );
    }

    // Suppress known browser-extension / host-bridge promise rejections.
    global.addEventListener('unhandledrejection', function(event) {
        try {
            var reason = String((event && event.reason) ? (event.reason.message || event.reason) : '');
            if (reason.indexOf('FN_NOT_FOUND: "siteFrame.closeSiteFrame"') > -1 ||
                reason.indexOf('FN_NOT_FOUND: "cardFrame.closeCardFrame"') > -1 ||
                reason.indexOf('FN_NOT_FOUND: "passkey.closePasskeyConditionalList"') > -1 ||
                // Host/extension bridges (e.g. 3demo.html) sometimes touch undefined.callApi on GUM.
                /reading 'callApi'|Cannot read properties of undefined \(reading 'callApi'\)/i.test(reason)) {
                event.preventDefault();
            }
        } catch (e) {}
    });

    function sanitizeMountConfig(config, mode) {
        var cfg = compactPhoneConfig(config || {});
        cfg.AppMode = mode || PHONE_MODES.EMBEDDED;
        cfg.phoneShell = 'embedded';
        // Only keep non-default phone flags; Language defaults to vi inside the UI.
        return cfg;
    }

    function getEmbeddedAssets() {
        if (global.__VPhoneEmbeddedAssets && typeof global.__VPhoneEmbeddedAssets === 'object') {
            return global.__VPhoneEmbeddedAssets;
        }
        return null;
    }

    function ensureDocumentFontFace(faCss, resolvedFontUrl) {
        if (!document || !document.head || !faCss) return null;
        var resolved = paintFaFontCss(faCss, resolvedFontUrl);
        var m = resolved.match(/@font-face\s*\{[^}]*\}/i);
        if (!m) return null;
        var existing = document.head.querySelector('style[data-vphone-fa-font="1"]');
        if (existing) {
            existing.textContent = m[0];
            existing.setAttribute('data-vphone-fa-url', String(resolvedFontUrl || ''));
            return existing;
        }
        var style = document.createElement('style');
        style.setAttribute('type', 'text/css');
        style.setAttribute('data-vphone-fa-font', '1');
        style.setAttribute('data-vphone-fa-url', String(resolvedFontUrl || ''));
        style.textContent = m[0];
        document.head.appendChild(style);
        return style;
    }

    /**
     * Apply host/bundled FA font immediately, then fall back to a public CDN if
     * the primary woff2 cannot be fetched (missing fonts/ on host).
     */
    function ensureFaFontWithFallback(faCss, primaryFontUrl, shadowStyleEl, phoneCss) {
        var primary = String(primaryFontUrl || '');
        var headStyle = ensureDocumentFontFace(faCss, primary);
        function applyUrl(url) {
            var faResolved = paintFaFontCss(faCss, url);
            if (headStyle) {
                var face = faResolved.match(/@font-face\s*\{[^}]*\}/i);
                if (face) {
                    headStyle.textContent = face[0];
                    headStyle.setAttribute('data-vphone-fa-url', String(url || ''));
                }
            } else {
                headStyle = ensureDocumentFontFace(faCss, url);
            }
            if (shadowStyleEl) {
                shadowStyleEl.textContent = faResolved + '\n' + toShadowCss(phoneCss || '');
            }
        }

        if (!primary || primary === FA_FONT_CDN_FALLBACK) {
            applyUrl(primary || FA_FONT_CDN_FALLBACK);
            return;
        }

        probeFontUrl(primary).then(function(ok) {
            if (ok) return;
            console.warn('Vphone: host Font Awesome font missing; falling back to CDN.', primary);
            applyUrl(FA_FONT_CDN_FALLBACK);
        });
    }

    function toShadowCss(css) {
        // Reset inherited host styles; keep display:block so the host sizes correctly.
        var isolationPreamble =
            ':host{all:initial;display:block;box-sizing:border-box;width:100%;height:100%;' +
            'overflow:hidden;font-family:Roboto,Arial,sans-serif;color:#1d2533;line-height:normal;' +
            '-webkit-text-size-adjust:100%;}' +
            ':host *,:host *::before,:host *::after{box-sizing:border-box;}';
        var rewritten = String(css || '')
            .replace(/:root\b/g, ':host')
            .replace(/html:has\(body\.phoneEmbeddedApp\)/g, ':host')
            .replace(/body\.phoneEmbeddedApp/g, '.phoneEmbeddedApp')
            .replace(/body\.phoneStandaloneApp/g, '.phoneStandaloneApp')
            .replace(/(^|\n)\s*html\s*\{/g, '$1:host {')
            .replace(/(^|\n)\s*body\s*\{/g, '$1.phoneEmbeddedApp {');
        return isolationPreamble + '\n' + rewritten;
    }

    function ensureShadowRuntime(assets) {
        if (!assets) return;
        global.__VPhoneLangPacks = assets.langPacks || global.__VPhoneLangPacks || {};
        global.__VphoneLangPacks = global.__VPhoneLangPacks;
        if (assets.ringtoneUrl && !global.__VPhoneRingtoneUrl) {
            global.__VPhoneRingtoneUrl = assets.ringtoneUrl;
        }
        if (!global.SIP && assets.sipJs) {
            (0, eval)(assets.sipJs);
        }
        if (typeof global.__VPhoneMountWidget !== 'function' && assets.bootJs) {
            global.__VPhoneEmbedSkipAutoBoot = true;
            (0, eval)(assets.bootJs);
        }
    }

    function mountEmbeddedShadow(hostElement, cfg, fontUrl, assets) {
        if (!hostElement) {
            throw new Error('Vphone.mount: host element is required');
        }
        if (typeof document.createElement !== 'function') {
            throw new Error('Vphone.mount: document.createElement is unavailable');
        }

        var shell = document.createElement('div');
        if (typeof shell.attachShadow !== 'function') {
            throw new Error('Vphone.mount: Shadow DOM (attachShadow) is required; iframe embed was removed');
        }

        shell.className = 'bp-embed-shadow-host';
        shell.setAttribute('tabindex', '-1');
        shell.setAttribute('data-vphone-embed', 'shadow');
        shell.style.cssText = 'box-sizing:border-box;width:100%;height:100%;border:0;display:block;overflow:hidden;background:#fff;';
        hostElement.appendChild(shell);

        var shadow = shell.attachShadow({ mode: 'open' });
        var styleEl = document.createElement('style');
        styleEl.setAttribute('type', 'text/css');
        styleEl.setAttribute('data-vphone-shadow-css', '1');
        // Primary host/bundle font first; CDN fallback if probe fails.
        var primaryFaCss = paintFaFontCss(assets.faCss || '', fontUrl);
        styleEl.textContent = primaryFaCss + '\n' + toShadowCss(assets.phoneCss || '');
        shadow.appendChild(styleEl);
        ensureFaFontWithFallback(assets.faCss || '', fontUrl, styleEl, assets.phoneCss || '');

        var phoneContainer = document.createElement('div');
        phoneContainer.id = 'Phone';
        phoneContainer.className = 'phoneEmbeddedApp';
        phoneContainer.setAttribute('data-phone-shell', 'embedded');
        phoneContainer.style.cssText = 'box-sizing:border-box;width:100%;height:100%;margin:0;padding:0;overflow:hidden;';
        shadow.appendChild(phoneContainer);

        var widget = null;
        return {
            root: shell,
            frame: null,
            focusEl: shell,
            shadowRoot: shadow,
            dispose: function() {
                try {
                    if (widget && typeof widget.destroy === 'function') widget.destroy();
                } catch (e) { /* ignore */ }
                widget = null;
                if (shell.parentNode) shell.parentNode.removeChild(shell);
            },
            bootstrap: function() {
                ensureShadowRuntime(assets);
                if (typeof global.__VPhoneMountWidget === 'function') {
                    widget = global.__VPhoneMountWidget({ root: phoneContainer, config: cfg });
                    global.__VPhoneWidget = widget;
                }
            },
            getWidget: function() {
                return widget;
            }
        };
    }

    function mountPhoneFrame(hostElement, mountConfig, mode) {
        var cfg = sanitizeMountConfig(mountConfig.config, mode);
        if (mountConfig.phoneUrl && mountConfig.phoneUrl !== 'embedded') {
            console.warn('Vphone.mount: phoneUrl iframe embed was removed; using Shadow DOM assets instead.');
        }
        var assets = getEmbeddedAssets();
        if (!assets || typeof assets !== 'object') {
            throw new Error('Vphone.mount: embedded UI assets missing. Rebuild vphone.min.js with embedded assets.');
        }
        return mountEmbeddedShadow(hostElement, cfg, resolveFaFontUrl(mountConfig.fontUrl || ''), assets);
    }

    function focusPhoneFrame(domMount) {
        if (!domMount) return false;
        try {
            var el = domMount.focusEl || domMount.root;
            if (el && typeof el.focus === 'function') {
                el.focus();
                return true;
            }
        } catch (e) { /* ignore */ }
        return false;
    }

    function mountInline(container, mountConfig) {
        if (!container) {
            throw new Error('Vphone.mount: container element not found');
        }

        var root = document.createElement('div');
        root.className = 'bp-embed-root';
        root.style.cssText = 'display:flex;flex-direction:column;align-items:flex-start;';

        var statusWrap = document.createElement('div');
        statusWrap.style.cssText = 'display:flex;align-items:center;gap:8px;font:600 12px/1.2 Roboto,Arial,sans-serif;color:#1a1a1a;margin-bottom:8px;';

        var statusDot = createStatusDot();
        var statusText = document.createElement('span');
        statusText.textContent = 'Offline';

        statusWrap.appendChild(statusDot);
        statusWrap.appendChild(statusText);

        if (mountConfig.showStatus !== false) {
            root.appendChild(statusWrap);
        }

        var contentHost = document.createElement('div');
        contentHost.className = 'bp-embed-host';
        contentHost.style.cssText = 'box-sizing:border-box;width:' + mountConfig.width + ';height:' + mountConfig.height + ';border:0;display:block;overflow:hidden;';
        root.appendChild(contentHost);

        container.innerHTML = '';
        container.appendChild(root);

        var domMount = mountPhoneFrame(contentHost, mountConfig, PHONE_MODES.EMBEDDED);
        domMount.bootstrap();
        setTimeout(function() { focusPhoneFrame(domMount); }, 0);

        return {
            root: root,
            frame: null,
            shadowRoot: domMount.shadowRoot || null,
            dispose: typeof domMount.dispose === 'function' ? domMount.dispose : null,
            messageTarget: global,
            statusRefs: {
                launcherDot: null,
                headerDot: statusDot,
                headerText: statusText
            },
            expand: function() {},
            collapse: function() {},
            isCollapsed: function() { return false; }
        };
    }

    function mountFloating(mountConfig) {
        var root = document.createElement('div');
        root.className = 'bp-float-root';
        root.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000;font-family:Roboto,Arial,sans-serif;display:flex;align-items:flex-end;gap:10px;';

        var launcher = document.createElement('button');
        launcher.type = 'button';
        launcher.className = 'bp-float-launcher';
        launcher.style.cssText = 'width:56px;height:56px;border:none;border-radius:50%;cursor:pointer;background:transparent;padding:0;display:flex;align-items:center;justify-content:center;position:relative;';
        launcher.setAttribute('aria-label', 'Toggle phone widget');
        launcher.innerHTML = '<img class="bp-float-launcher-icon" alt="" width="44" height="44" draggable="false" style="display:block;width:44px;height:44px;pointer-events:none;user-select:none;filter:drop-shadow(0 0 1px rgba(255,255,255,.85)) drop-shadow(0 1px 2px rgba(0,0,0,.45))" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAAOwUlEQVR4Ae3BC7CdVWEo4O/f+5yQRwkveYzmAhFQXlmgqLdFKqEXaJIDTQDFgvvi6G2pOtKO096p1VtdyxZpx1ZnOre2Cm0t/IiiELVCNChFyMsq1CwLpWBLHoiCQAJ5kZx9zl9mdqZJUMsJkJN9YH2foiiKoiiKoiiKoiiKoiiKoiiKoiiKoiiKoiiKoiiKoiiKoiiKoiiKoiiKoiiKoij6XuUlrOmYgQ9hKrp4Aj/BD5Cxuqpt8iI2oM80HW3sj0Fsw/qqNmrPGMJv+tm6eLzpuA1fxc1V7TEvMpU+0XRMwbvxDhyBNrr4AT6Oz1W1ES+gpuP1+DymYxBTMeCnNViHhfj/WFnVGi8ClT7QdByMz2M2Kj9tBH+P91a1LV5ATcc+GMQgpuBwvB6vxWwcjpYdtuLL+EhVu9sEV9nLmo798SWcrmcbFuN+BMxGGw2uxaVVbYtx0HRMwYl4O96CQ+ywER/Dn1e1TSaotr2o6ZiCz+JsOzyB91S1q2JwLX6IszGIWTgyBotS1rWHpaybsodSdnMMPoNHcQL2xSTMxpkxWJ6yn5iA2vaSpqOFP8HbUWEDPos3YH4Mlla1NTG4C2swF4MIODwGX0tZ1zhJ2eaULYvBNRjEazCAGfj1GNwbg/tSNqFU9pKm41zcgEFsw9twI34Pl2M9FlS1pZ7WdFyCT2GynmtxaVXb7DlqOiZhDqZjPX6EVXiyqg37bzQds/EpvErPVlyGq6paY4Jo2wuajv3wRRyMBgmfqmpNDJZhM87BeTFYkbLVKVsZg9WYhwEEHBGDRSnreg5icB5uwPm4GL+J38bFMQgxqGLwUMq2eYaUrYrB9TgRx2AAc/BwDO5K2YTQthfE4N24WM8SvLuqdT0tZWKwHJtxDubHYEXKVscgYy3mYgCzMDMGi1LWtZtiMBMXooUKFQbxMpyCX0cnBtNicE/KtthJyjbFYCFm4CS0cRbuT9ndJoC2cdZ07INP42AMo1PVHrCTlInBCmzCEBbEYHlVWxODlViFuRjELBwZg0Up69oNMfh3fAmfx01YicdwAKaihf3wK3hrDB6Nwd0pa2yXsuEY3IwZeA0GcGYMFqfsx/pc2ziLwWvxflS4HVekrPEMKWtisBxbMQ/zY/DtqrY6Bt/HWszBIGbhlTFYlLKuMUpZk7KHU7Y6Zfek7I6UfTEGf43FGMCrMIj9sQCzYnBryjbbLmUjMViMgFdjMk6NwbUp26qPtY2zGHRwtp4/q2r/5OdImRgsxzYMYX4MVlS11TFYiX/HEAZxImbG4KaUjXgeUjacsjUx+BJuwKE4Fm0ch1+NweKUrbNdyroxWIx5OASHYlIMbklZ32obZzH4DZyMLj6Yskf8N1LWxGAZtmIe5sdgWVVbE4O78R8YwiBmYUoMvpGy5y1lUvZoDG7AvTgd03AYhmKwKGWP2y5lW2LwXVyMSTgFi1P2Q32qbZzF4DK8Ehvwxynb4lmkrInBMmzDPMyPwYqqtjoGd+MH+DUM4GTckLJHPYumQwwOiMG+MWjHoJuyxjOkrEnZ3TH4B8zGITgQs2OwMGWbbBeDhzAZp2MA/yMGn0tZow+1jbMYvAcz8Bg+lrIRY5CyJgbL0MUczI/BP1W1VTG4G9NxKgaxOmXLPIsYvAnL8D5choticHwMNsTgRykbtZOUPRqDf8BZOBSH4tgYfDFlo56WMjG4CxfiAMzEt1K2Sh9qGX+Vnq1o7IaqNoor8EHshxuajl+uag2uRFfPK4zNUTgQ++IgnITLcBv+sek4vemo7KSqPYgL8CM9Q3iXnVS1J3AFGrRxWdNR6UMt429YzxS07aaqNoqP4f2YjhubjjdiGI2exth8GZfjr/ENrEeDNt6Ixbi86djHTqra/Xgvuqjwh03HYXb1WazSMwdH6kNt4ywGF+AYtHBlyjbaTSkTgxV4EufifByJk/R8KWVLPYuUbUnZrSm7KWXXxOCv8D0ciZdjAKfhqBjcnLKu7WJwL47CSZjmaSm7xXYpG47B/piNQTyUsqX6TMv4+5GefXCw56iqNfgL/AH2w0V6tmKR56CqPVnVrsdp+H1sRYWL8NGmo7JdVWsQ8YSedzYdB9vV57BVz7lNR0ufaRl/D+oZwAmeh6rWYCW22uFa/Ivnoaptw5/hEjyFCu/FXDupag/gaj0H4ny7uh/36DkZh+gzLePvTjR6ftHz0HSciesxTc+t+N2q1nieqlqDL+D3MYpBXNF0TLarK9HVc07T8V+q2ii+rmcajtVnWsbfXdim501Nx4DnoOmYiy/gAD234oKqtt4LpKo1+Ct8S88szLWrf8X39ZyK6Xa1DA0qvFafaRl/D+MePcfhKLup6ZiL67C/nm/i/Kq23gusqg3jcoygwlvtpKp1cZue6TjCrlbiKT0z9ZmWcVbVurhFzz44x25oOn4BV2E/PV/DBVXtCXvOEqzSc1rTMcWuVuoZwLF2tQ6b9bxMn2nZO76MET0XNR2Dxq6xwzb8XlV7wh5U1bbiDj0H4wC7ugeNnsPtajM26DlMn2nZO+7EfXpOxhuMUVXbhOv1TMI7jI8H9Axgil09YodfsJOqNoLH9UzTZ1r2gqq2FdfpaeOdTcfu+CQ26rm06TjenrdeT4NRu9qEYT3DftqTeob1mZa95xps1PNmHG6Mqtr9uFrPvvjTpqNlz/ocEt6HtXb1ON6LhM/4aX+IK/B+fWbA3rMKN+ISTMe78QfG7qN4Mw7BPFyM2h5S1R5B9DNUtVFc6eeoakuwRB9q20tSJgZr8XYM4LgYXJuyDcYgZRtisAVz0cJpMViYsnWKMWvZu/4ZN+k5CO9vOipjdxX+Uc8h+HTTMUUxZi17UVUbxRV4Ss87EYxRVduKd+ExPWfgj5qOlmJMWva+O3G1nqn4eNMxyRhVtfvxOxhBhd/B/1GMScteVtUaJDysZzbeYfdch4+jwQA+0XScq3hWbX0gZRtisAnz0ML/jMGNKVtnDFLWxOB2nIjjMAnzYvCdlD2g+Lna+kQMvo834UhMw/ExuD5lI8YgZSMx+DpOxRGYjHNicGfKHlD8TG19ImUjMfguLsZkzMSWGCxJ2Zik7KkYLMLpeAWmYH4M7onBv6WseIZKn2k6fgt/iTa2YH5Vu8VuaDpejq/gFD2b8Nv4TFUbtRuajmk4FcejjTW4DY9WtQmvrc/E4Hs4BgGDOCMGX0nZOmOUsg0x+DJ+CYdjEoYwLQZ3pGzEs2g6WjG4CDfiMszBr+JCXIqBGHw7ZSMmsLY+k7ImBrdhCIdgOt4QgxtT9pQxStmmGNyIWTgGbZyK18Xg9pQ96edoOgbwIXwCB+gZRYMKk3EGZsTg6ynrmqDa+lDKtsRgKS7EVMzAMTH4Ssq6xihlT8VgIfbDKWjjGLw5BqticF/KGjtpOtr4I3wAbT134F34NLqYhQGcjJkxWJSyrgmorU+l7OEY3IvzMIBjcWAMFqds1BilrBuDr+MhnI7J2A8X4NUx+G7KnvC0pqOFD+MDaGEUo5iKv6tqy2NwE1ZjDgYxCzNjsChlXRNMWx+LwX3YgLPQwinoxmBJyhpjlLImZXfF4Kt4DWagjVnoxGAgBvfhd/H/0MYIPoJbMIT5MVha1dbGYCUexBwMYhaOjsHNKeuaQNr6WMrE4DvYB6ehhdOxOQbLU7ZbUvZIDK7DRrwekzEN/wuX4my0MYIP46NYim04B+fFYFlVWxuDjLWYiwGcgJkxuDllXRNEW59LWROD23EoTkELZ2BdDL6Tst2SsuGULYnBDTgIr0Ybk1FhBB/Cn1S10ZQ1MViGrRjC/BgsqWprY5CxFnMxgFl4ZQwWpaxrAmibAFI2GoNv4GiciBbOxFMxWJGyxm5K2eMxWIhF2B+H6/kIrqhqo7ZLWRODZdiCISyIwdKqtjYGGaswhAGciCNi8LWUdfW5tgkiZd0YLMLROAFtnIGtMViessZuSpmUPRSDG/A3+CRurmqjniFlTQyWYyuGsCAGy6ramhh8H2sxB4MIODoGi1I2rI9VJpimYyr+Fheiwgg+gQ9WtW32sKajhf+LP8Y6LKhqy5qOCm/DlZiMBtfhN6raFn2qbYJJ2XAMvorDcDLa+CW8MgaLU7bNHpSyJgbLsQ3zMD8GS6va2hhkPIg5GMQszIzBV1M2og+1TUAp68ZgEabgF9FCwGkxuDVlT9iDUtbEYCmGMYTzYrC0qq1N2coYrMY8DOBEPJayb+tDbRNUykZjcCs2YjbaOALnxmBlDFanbI9JmRgswwjmYn4MlqZsbQwyHsFctPGqGFyVsmF9pm0CS1kTgxW4D2dhMg7EW7A5BnembNQekrImBkuwDUOYH4MlVe3BGHwPr8Wx2BfXpOxxfaZtgkuZlN0dg2/il/EyTMLZOCEGS1O2wR6SsiYGy7AFQ5gfg2VVbU0MDsdZqFCn7CF9pu1FImUPxeALmIlj0cLxeGsM1sbg3pQ19oCUNTFYjg34NSyIwVK8DqeiwSdT9rA+0/YikrJNMViI9TgNkzAd5+OkGPxzyh63B6SsicG3sRnnYAFeg6nYiCtStkmfaXuRSdloDFZgEU7GDLRwHP53DKbF4Hspe8oLLGVisBwDmIOpehbi6pT1nbYXoZRJ2Y9j8Fk8iddhCibjdFwcg5EY3J+yLV5AMTgKH8Jhen6Mt1W1dfpQ5SWg6Tgal+M8DNphLT6Na7CmqjWeo6ajwmz8HY7Q8zAWVLUV+lTlJaLpaGE2Pow3om2HjfgGrsateLKqNcao6TgIH8B7MFnPf+AtVe0ufazyEtN0DOAMvA+/gn3s6nHcgdvxLfwAWzBc1RpPazoGMBUn4HxcgkP0NFiKS6raA/pc5SWq6agwC+/BeTgYlV2NYiN+gh9iPabg5XgFpqNlh434C1xe1TabACqFpmM/vAnn40wchgFj9yQW4k+r2r+aQCrFLpqOaXgV3oCTcBRejoMwiC424EH8G1bgm3iwqk04leJZNR1tDGIAXYxguKoVRVEURVEURVEURVEURVEURVEURVEURVEURVEURVEURVEURVEURVEURVEURVEUxXj4T/YtOu8A2WBFAAAAAElFTkSuQmCC">';

        var launcherDot = createStatusDot();
        launcherDot.style.cssText += 'position:absolute;right:6px;bottom:6px;border:2px solid #fff;';
        launcher.appendChild(launcherDot);

        var panel = document.createElement('div');
        panel.className = 'bp-float-panel';
        panel.style.cssText = 'box-sizing:border-box;width:' + mountConfig.width + ';height:' + mountConfig.height + ';background:#fff;border:1px solid #d1d5db;border-radius:14px;box-shadow:0 16px 36px rgba(0,0,0,.28);overflow:hidden;display:none;';

        var contentHost = document.createElement('div');
        contentHost.className = 'bp-embed-host';
        contentHost.style.cssText = 'box-sizing:border-box;width:100%;height:100%;overflow:hidden;';
        panel.appendChild(contentHost);

        root.appendChild(panel);
        root.appendChild(launcher);
        document.body.appendChild(root);

        var domMount = mountPhoneFrame(contentHost, mountConfig, PHONE_MODES.FLOATING);
        var collapsed = (mountConfig.startCollapsed !== false);
        domMount.bootstrap();

        function sync() {
            panel.style.display = collapsed ? 'none' : 'block';
            launcher.style.display = 'flex';
        }

        function expand() {
            collapsed = false;
            sync();
            setTimeout(function() { focusPhoneFrame(domMount); }, 0);
        }

        function collapse() {
            collapsed = true;
            sync();
        }

        launcher.addEventListener('click', function() {
            if (collapsed) expand();
            else collapse();
        });

        sync();
        setTimeout(function() {
            if (!collapsed) focusPhoneFrame(domMount);
        }, 0);

        return {
            root: root,
            frame: null,
            shadowRoot: domMount.shadowRoot || null,
            dispose: typeof domMount.dispose === 'function' ? domMount.dispose : null,
            messageTarget: global,
            statusRefs: {
                launcherDot: launcherDot,
                headerDot: null,
                headerText: null
            },
            expand: expand,
            collapse: collapse,
            isCollapsed: function() { return collapsed; }
        };
    }

    var activeMountedInstance = null;

    function mount(options) {
        var config = normalizeMountConfig(options);
        var mountObj;

        try {
            if (config.floating) {
                mountObj = mountFloating(config);
            } else {
                var container = (typeof config.container === 'string')
                    ? document.querySelector(config.container)
                    : config.container;
                mountObj = mountInline(container, config);
            }
        } catch (e) {
            console.error('Vphone.mount failed:', e);
            throw e;
        }

        var messageHandler = null;

        function setupMessageListener() {
            if (messageHandler) return;

            messageHandler = function(event) {
                var payload = event.data || {};

                if (payload.type === 'vphone-status') {
                    applyStatus(mountObj.statusRefs, payload);
                    if (typeof config.onStatusChange === 'function') {
                        try {
                            config.onStatusChange(payload);
                        } catch (e) {
                            console.error('Vphone: onStatusChange callback error:', e);
                        }
                    }
                    return;
                }

                if (payload.type === 'vphone-credentials-required') {
                    if (typeof config.onCredentialsRequired === 'function') {
                        Promise.resolve()
                            .then(function() { return config.onCredentialsRequired(); })
                            .then(function(nextConfig) {
                                if (!nextConfig || typeof nextConfig !== 'object') return;
                                if (activeMountedInstance && typeof activeMountedInstance.configure === 'function') {
                                    activeMountedInstance.configure(nextConfig);
                                }
                            })
                            .catch(function(err) {
                                console.error('Vphone: onCredentialsRequired failed:', err);
                            });
                    }
                    return;
                }

                if (payload.type === 'vphone-call') {
                    var callPayload = payload.payload || {};

                    if ((callPayload.phase === 'incoming' || callPayload.phase === 'notification-click') &&
                        typeof mountObj.isCollapsed === 'function' &&
                        mountObj.isCollapsed() &&
                        config.expandOnIncomingCall !== false) {
                        if (typeof mountObj.expand === 'function') {
                            mountObj.expand();
                        }
                    }

                    if (callPayload.phase === 'ended' &&
                        config.floating &&
                        config.collapseOnCallEnd !== false &&
                        typeof mountObj.collapse === 'function') {
                        mountObj.collapse();
                    }

                    if (typeof config.onCallEvent === 'function') {
                        try {
                            config.onCallEvent(callPayload);
                        } catch (e) {
                            console.error('Vphone: onCallEvent callback error:', e);
                        }
                    }
                }
            };

            window.addEventListener('message', messageHandler);
        }

        setupMessageListener();

        var instance = {
            version: VERSION,
            libraryVersion: LIBRARY_VERSION,

            makeCall: function(numberToDial, options) {
                var callOptions = normalizeMakeCallOptions(options);

                if (!numberToDial || numberToDial.toString().trim() === '') {
                    console.warn('Vphone.makeCall: No number to dial');
                    return Promise.resolve(false);
                }

                var wantVideo = callOptions.callType === 'video';
                // Must start getUserMedia in this turn (host click / submit gesture).
                var mediaReady = primeParentMediaAccess({ audio: true, video: wantVideo });

                return mediaReady.then(function() {
                    postToPhoneFrame(mountObj, {
                        action: 'makeCall',
                        data: {
                            numberToDial: numberToDial.toString().trim(),
                            callType: callOptions.callType,
                            extraHeaders: callOptions.extraHeaders,
                            autoExpand: callOptions.autoExpand
                        }
                    });

                    if (callOptions.autoExpand && config.floating && typeof mountObj.expand === 'function') {
                        setTimeout(function() { mountObj.expand(); }, 100);
                    }
                    return true;
                }).catch(function(err) {
                    console.error('Vphone.makeCall media failed:', err);
                    var error = mediaAccessErrorMessage(err);
                    if (typeof config.onStatusChange === 'function') {
                        try {
                            config.onStatusChange({
                                online: false,
                                status: 'register-failed',
                                error: error
                            });
                        } catch (e) {
                            console.error('Vphone: onStatusChange callback error:', e);
                        }
                    }
                    if (typeof config.onCallEvent === 'function') {
                        try {
                            config.onCallEvent({ phase: 'media-failed', error: error });
                        } catch (e2) {
                            console.error('Vphone: onCallEvent callback error:', e2);
                        }
                    }
                    return false;
                });
            },

            configure: function(partialConfig) {
                try {
                    var next = normalizePhoneConfig(partialConfig || {});
                    mergePhoneConfig(config.config, next);
                    postToPhoneFrame(mountObj, {
                        action: 'configure',
                        data: next
                    });
                    return true;
                } catch (e) {
                    console.error('Vphone.configure failed:', e);
                    return false;
                }
            },

            /** @deprecated iframe embed removed — always null (Shadow DOM mount). */
            get iframe() {
                return null;
            },

            get shadowRoot() {
                return mountObj.shadowRoot || null;
            },

            expand: function() {
                if (typeof mountObj.expand === 'function') {
                    mountObj.expand();
                }
            },

            collapse: function() {
                if (typeof mountObj.collapse === 'function') {
                    mountObj.collapse();
                }
            },

            toggle: function() {
                if (typeof mountObj.isCollapsed === 'function' && mountObj.isCollapsed()) {
                    if (typeof mountObj.expand === 'function') mountObj.expand();
                } else {
                    if (typeof mountObj.collapse === 'function') mountObj.collapse();
                }
            },

            destroy: function() {
                if (messageHandler) {
                    window.removeEventListener('message', messageHandler);
                    messageHandler = null;
                }
                try {
                    if (mountObj && typeof mountObj.dispose === 'function') mountObj.dispose();
                } catch (e) { /* ignore */ }
                if (mountObj.root && mountObj.root.parentNode) {
                    mountObj.root.parentNode.removeChild(mountObj.root);
                }
                if (activeMountedInstance === instance) {
                    activeMountedInstance = null;
                }
            },

            setStatus: function(online, text) {
                applyStatus(mountObj.statusRefs, {
                    registered: !!online,
                    text: text || (online ? 'Online' : 'Offline')
                });
            },

            isCollapsed: function() {
                if (typeof mountObj.isCollapsed === 'function') {
                    return mountObj.isCollapsed();
                }
                return false;
            }
        };

        activeMountedInstance = instance;
        return instance;
    }

    var VphoneAPI = {
        VERSION: VERSION,
        LIBRARY_VERSION: LIBRARY_VERSION,
        PHONE_MODES: PHONE_MODES,
        STATUS_COLORS: STATUS_COLORS,
        mount: mount,

        makeCall: function(numberToDial, options) {
            if (!activeMountedInstance || typeof activeMountedInstance.makeCall !== 'function') {
                console.warn('Vphone.makeCall: No active mounted instance. Call Vphone.mount(...) first.');
                return false;
            }
            return activeMountedInstance.makeCall(numberToDial, options);
        },

        configure: function(partialConfig) {
            if (!activeMountedInstance || typeof activeMountedInstance.configure !== 'function') {
                console.warn('Vphone.configure: No active mounted instance. Call Vphone.mount(...) first.');
                return false;
            }
            return activeMountedInstance.configure(partialConfig);
        },

        utils: {
            safeClone: safeClone,
            createStatusDot: createStatusDot,
            applyStatus: applyStatus,
            normalizeMountConfig: normalizeMountConfig
        },

        getInfo: function() {
            return {
                name: 'VPhone',
                version: VERSION,
                libraryVersion: LIBRARY_VERSION,
                description: 'WebRTC SIP phone library for web applications',
                repository: 'https://github.com/InnovateAsterisk/vphone',
                license: 'GNU Affero General Public License v3.0'
            };
        },

        init: function(globalConfig) {
            if (globalConfig && typeof globalConfig === 'object') {
                if (globalConfig.debug) {
                    console.log('Vphone initialized', VphoneAPI.getInfo());
                }
            }
            return VphoneAPI;
        }
    };

    VphoneAPI.VphoneEmbed = {
        mount: mount,
        makeCall: function(numberToDial, options) {
            return VphoneAPI.makeCall(numberToDial, options);
        }
    };

    return VphoneAPI;
}));

