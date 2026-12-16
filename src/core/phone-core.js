import { sipAuthorizationOptions } from "../sdk/sip-auth.js";
import { getSipUserAgentString } from "../version.js";

function buildWsUrl(config) {
  const host = config.Server || "";
  const port = config.Port || "443";
  const path = config.ServerPath || "/ws";
  if (!host || !port) return "";
  const useTls = config.Wss !== false && config.Wss !== 0 && config.Wss !== "0" && config.Wss !== "false";
  return `${useTls ? "wss" : "ws"}://${host}:${port}${path}`;
}

/** Domain falls back to Server host when empty (common PBX setups). */
export function resolveSipDomain(config = {}) {
  const explicit = String(config.Domain || "").trim();
  if (explicit) return explicit;
  return String(config.Server || "").trim();
}

/**
 * Caller id from SIP.js Invitation (NameAddrHeader).
 * Prefer assertedIdentity (P-Asserted-Identity) when present, else remoteIdentity (From).
 * - number: URI.user (e.g. "7003")
 * - displayName: NameAddrHeader.displayName
 * - from: URI string (sip:7003@host)
 */
export function sipCallerFromInvitation(invitation) {
  const identity = invitation?.assertedIdentity || invitation?.remoteIdentity || null;
  const uri = identity?.uri;
  const number = uri?.user != null ? String(uri.user).trim() : "";
  const displayName = identity?.displayName != null ? String(identity.displayName).trim() : "";
  const from = uri != null ? String(uri) : "";
  return { from, number, displayName };
}

/** True when SDP has an m=video line with non-zero port. */
export function sdpOfferHasVideo(sdp) {
  const text = String(sdp || "");
  for (const line of text.split(/\r?\n/)) {
    const m = /^m=video\s+(\d+)\s+/i.exec(line.trim());
    if (m && Number(m[1]) > 0) return true;
  }
  return false;
}

/**
 * SIP.js may expose invite body as a string or a Body-like `{ content, contentType }`.
 * Also check request / incomingInviteRequest.message.
 */
export function extractInviteSdp(invitation) {
  const candidates = [
    invitation?.body,
    invitation?.request?.body,
    invitation?.incomingInviteRequest?.message?.body
  ];
  for (const raw of candidates) {
    if (typeof raw === "string" && raw.trim()) return raw;
    if (raw && typeof raw === "object") {
      if (typeof raw.content === "string" && raw.content.trim()) return raw.content;
      if (typeof raw.body === "string" && raw.body.trim()) return raw.body;
    }
  }
  return "";
}

const SIPJS_FILENAME = "sip-0.21.2.min.js";

function resolveBundledSipJsUrl() {
  try {
    const base = typeof import.meta !== "undefined" && import.meta && import.meta.url;
    if (typeof base !== "string" || !/^(https?:|file:|blob:|chrome-extension:|app:)/i.test(base)) {
      return "";
    }
    return new URL(`../vendor/${SIPJS_FILENAME}`, base).href;
  } catch {
    return "";
  }
}

let sipJsLoadPromise = null;

function loadScript(src) {
  if (typeof document === "undefined") return Promise.reject(new Error("SIP.js not loaded"));
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-vphone-runtime="sipjs"][src="${src}"]`);
    if (existing) {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)), { once: true });
      if (globalThis.SIP) resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.defer = true;
    script.setAttribute("data-vphone-runtime", "sipjs");
    script.addEventListener("load", resolve, { once: true });
    script.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)), { once: true });
    document.head.appendChild(script);
  });
}

class EventEmitter {
  constructor() {
    this.listeners = new Map();
  }

  on(eventName, handler) {
    if (!this.listeners.has(eventName)) this.listeners.set(eventName, new Set());
    this.listeners.get(eventName).add(handler);
    return () => this.off(eventName, handler);
  }

  off(eventName, handler) {
    const set = this.listeners.get(eventName);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) this.listeners.delete(eventName);
  }

  emit(eventName, payload) {
    const set = this.listeners.get(eventName);
    if (!set) return;
    for (const handler of set) handler(payload);
  }
}

class MediaManager extends EventEmitter {
  constructor({ mediaDevices = navigator.mediaDevices } = {}) {
    super();
    this.mediaDevices = mediaDevices;
    this.localStream = null;
    this.currentConstraints = { audio: true, video: false };
    this.preferredDeviceIds = {
      audioinput: "",
      videoinput: "",
      audiooutput: ""
    };
    /** In-call-only device overrides — never written to Settings / next-call prefs. */
    this.callDeviceIds = {
      audioinput: "",
      videoinput: "",
      audiooutput: ""
    };
    this.audioProcessing = {
      noiseSuppression: true,
      echoCancellation: true,
      autoGainControl: true
    };
  }

  /** Active call device if set, else saved Settings preference. */
  effectiveDeviceId(kind) {
    const key = String(kind || "");
    return this.callDeviceIds?.[key] || this.preferredDeviceIds?.[key] || "";
  }

  clearCallDeviceOverrides() {
    this.callDeviceIds = {
      audioinput: "",
      videoinput: "",
      audiooutput: ""
    };
  }

  setAudioProcessing( partial = {}) {
    this.audioProcessing = {
      ...this.audioProcessing,
      ...partial
    };
    return this.audioProcessing;
  }

  getAudioConstraints() {
    const audio = {
      noiseSuppression: this.audioProcessing.noiseSuppression !== false,
      echoCancellation: this.audioProcessing.echoCancellation !== false,
      autoGainControl: this.audioProcessing.autoGainControl !== false
    };
    const micId = this.effectiveDeviceId("audioinput");
    // exact: honor Settings selection (ideal often loses to OBS/virtual defaults).
    if (micId) audio.deviceId = { exact: micId };
    return audio;
  }

  getVideoConstraints(video = true) {
    if (!video) return false;
    const camId = this.effectiveDeviceId("videoinput");
    if (video && typeof video === "object") {
      if (camId && video.deviceId == null) {
        return { ...video, deviceId: { exact: camId } };
      }
      return video;
    }
    // Prefer saved camera with exact id — ideal is ignored when a virtual cam is default.
    // facingMode bare strings act as exact on some mobile browsers (OverconstrainedError).
    if (camId) return { deviceId: { exact: camId } };
    return true;
  }

  #normalizeConstraints(constraints) {
    if (constraints && typeof constraints === "object") {
      return {
        audio: constraints.audio === undefined
          ? this.getAudioConstraints()
          : constraints.audio === true
            ? this.getAudioConstraints()
            : constraints.audio,
        video: this.getVideoConstraints(constraints.video ?? false)
      };
    }
    return { audio: this.getAudioConstraints(), video: false };
  }

  /**
   * True when live tracks cover the requested audio/video kinds.
   * Supersets are OK (A+V satisfies audio-only). Hold/re-INVITE often asks for
   * audio-only; rejecting extra video used to open a new GUM and stop() the camera.
   * Intentional camera drop belongs in ensureMediaAccess (stopLocalVideoTracks).
   */
  streamHasMediaKinds(stream, constraints) {
    const wantAudio = !!constraints?.audio;
    const wantVideo = !!constraints?.video;
    const live = stream?.getTracks?.().filter((track) => track.readyState === "live") || [];
    const hasAudio = live.some((track) => track.kind === "audio");
    const hasVideo = live.some((track) => track.kind === "video");
    return (!wantAudio || hasAudio) && (!wantVideo || hasVideo);
  }

  /**
   * True when live tracks cover kinds and match preferred deviceIds when set.
   * Used before opening a new GUM for the UI/call — not for SIP.js PC factory reuse
   * (factory must reuse by kind or mute/flip desync from a second stream).
   */
  streamMatchesConstraints(stream, constraints) {
    if (!this.streamHasMediaKinds(stream, constraints)) return false;
    const live = stream?.getTracks?.().filter((track) => track.readyState === "live") || [];
    const wantAudio = !!constraints?.audio;
    const wantVideo = !!constraints?.video;
    const preferredMic = this.effectiveDeviceId("audioinput");
    if (wantAudio && preferredMic) {
      const mic = live.find((track) => track.kind === "audio");
      const id = mic?.getSettings?.()?.deviceId || "";
      if (id && id !== preferredMic) return false;
    }
    const preferredCam = this.effectiveDeviceId("videoinput");
    if (wantVideo && preferredCam) {
      const cam = live.find((track) => track.kind === "video");
      const id = cam?.getSettings?.()?.deviceId || "";
      if (id && id !== preferredCam) return false;
    }
    return true;
  }

  /**
   * After GUM, remember devices the browser actually opened.
   * @param {MediaStream} stream
   * @param {{ persist?: boolean }} [options] persist:false → call-only override (Settings unchanged)
   */
  syncPreferredFromStream(stream, options = {}) {
    if (!stream?.getTracks) return;
    const persist = options.persist !== false;
    for (const track of stream.getTracks()) {
      if (track.readyState !== "live") continue;
      const id = track.getSettings?.()?.deviceId || "";
      if (!id) continue;
      if (track.kind === "audio") {
        if (persist) this.preferredDeviceIds.audioinput = id;
        else this.callDeviceIds.audioinput = id;
      }
      if (track.kind === "video") {
        if (persist) this.preferredDeviceIds.videoinput = id;
        else this.callDeviceIds.videoinput = id;
      }
    }
  }

  /** Stop and remove local video tracks; keep mic if present. */
  stopLocalVideoTracks() {
    if (!this.localStream?.getVideoTracks) return;
    for (const track of this.localStream.getVideoTracks()) {
      try {
        this.localStream.removeTrack(track);
      } catch { /* ignore */ }
      try { track.stop(); } catch { /* ignore */ }
    }
    this.emit("local-stream", this.localStream);
  }

  #liveTracks() {
    return this.localStream?.getTracks?.().filter((track) => track.readyState === "live") || [];
  }

  #wireTrackEnded(stream) {
    if (!stream?.getTracks) return;
    for (const track of stream.getTracks()) {
      track.onended = () => {
        // User revoked permission or device lost — drop cache so next call re-prompts.
        const live = this.#liveTracks();
        if (!live.length && this.localStream === stream) {
          this.localStream = null;
          this.emit("local-stream-stopped", stream);
        }
      };
    }
  }

  #mediaAccessError(message, name = "NotAllowedError") {
    const err = new Error(message || "Microphone permission required");
    err.name = name;
    return err;
  }

  async #getUserMediaWithTimeout(constraints, timeoutMs = 20000) {
    if (!this.mediaDevices || typeof this.mediaDevices.getUserMedia !== "function") {
      throw this.#mediaAccessError("Media devices unavailable");
    }
    let timer = null;
    try {
      return await Promise.race([
        this.mediaDevices.getUserMedia(constraints),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(this.#mediaAccessError("Microphone permission timeout"));
          }, timeoutMs);
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  #assertStreamMatches(stream, { wantAudio, wantVideo }) {
    const live = stream?.getTracks?.().filter((track) => track.readyState === "live") || [];
    const hasLiveAudio = live.some((track) => track.kind === "audio");
    const hasLiveVideo = live.some((track) => track.kind === "video");
    if (wantAudio && !hasLiveAudio) {
      throw this.#mediaAccessError("Microphone permission required");
    }
    if (wantVideo && !hasLiveVideo) {
      throw this.#mediaAccessError("Camera permission required");
    }
    return stream;
  }

  /**
   * Ensure mic/camera access before call/answer.
   * Reuses live tracks when already granted; otherwise getUserMedia (browser prompt).
   * Do not await Permissions API first — that can drop the user-gesture and block the prompt.
   */
  async ensureMediaAccess(constraints) {
    const normalized = this.#normalizeConstraints(constraints);
    const wantAudio = !!normalized.audio;
    const wantVideo = !!normalized.video;
    const live = this.#liveTracks();
    if (this.localStream && !live.length) {
      this.localStream = null;
    }
    const hasLiveVideo = live.some((track) => track.kind === "video");
    // Drop camera when caller only wants audio (e.g. post-call mic warm).
    if (this.localStream && !wantVideo && hasLiveVideo) {
      this.stopLocalVideoTracks();
    }
    // Reuse only when kinds AND preferred deviceIds still match (avoid sticky virtual cam).
    if (this.localStream && this.streamMatchesConstraints(this.localStream, normalized)) {
      this.emit("local-stream", this.localStream);
      return this.localStream;
    }
    const liveAfter = this.#liveTracks();
    const hasAudioAfter = liveAfter.some((track) => track.kind === "audio");
    const hasVideoAfter = liveAfter.some((track) => track.kind === "video");
    // Audio already live, need camera — add video tracks without stopping mic.
    // Avoids release/reacquire races on mobile and keeps the click gesture for GUM.
    if (this.localStream && wantVideo && !hasVideoAfter && (!wantAudio || hasAudioAfter)) {
      try {
        const videoStream = await this.#getUserMediaWithTimeout({
          audio: false,
          video: normalized.video === false ? true : normalized.video
        });
        for (const track of videoStream.getVideoTracks()) {
          this.localStream.addTrack(track);
        }
        for (const track of videoStream.getAudioTracks()) {
          try { track.stop(); } catch { /* ignore */ }
        }
        this.#wireTrackEnded(this.localStream);
        this.#assertStreamMatches(this.localStream, { wantAudio, wantVideo });
        this.currentConstraints = normalized;
        this.emit("local-stream", this.localStream);
        return this.localStream;
      } catch {
        // Fall through to full reacquire below.
        this.stopLocalStream();
      }
    }
    if (this.localStream) this.stopLocalStream();
    return this.getLocalStream(normalized);
  }

  async getLocalStream(constraints) {
    const normalized = this.#normalizeConstraints(constraints);
    this.currentConstraints = normalized;
    const wantAudio = !!normalized.audio;
    const wantVideo = !!normalized.video;
    const liveTracks = this.#liveTracks();
    const hasLiveAudio = liveTracks.some((track) => track.kind === "audio");
    const hasLiveVideo = liveTracks.some((track) => track.kind === "video");
    if (this.localStream && this.streamMatchesConstraints(this.localStream, normalized)) {
      this.emit("local-stream", this.localStream);
      return this.localStream;
    }

    let stream;
    try {
      stream = await this.#getUserMediaWithTimeout(normalized);
    } catch (err) {
      // Preferred exact deviceId can Overconstrain — soften to ideal, then bare true/false.
      const softAudio = wantAudio
        ? (this.preferredDeviceIds.audioinput
          ? {
              noiseSuppression: this.audioProcessing.noiseSuppression !== false,
              echoCancellation: this.audioProcessing.echoCancellation !== false,
              autoGainControl: this.audioProcessing.autoGainControl !== false,
              deviceId: { ideal: this.preferredDeviceIds.audioinput }
            }
          : true)
        : false;
      const softVideo = wantVideo
        ? (this.preferredDeviceIds.videoinput
          ? { deviceId: { ideal: this.preferredDeviceIds.videoinput } }
          : true)
        : false;
      try {
        stream = await this.#getUserMediaWithTimeout({ audio: softAudio, video: softVideo });
      } catch (idealErr) {
        try {
          stream = await this.#getUserMediaWithTimeout({ audio: !!wantAudio, video: !!wantVideo });
        } catch (retryErr) {
          const name = String(retryErr?.name || idealErr?.name || err?.name || "NotAllowedError");
          const message = String(retryErr?.message || idealErr?.message || err?.message || "Microphone permission required");
          throw this.#mediaAccessError(message, name);
        }
      }
    }

    this.#assertStreamMatches(stream, { wantAudio, wantVideo });
    this.localStream = stream;
    this.syncPreferredFromStream(stream);
    this.#wireTrackEnded(this.localStream);
    this.emit("local-stream", this.localStream);
    return this.localStream;
  }

  async listDevices() {
    if (!this.mediaDevices || typeof this.mediaDevices.enumerateDevices !== "function") {
      return [];
    }
    return this.mediaDevices.enumerateDevices();
  }

  stopLocalStream() {
    if (!this.localStream) return;
    for (const track of this.localStream.getTracks()) track.stop();
    this.emit("local-stream-stopped", this.localStream);
    this.localStream = null;
  }

  async switchDevice(kind, deviceId, options = {}) {
    if (!kind || !deviceId) throw new Error("kind and deviceId are required");
    const persist = options.persist !== false;
    const normalizedKind = String(kind).toLowerCase();
    const mediaKind = normalizedKind === "audio" ? "audioinput" : normalizedKind === "video" ? "videoinput" : normalizedKind;
    if (mediaKind !== "audioinput" && mediaKind !== "videoinput" && mediaKind !== "audiooutput") {
      throw new Error(`Unsupported device kind: ${kind}`);
    }
    const remember = (id) => {
      if (persist) {
        this.preferredDeviceIds[mediaKind] = id;
        this.callDeviceIds[mediaKind] = "";
      } else {
        this.callDeviceIds[mediaKind] = id;
      }
    };
    if (mediaKind === "audiooutput") {
      remember(deviceId);
      this.emit("device-switch-requested", { kind: mediaKind, deviceId, persist });
      return { kind: mediaKind, deviceId, stream: this.localStream, persist };
    }

    // Video switch must open even without localStream (hard-release may have
    // nulled it after the last track ended). Never remember-only skip GUM.
    if (mediaKind === "videoinput") {
      const prevPreferred = this.preferredDeviceIds.videoinput || "";
      const prevCall = this.callDeviceIds.videoinput || "";
      const wantId = String(deviceId || "");
      const existingVideo = this.localStream ? this.localStream.getVideoTracks().slice() : [];
      if (options.stopFirst === true && this.localStream) {
        for (const track of existingVideo) {
          try { this.localStream.removeTrack(track); } catch { /* ignore */ }
          try { track.stop(); } catch { /* ignore */ }
        }
      }
      const gum = this.mediaDevices?.getUserMedia?.bind(this.mediaDevices)
        || (typeof navigator !== "undefined" ? navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices) : null);
      if (typeof gum !== "function") {
        this.preferredDeviceIds.videoinput = prevPreferred;
        this.callDeviceIds.videoinput = prevCall;
        throw new Error("getUserMedia unavailable");
      }
      let nextStream = null;
      try {
        // Stop-first + exact only. Never soft-match with ideal — browsers keep the
        // integrated cam open and the permission chip still shows the old device.
        nextStream = await gum({
          audio: false,
          video: { deviceId: { exact: wantId } }
        });
      } catch (err) {
        this.preferredDeviceIds.videoinput = prevPreferred;
        this.callDeviceIds.videoinput = prevCall;
        throw err;
      }
      const [nextVideo] = nextStream.getVideoTracks();
      for (const track of nextStream.getAudioTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      if (!nextVideo) {
        for (const track of nextStream.getTracks()) track.stop();
        this.preferredDeviceIds.videoinput = prevPreferred;
        this.callDeviceIds.videoinput = prevCall;
        throw new Error("Camera switch failed");
      }
      // Guard against drivers that ignore exact and reopen the default cam.
      const openedId = String(nextVideo.getSettings?.()?.deviceId || "");
      if (wantId && openedId && openedId !== wantId) {
        try { nextVideo.stop(); } catch { /* ignore */ }
        for (const track of nextStream.getTracks()) {
          try { track.stop(); } catch { /* ignore */ }
        }
        this.preferredDeviceIds.videoinput = prevPreferred;
        this.callDeviceIds.videoinput = prevCall;
        throw new Error("Camera switch opened wrong device");
      }
      if (!this.localStream) {
        this.localStream = new MediaStream([nextVideo]);
        this.#wireTrackEnded(this.localStream);
      } else {
        this.localStream.addTrack(nextVideo);
      }
      remember(wantId);
      if (options.emitStream !== false) {
        this.emit("local-stream", this.localStream);
      }
      this.emit("device-switch-requested", { kind, deviceId: wantId, persist });
      return {
        kind: mediaKind,
        deviceId: wantId,
        stream: this.localStream,
        persist,
        videoSwitch: {
          nextVideo,
          previousTracks: options.stopFirst === true ? [] : existingVideo,
          prevPreferred,
          prevCall,
          persist
        }
      };
    }

    if (!this.localStream) {
      remember(deviceId);
      this.emit("device-switch-requested", { kind: mediaKind, deviceId, persist });
      return { kind: mediaKind, deviceId, stream: this.localStream, persist };
    }

    const existingAudio = this.localStream.getAudioTracks();

    if (mediaKind === "audioinput") {
      const nextStream = await this.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: deviceId } },
        video: false
      });
      const [nextAudio] = nextStream.getAudioTracks();
      for (const track of nextStream.getVideoTracks()) track.stop();
      if (nextAudio) this.#replaceTrack(existingAudio, nextAudio);
      remember(deviceId);
      this.emit("device-switch-requested", { kind, deviceId, persist });
      this.emit("local-stream", this.localStream);
      return { kind: mediaKind, deviceId, stream: this.localStream, persist };
    }

    remember(deviceId);

    this.emit("device-switch-requested", { kind: mediaKind, deviceId, persist });
    return { kind: mediaKind, deviceId, stream: this.localStream, persist };
  }

  #replaceTrack(existingTracks, nextTrack) {
    for (const track of existingTracks) {
      this.localStream.removeTrack(track);
      track.stop();
    }
    this.localStream.addTrack(nextTrack);
  }
}

export class PhoneCore extends EventEmitter {
  constructor(config = {}, deps = {}) {
    super();
    this.config = config;
    this.media = deps.mediaManager || new MediaManager(deps);
    this.SIP = deps.SIP || globalThis.SIP;
    this.userAgent = null;
    this.registerer = null;
    this.session = null;
    this.lastOutgoingTarget = null;
    this.isMuted = false;
    /** Cached local audio track for mute gating (track.enabled). */
    this._mutedAudioTrack = null;
    /** User preference for sending local camera (independent of mute). */
    this.localVideoEnabled = true;
    this.isOnHold = false;
    this.isRegistered = false;
    this._holdInProgress = false;
    this._lastRegisterError = "";
    /** True only after an intentional unregister(); cleared on register(). */
    this._intentionallyUnregistered = false;
    this._registererWired = false;
    /** Fingerprint of SIP identity bound into the current UserAgent (ws/user/domain/auth). */
    this._uaBoundFingerprint = "";
    /** True after the first successful transport connect for this UA. */
    this._transportEverConnected = false;
    this._reregisterAfterTransportInFlight = false;
    this._registerInFlight = null;
    this._registerInFlightFingerprint = "";
    this._boundRemoteEl = null;
    this._boundRemoteVideoEl = null;
    this._boundLocalEl = null;
    this._bindMedia();
  }

  _uaFingerprint(config = this.config) {
    const cfg = config || {};
    return [
      buildWsUrl(cfg),
      String(cfg.Username || "").trim(),
      resolveSipDomain(cfg),
      String(cfg.Password || ""),
      String(cfg.PasswordType || "").trim().toLowerCase()
    ].join("|");
  }

  _transportKeepAliveIntervalSec() {
    const raw = Number(this.config.TransportKeepAliveInterval);
    // SIP.js default is 0 (disabled) — half-open WSS after server restart stays
    // "Connected" forever. 15s CRLF keepalives detect dead sockets quickly.
    if (!Number.isFinite(raw)) return 15;
    if (raw < 0) return 0;
    return raw;
  }

  _transportReconnectionAttempts() {
    const raw = Number(this.config.TransportReconnectionAttempts);
    if (!Number.isFinite(raw) || raw < 0) return 10;
    return Math.floor(raw);
  }

  _transportReconnectionDelaySec() {
    const raw = Number(this.config.TransportReconnectionTimeout);
    if (!Number.isFinite(raw) || raw < 0) return 4;
    return raw;
  }

  _buildTransportOptions(wsUrl, traceSip) {
    return {
      server: wsUrl,
      traceSip: !!traceSip,
      keepAliveInterval: this._transportKeepAliveIntervalSec(),
      connectionTimeout: 5
    };
  }

  _disposeUserAgent() {
    if (this.userAgent) {
      try { this.userAgent.stop?.(); } catch {}
    }
    this.userAgent = null;
    this.registerer = null;
    this._registererWired = false;
    this._uaBoundFingerprint = "";
    this._transportEverConnected = false;
    this._reregisterAfterTransportInFlight = false;
    this.isRegistered = false;
  }

  /**
   * Half-open WSS after server restart still reports Connected; reconnect() is a
   * no-op in that state. Disconnect first so the next connect opens a new socket.
   */
  async _recycleTransport() {
    if (!this.userAgent) return;
    const transport = this.userAgent.transport;
    const Connecting = this.SIP?.TransportState?.Connecting;
    const isConnecting = !!(transport && (
      (Connecting != null && transport.state === Connecting)
      || transport.state === "Connecting"
      || transport.ws?.readyState === 0
    ));
    // Never disconnect a socket mid-handshake — causes "WebSocket is closed before the connection is established."
    if (isConnecting && !this._transportEverConnected) {
      return;
    }
    try {
      await transport?.disconnect?.();
    } catch {
      // ignore
    }
    try {
      await this.userAgent.reconnect();
    } catch {
      this._disposeUserAgent();
    }
  }

  _wireTransportRecovery(username) {
    if (!this.userAgent) return;
    const prev = this.userAgent.delegate && typeof this.userAgent.delegate === "object"
      ? this.userAgent.delegate
      : {};
    this.userAgent.delegate = {
      ...prev,
      onDisconnect: (error) => {
        try { prev.onDisconnect?.(error); } catch { /* ignore */ }
        this.isRegistered = false;
        if (this._intentionallyUnregistered) return;
        const message = error
          ? this._formatRegisterError(error)
          : "Transport disconnected";
        this._lastRegisterError = message;
        this.emit("registration-changed", this._registrationStatusPayload({
          online: false,
          user: username || this.config.Username || "",
          error: message
        }));
      },
      onConnect: () => {
        try { prev.onConnect?.(); } catch { /* ignore */ }
        if (this._intentionallyUnregistered) return;
        if (!this._transportEverConnected) {
          this._transportEverConnected = true;
          return;
        }
        // New socket after drop/server restart — REGISTER again so INVITEs arrive.
        void this._reregisterAfterTransportRecover(username);
      }
    };
  }

  async _reregisterAfterTransportRecover(username) {
    if (this._intentionallyUnregistered || !this.registerer) return;
    if (this._reregisterAfterTransportInFlight) return;
    this._reregisterAfterTransportInFlight = true;
    try {
      await this._registerWithRetry();
      const registered = this.registerer?.state === this.SIP.RegistererState.Registered;
      this.isRegistered = !!registered;
      this._lastRegisterError = registered ? "" : (this._lastRegisterError || "Register failed");
      this.emit("registration-changed", this._registrationStatusPayload({
        online: registered,
        user: username || this.config.Username || "",
        error: registered ? undefined : this._lastRegisterError
      }));
    } catch (err) {
      this.isRegistered = false;
      const error = this._formatRegisterError(err);
      this._lastRegisterError = error;
      this.emit("registration-changed", this._registrationStatusPayload({
        online: false,
        user: username || this.config.Username || "",
        error
      }));
    } finally {
      this._reregisterAfterTransportInFlight = false;
    }
  }

  configure(config = {}) {
    const before = this.config || {};
    const sipKeys = [
      "Server",
      "Port",
      "ServerPath",
      "Username",
      "Password",
      "Domain",
      "PasswordType"
    ];
    const changedSipConfig = sipKeys.some((key) => config[key] !== undefined && config[key] !== before[key]);
    this.config = { ...before, ...(config || {}) };
    // Ringtone cannot be disabled via config.
    this.config.EnableRingtone = true;
    // Rebuild UA when SIP provisioning changes and we are not registered.
    // Must clear _registererWired or the next Registerer never gets state listeners.
    if (changedSipConfig && this.userAgent && !this.isRegistered) {
      this._disposeUserAgent();
    }
    return this.config;
  }

  /**
   * Match legacy Phone/phone.js: only set iceServers when IceStunServerJson is
   * non-empty. Blank/missing omits iceServers (browser defaults). "[]" disables.
   */
  _parseIceServers() {
    const raw = String(this.config.IceStunServerJson || "").trim();
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  _iceGatheringTimeoutMs() {
    const raw = Number(this.config.IceStunCheckTimeout);
    // 0 / unset = wait until ICE gathering completes (SIP.js: timeout only when > 0).
    // Legacy 500ms truncated gathering and caused STUN 401 Unauthorized on hold
    // renegotiation vs rtpengine ICE=force (bad ice-ufrag/pwd).
    if (!Number.isFinite(raw) || raw < 0) return 0;
    return raw;
  }

  /**
   * Initial INVITE/answer: waiting forever (timeout 0) feels hung on mobile
   * while host/mDNS candidates dribble in. Cap when unset; explicit config wins.
   */
  _inviteIceGatheringTimeoutMs() {
    const configured = this._iceGatheringTimeoutMs();
    if (configured > 0) return configured;
    return 2500;
  }

  /**
   * For hold re-INVITE, timeout 0 is unsafe: after updateDirection, Chromium often
   * briefly re-enters "gathering" and never finishes with iceServers:[], so
   * the re-INVITE never leaves the client.
   */
  _holdIceGatheringTimeoutMs() {
    const configured = this._iceGatheringTimeoutMs();
    if (configured > 0) return configured;
    return 3000;
  }

  _buildPeerConnectionConfiguration() {
    const config = {
      bundlePolicy: this.config.BundlePolicy || "balanced"
    };
    const iceServers = this._parseIceServers();
    if (iceServers) config.iceServers = iceServers;
    return config;
  }

  _buildSessionDescriptionHandlerFactoryOptions() {
    const media = this.media;
    return {
      peerConnectionConfiguration: this._buildPeerConnectionConfiguration(),
      iceGatheringTimeout: this._iceGatheringTimeoutMs(),
      // SIP.js default factory always calls getUserMedia. Reuse MediaManager's
      // stream so the camera is not opened twice (many devices are exclusive →
      // video INVITE fails with NotReadableError / AbortError).
      // CRITICAL: match by media kinds only. Preferred-device mismatch used to open a
      // second GUM for the PeerConnection while mute/flip still toggled localStream
      // — remote still heard audio / camera flip appeared broken (common on web).
      mediaStreamFactory: (constraints, sdh) => {
        const need = constraints || { audio: true };
        const existing = media?.localStream;
        // Prefer MediaManager stream (superset OK — critical on hold renegotiation).
        if (existing && media.streamHasMediaKinds(existing, need)) {
          return Promise.resolve(existing);
        }
        // SIP.js _localMediaStream is a separate MediaStream that shares Track
        // objects with MediaManager. Never return/adopt that object: setLocalMediaStream
        // would stop()+re-add the same tracks (outbound video dies, signaling OK).
        const sdhStream = sdh?.localMediaStream;
        if (sdhStream && media.streamHasMediaKinds(sdhStream, need)) {
          const live = (sdhStream.getTracks?.() || []).filter((t) => t.readyState === "live");
          if (!existing) {
            media.localStream = new MediaStream(live);
            media.syncPreferredFromStream(media.localStream);
            media.emit("local-stream", media.localStream);
          } else {
            for (const track of live) {
              const has = existing.getTracks().some(
                (t) => t.id === track.id || (t.kind === track.kind && t.readyState === "live")
              );
              if (!has) {
                try { existing.addTrack(track); } catch { /* ignore */ }
              }
            }
            media.syncPreferredFromStream(existing);
          }
          return Promise.resolve(media.localStream);
        }
        if (!media?.mediaDevices || typeof media.mediaDevices.getUserMedia !== "function") {
          return Promise.reject(new Error("Media devices unavailable"));
        }
        return media.mediaDevices.getUserMedia(need).then((stream) => {
          // Merge missing kinds into the existing call stream — never stop() live
          // camera/mic tracks that may already be attached to the PeerConnection.
          if (existing) {
            for (const track of stream.getTracks()) {
              const hasLiveKind = existing.getTracks().some(
                (t) => t.kind === track.kind && t.readyState === "live"
              );
              if (!hasLiveKind) {
                try { existing.addTrack(track); } catch { /* ignore */ }
              } else {
                try { track.stop(); } catch { /* ignore */ }
              }
            }
            media.localStream = existing;
            media.syncPreferredFromStream(existing);
            media.emit("local-stream", existing);
            return existing;
          }
          media.localStream = stream;
          media.syncPreferredFromStream(stream);
          media.emit("local-stream", stream);
          return stream;
        });
      }
    };
  }

  /** Drop link-local / APIPA ICE candidates that commonly spam STUN timeouts on Windows. */
  _filterNoisyIceCandidates(description) {
    if (!description || typeof description.sdp !== "string") {
      return Promise.resolve(description);
    }
    const lines = description.sdp.split(/\r?\n/);
    const next = lines.filter((line) => {
      if (!line.startsWith("a=candidate:")) return true;
      // candidate:... <foundation> <component> UDP <priority> <ip> <port> ...
      const parts = line.split(/\s+/);
      const ip = parts[4] || "";
      if (/^169\.254\./.test(ip)) return false;
      if (/^fe80:/i.test(ip)) return false;
      return true;
    });
    return Promise.resolve({
      type: description.type,
      sdp: next.join("\r\n")
    });
  }

  /**
   * Keep ice-ufrag/ice-pwd from the current local description on hold re-INVITE.
   * Accidental credential churn → STUN BINDING 401 Unauthorized to rtpengine.
   */
  _preserveIceCredentials(description) {
    const prev = this.session?.sessionDescriptionHandler?.peerConnection?.localDescription?.sdp || "";
    if (!prev || !description || typeof description.sdp !== "string") {
      return Promise.resolve(description);
    }
    const ufrag = (prev.match(/^a=ice-ufrag:(.+)$/m) || [])[1];
    const pwd = (prev.match(/^a=ice-pwd:(.+)$/m) || [])[1];
    if (!ufrag || !pwd) return Promise.resolve(description);
    let sdp = description.sdp;
    // Replace every session/media ice-ufrag/pwd — a single /m replace leaves
    // mismatched media-level lines and setLocalDescription can reject the offer.
    if (/^a=ice-ufrag:/m.test(sdp)) {
      sdp = sdp.replace(/^a=ice-ufrag:.*$/gm, `a=ice-ufrag:${ufrag}`);
    }
    if (/^a=ice-pwd:/m.test(sdp)) {
      sdp = sdp.replace(/^a=ice-pwd:.*$/gm, `a=ice-pwd:${pwd}`);
    }
    return Promise.resolve({ type: description.type, sdp });
  }

  _holdSdpModifiers(onHold) {
    // Keep modifiers minimal on re-INVITE. Heavy SDP rewriting before ICE
    // gathering has finished has caused the first Hold click to stall/fail
    // while leaving transceiver.direction already flipped.
    const modifiers = [
      (description) => this._filterNoisyIceCandidates(description)
    ];
    if (onHold && typeof this.SIP?.Web?.holdModifier === "function") {
      modifiers.push(this.SIP.Web.holdModifier);
    }
    return modifiers;
  }

  /**
   * SIP.js updateDirection mutates transceiver.direction before the re-INVITE
   * is sent. If getOffer fails/stalls, direction stays on hold while isOnHold
   * stays false — the next click then finally sends hold SDP.
   */
  _restoreTransceiverHoldDirection(onHold) {
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    if (!pc || pc.signalingState !== "stable") return;
    const map = (direction) => {
      switch (direction) {
        case "inactive":
          return onHold ? "inactive" : "recvonly";
        case "recvonly":
          return onHold ? "inactive" : "recvonly";
        case "sendonly":
          return onHold ? "sendonly" : "sendrecv";
        case "sendrecv":
          return onHold ? "sendonly" : "sendrecv";
        default:
          return direction;
      }
    };
    for (const transceiver of pc.getTransceivers()) {
      if (!transceiver.direction || transceiver.direction === "stopped") continue;
      const next = map(transceiver.direction);
      if (next && next !== transceiver.direction) transceiver.direction = next;
    }
  }

  /**
   * SIP.js calls requestDelegate.onAccept even when setAnswer() fails on the
   * 2xx (e.g. missing a=rtcp-mux). Treat that as failure so UI does not flip.
   */
  _holdRenegotiationSucceeded(onHold) {
    const Established = this.SIP?.SessionState?.Established;
    if (!this.session || (Established && this.session.state !== Established)) {
      return false;
    }
    const pc = this.session.sessionDescriptionHandler?.peerConnection;
    if (!pc || pc.connectionState === "closed" || pc.signalingState !== "stable") {
      return false;
    }
    const audio = pc.getTransceivers().find((t) => {
      const kind = t.receiver?.track?.kind || t.sender?.track?.kind;
      return kind === "audio";
    });
    if (!audio) return true;
    const dir = String(audio.currentDirection || audio.direction || "");
    if (onHold) {
      return dir === "sendonly" || dir === "inactive";
    }
    return dir === "sendrecv" || dir === "recvonly";
  }

  _bindMedia() {
    this.media.on("local-stream", (stream) => this.emit("local-stream", stream));
  }

  bindAudioElements({ remoteEl, remoteVideoEl, localEl } = {}) {
    this._boundRemoteEl = remoteEl || null;
    this._boundRemoteVideoEl = remoteVideoEl || null;
    this._boundLocalEl = localEl || null;
  }

  /**
   * Read host-configured INVITE headers (config.IncomingHeaders: string[]).
   * Returns { [headerName]: rawValue } for names that are present.
   */
  _extractIncomingHeaders(invitation) {
    const names = Array.isArray(this.config?.IncomingHeaders) ? this.config.IncomingHeaders : [];
    if (!names.length) return {};
    const request = invitation?.request;
    if (!request || typeof request.getHeader !== "function") return {};
    const headers = {};
    for (const rawName of names) {
      const name = String(rawName || "").trim();
      if (!name) continue;
      try {
        const value = request.getHeader(name);
        if (value == null || value === "") continue;
        headers[name] = String(value);
      } catch {
        // ignore missing / unreadable headers
      }
    }
    return headers;
  }

  _registrationStatusPayload({ online, user, error } = {}) {
    if (online) {
      return { online: true, status: "online", user: user || "", error: undefined };
    }
    if (this._intentionallyUnregistered) {
      return {
        online: false,
        status: "offline",
        reason: "unregistered",
        user: user || "",
        error: undefined
      };
    }
    const err = error || this._lastRegisterError || "";
    // Unregistered without an error is "still registering", not a failure —
    // Registerer starts Unregistered before the 401 challenge completes.
    if (!err) {
      return {
        online: false,
        status: "registering",
        reason: "pending",
        user: user || "",
        error: undefined
      };
    }
    return {
      online: false,
      status: "register-failed",
      reason: "failure",
      user: user || "",
      error: err
    };
  }

  async register() {
    await this._ensureSip();
    this._intentionallyUnregistered = false;
    // Clear stale failure text so Unregistered→registering does not flash the last 401.
    this._lastRegisterError = "";
    if (this.userAgent && this.isRegistered) {
      const connected = typeof this.userAgent.isConnected === "function"
        ? !!this.userAgent.isConnected()
        : true;
      if (connected) {
        return this._registrationStatusPayload({ online: true, user: this.config.Username });
      }
      // Registered flag stale after transport drop — fall through to reconnect + REGISTER.
      this.isRegistered = false;
    }

    const fingerprint = this._uaFingerprint();
    if (this._registerInFlight && this._registerInFlightFingerprint === fingerprint) {
      return this._registerInFlight;
    }

    const run = (async () => {
      const wsUrl = buildWsUrl(this.config);
      const username = this.config.Username;
      const password = this.config.Password;
      const domain = resolveSipDomain(this.config);
      if (domain && !String(this.config.Domain || "").trim()) {
        this.config.Domain = domain;
      }
      if (!wsUrl || !username || !password || !domain) {
        const error = "Missing SIP configuration";
        this.isRegistered = false;
        this._lastRegisterError = error;
        this.emit("registration-changed", this._registrationStatusPayload({
          online: false,
          user: username || "",
          error
        }));
        throw new Error(error);
      }

      // Auth/server changed since UA was built — must recreate (credentials are baked into UA).
      if (this.userAgent && this._uaBoundFingerprint && this._uaBoundFingerprint !== fingerprint) {
        this._disposeUserAgent();
      }

      // After a failed register the WS may be down, UA stopped, or half-open after
      // server restart (still reports Connected). Recycle so REGISTER uses a new socket.
      if (this.userAgent) {
        const Stopped = this.SIP.UserAgentState?.Stopped;
        const stopped = Stopped != null && this.userAgent.state === Stopped;
        if (stopped) {
          this._disposeUserAgent();
        } else {
          await this._recycleTransport();
        }
      }

      const uri = this.SIP.UserAgent.makeURI(`sip:${username}@${domain}`);
      const traceSip = this.config.TraceSip === true || this.config.TraceSip === "1" || this.config.TraceSip === 1;
      if (!this.userAgent) {
        const auth = sipAuthorizationOptions(
          password,
          this.config.PasswordType || ""
        );
        const displayName = String(this.config.profileName || "").trim();
        const uaOptions = {
          uri,
          authorizationUsername: username,
          ...auth,
          // Replace SIP.js default "SIP.js/0.21.2" with VPhone/<yy.mm.dd> build stamp.
          userAgentString: getSipUserAgentString(),
          transportOptions: this._buildTransportOptions(wsUrl, traceSip),
          reconnectionAttempts: this._transportReconnectionAttempts(),
          reconnectionDelay: this._transportReconnectionDelaySec(),
          // Keep console quiet unless TraceSip is explicitly enabled (dev).
          logLevel: traceSip ? "debug" : "error",
          logBuiltinEnabled: !!traceSip,
          logConfiguration: false
        };
        if (displayName) uaOptions.displayName = displayName;
        // SIP.js ignores undefined auth fields better when omitted.
        if (auth.authorizationPassword === undefined) delete uaOptions.authorizationPassword;
        if (auth.authorizationHa1 === undefined) delete uaOptions.authorizationHa1;
        uaOptions.sessionDescriptionHandlerFactoryOptions = this._buildSessionDescriptionHandlerFactoryOptions();
        this.userAgent = new this.SIP.UserAgent(uaOptions);
        this.registerer = new this.SIP.Registerer(this.userAgent);
        this._uaBoundFingerprint = fingerprint;
        this._transportEverConnected = false;
        this._wireRegisterer(username);

        this.userAgent.delegate = {
          onInvite: (invitation) => {
            this.session = invitation;
            this._wireSession(invitation, "incoming");
            const caller = sipCallerFromInvitation(invitation);
            const offerSdp = extractInviteSdp(invitation);
            this.emit("incoming-call", {
              from: caller.from,
              number: caller.number,
              displayName: caller.displayName,
              headers: this._extractIncomingHeaders(invitation),
              video: sdpOfferHasVideo(offerSdp)
            });
          }
        };
        this._wireTransportRecovery(username);
        await this.userAgent.start();
      } else if (this.registerer && !this._registererWired) {
        this._wireRegisterer(username);
      } else if (!this.registerer) {
        this.registerer = new this.SIP.Registerer(this.userAgent);
        this._wireRegisterer(username);
      }

      try {
        await this._registerWithRetry();
        const registered = this.registerer?.state === this.SIP.RegistererState.Registered;
        this.isRegistered = !!registered;
        this._lastRegisterError = registered ? "" : this._lastRegisterError;
        const state = this._registrationStatusPayload({
          online: registered,
          user: username,
          error: registered ? undefined : (this._lastRegisterError || "Register failed")
        });
        this.emit("registration-changed", state);
        if (!registered) throw new Error(state.error || "Register failed");
        return state;
      } catch (err) {
        this.isRegistered = false;
        const error = this._formatRegisterError(err);
        this._lastRegisterError = error;
        this.emit("registration-changed", this._registrationStatusPayload({
          online: false,
          user: username,
          error
        }));
        throw err instanceof Error ? err : new Error(error);
      }
    })();

    this._registerInFlight = run;
    this._registerInFlightFingerprint = fingerprint;
    try {
      return await run;
    } finally {
      if (this._registerInFlight === run) {
        this._registerInFlight = null;
        this._registerInFlightFingerprint = "";
      }
    }
  }

  _wireRegisterer(username) {
    if (!this.registerer || this._registererWired) return;
    this._registererWired = true;
    const emitFromState = (state) => {
      const Registered = this.SIP.RegistererState.Registered;
      const online = state === Registered;
      this.isRegistered = online;
      if (online) {
        this._intentionallyUnregistered = false;
        this._lastRegisterError = "";
      }
      this.emit("registration-changed", this._registrationStatusPayload({
        online,
        user: username || this.config.Username || "",
        error: online ? undefined : (this._lastRegisterError || undefined)
      }));
    };
    if (this.registerer.stateChange?.addListener) {
      this.registerer.stateChange.addListener(emitFromState);
    }
  }

  _formatRegisterError(err) {
    const response = err?.response || err?.incomingResponse || err?.cause?.response;
    const statusCode = response?.statusCode || response?.status_code || err?.statusCode;
    const reason = response?.reasonPhrase || response?.reason_phrase || "";
    if (statusCode) {
      return reason ? `${statusCode} ${reason}` : String(statusCode);
    }
    const message = String(err?.message || err || "").trim();
    if (/authentication loop|cannot authenticate/i.test(message)) {
      return "401 Unauthorized";
    }
    // Prefer explicit SIP register status — do not match Port "443" in URLs.
    const statusMatch = message.match(/Failed to register, status code\s+(\d{3})/i)
      || message.match(/\bstatus(?:\s+code)?\s*[:=]?\s*([4-5]\d{2})\b/i)
      || message.match(/^([4-5]\d{2})\s+([A-Za-z][\w ._-]*)/);
    if (statusMatch) {
      const code = statusMatch[1];
      const text = String(statusMatch[2] || "").replace(/[.\s]+$/g, "").trim();
      if (code === "401") return text ? `401 ${text}` : "401 Unauthorized";
      return text ? `${code} ${text}` : code;
    }
    return message || "Register failed";
  }

  async _registerWithRetry() {
    try {
      await this.registerer.register();
    } catch (err) {
      const message = String(err?.message || err);
      if (!/REGISTER request already in progress/i.test(message)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await this.registerer.register();
    }
  }

  async _ensureSip() {
    if (this.SIP) return this.SIP;
    if (globalThis.SIP) {
      this.SIP = globalThis.SIP;
      return this.SIP;
    }
    // Local/bundled SIP.js only — never download from CDN at runtime.
    const urls = [
      this.config.SipJsUrl || this.config.SIPJS_URL,
      resolveBundledSipJsUrl()
    ].filter((url, index, list) => url && list.indexOf(url) === index);
    let lastError = null;
    for (const url of urls) {
      try {
        sipJsLoadPromise = loadScript(url);
        await sipJsLoadPromise;
        this.SIP = globalThis.SIP;
        if (this.SIP) return this.SIP;
      } catch (err) {
        sipJsLoadPromise = null;
        lastError = err;
      }
    }
    if (!this.SIP) {
      throw lastError || new Error("SIP.js not loaded (bundle missing under vendor/sip-0.21.2.min.js)");
    }
    return this.SIP;
  }

  async unregister() {
    this._intentionallyUnregistered = true;
    this._lastRegisterError = "";
    if (!this.userAgent || !this.registerer) {
      const state = this._registrationStatusPayload({
        online: false,
        user: this.config.Username || ""
      });
      this.emit("registration-changed", state);
      return state;
    }
    try {
      await this.registerer.unregister();
    } finally {
      this.isRegistered = false;
      this.media.stopLocalStream();
      const state = this._registrationStatusPayload({
        online: false,
        user: this.config.Username || ""
      });
      this.emit("registration-changed", state);
      return state;
    }
  }

  /**
   * Prompt for mic/camera permission only — never keep devices open while idle.
   * Holding live tracks makes Windows/macOS show an "in a call" indicator.
   * NEVER touch MediaManager.localStream while a session is active — that used
   * to stopLocalStream() mid-call and freeze outbound video with signaling still up.
   */
  async warmMedia(constraints = { audio: true, video: false }) {
    if (this.session) return;
    try {
      const md = this.media?.mediaDevices;
      if (!md || typeof md.getUserMedia !== "function") return;
      const wantAudio = constraints?.audio !== false;
      const wantVideo = !!constraints?.video;
      if (!wantAudio && !wantVideo) return;
      const stream = await md.getUserMedia({
        audio: wantAudio,
        video: wantVideo
      });
      // Permission only: release the temporary warm tracks (not MediaManager cache).
      for (const track of stream?.getTracks?.() || []) {
        try { track.stop(); } catch { /* ignore */ }
      }
    } catch {
      // Permission denied or device busy — ignore; call()/answer() will re-request.
    }
  }

  async toggleRegistration() {
    if (this.isRegistered) {
      return this.unregister();
    }
    // After register-failed: force a fresh attempt (reconnect / rebuild UA if needed).
    return this.register();
  }

  getRegistrationState() {
    return this._registrationStatusPayload({
      online: !!this.isRegistered,
      user: this.config.Username || "",
      error: this.isRegistered ? undefined : (this._lastRegisterError || undefined)
    });
  }

  async call(target, options = {}) {
    await this.register();
    this.lastOutgoingTarget = target;
    const domain = resolveSipDomain(this.config);
    const targetUri = this.SIP.UserAgent.makeURI(`sip:${target}@${domain}`);
    const constraints = options.constraints || {
      audio: this.media.getAudioConstraints(),
      video: this.media.getVideoConstraints(!!options.video)
    };
    const extraHeaders = Array.isArray(options.extraHeaders)
      ? options.extraHeaders.map((h) => String(h || "").trim()).filter(Boolean)
      : [];
    // Mic/camera first — do not create INVITE if permission is blocked.
    const localStream = await this.media.ensureMediaAccess(constraints);
    const inviterOptions = extraHeaders.length ? { extraHeaders } : undefined;
    const inviter = new this.SIP.Inviter(this.userAgent, targetUri, inviterOptions);
    this.session = inviter;
    this._wireSession(inviter, "outgoing");
    this.emit("outgoing-call", { target, extraHeaders, video: !!constraints.video });
    this._attachLocal(localStream);
    const iceFilter = (description) => this._filterNoisyIceCandidates(description);
    const pcOpts = {
      sessionDescriptionHandlerOptions: {
        constraints,
        offerOptions: { iceRestart: false },
        iceGatheringTimeout: this._inviteIceGatheringTimeoutMs()
      },
      sessionDescriptionHandlerModifiers: [iceFilter]
    };
    if (extraHeaders.length) {
      pcOpts.requestOptions = { extraHeaders };
    }
    await inviter.invite(pcOpts);
    if (constraints.video && this.localVideoEnabled !== false) {
      this.#parkSdhVideoAwayFromSendTrack();
      this._attachLocal(this.media.localStream);
      void this.#repairOutboundVideoAfterNegotiate();
    }
  }

  async reconnect(options = {}) {
    if (!this.lastOutgoingTarget) throw new Error("No previous outgoing call to reconnect");
    const target = this.lastOutgoingTarget;
    this.hangup();
    await this.call(target, options);
    return { target };
  }

  async answer(options = {}) {
    if (!this.session || typeof this.session.accept !== "function") throw new Error("No incoming call");
    const constraints = options.constraints || {
      audio: this.media.getAudioConstraints(),
      video: this.media.getVideoConstraints(!!options.video)
    };
    // Answer click: prompt for mic first; caller rejects if this throws.
    const localStream = await this.media.ensureMediaAccess(constraints);
    this._attachLocal(localStream);
    const iceFilter = (description) => this._filterNoisyIceCandidates(description);
    await this.session.accept({
      sessionDescriptionHandlerOptions: {
        constraints,
        offerOptions: { iceRestart: false },
        iceGatheringTimeout: this._inviteIceGatheringTimeoutMs()
      },
      sessionDescriptionHandlerModifiers: [iceFilter]
    });
    if (constraints.video && this.localVideoEnabled !== false) {
      this.#parkSdhVideoAwayFromSendTrack();
      this._attachLocal(this.media.localStream);
      try { await this.#ensureOutboundVideoSending(); } catch { /* ignore */ }
      void this.#repairOutboundVideoAfterNegotiate();
    }
  }

  async reject(options = {}) {
    if (!this.session) return;
    const session = this.session;
    if (typeof session.reject === "function") {
      await session.reject(options);
    } else if (typeof session.cancel === "function") {
      await session.cancel();
    } else if (typeof session.bye === "function") {
      await session.bye();
    }
    this.session = null;
    this.isMuted = false;
    this.isOnHold = false;
    this._holdInProgress = false;
    this._resetLocalAudioEnabled(true);
    this.emit("call-ended");
    this.releaseMediaAfterCall();
  }

  hangup() {
    const session = this.session;
    const Established = this.SIP?.SessionState?.Established;
    if (session) {
      try {
        const state = session.state;
        // Outbound early: Inviter.cancel(). Inbound early: Invitation.reject().
        // Established: bye(). Prefer reject for Invitation — never call cancel() on inbound
        // (SIP.js Invitation has no cancel; ordering cancel-before-reject is still wrong if a
        // cancel stub exists). settle() ignores async Promise.reject from invalid state.
        const isEstablished = Established != null && state === Established;
        const isInvitation = typeof session.accept === "function"
          && typeof session.reject === "function";
        const settle = (result) => {
          if (result && typeof result.then === "function") {
            result.catch?.(() => {});
          }
        };
        if (isEstablished) {
          if (typeof session.bye === "function") settle(session.bye());
        } else if (isInvitation) {
          settle(session.reject());
        } else if (typeof session.cancel === "function") {
          settle(session.cancel());
        } else if (typeof session.reject === "function") {
          settle(session.reject());
        } else if (typeof session.bye === "function") {
          settle(session.bye());
        }
      } catch {
        try {
          if (typeof session.bye === "function") session.bye();
          else if (typeof session.reject === "function") session.reject();
          else if (typeof session.cancel === "function") session.cancel();
        } catch { /* ignore */ }
      }
    }
    // SDH.close() may stop sender tracks shared with MediaManager — release GUM fully.
    this.session = null;
    this.isMuted = false;
    this.isOnHold = false;
    this._holdInProgress = false;
    this._mutedAudioTrack = null;
    this._resetLocalAudioEnabled(true);
    this.emit("call-ended");
    this.releaseMediaAfterCall();
  }

  /** Stop camera tracks after call (legacy helper; prefer releaseMediaAfterCall). */
  releaseCameraAfterCall() {
    try {
      this.media?.stopLocalVideoTracks?.();
    } catch {
      // ignore
    }
  }

  /** Release mic + camera after call so the browser indicator clears. */
  releaseMediaAfterCall() {
    this.#clearOutboundVideoWatchdog();
    try {
      this.media?.stopLocalStream?.();
    } catch {
      // ignore
    }
    try { this.media?.clearCallDeviceOverrides?.(); } catch { /* ignore */ }
    this.localVideoEnabled = true;
    this._videoSwitchInProgress = false;
  }

  _resetLocalAudioEnabled(enabled) {
    if (!this.media.localStream) return;
    for (const track of this.media.localStream.getAudioTracks()) track.enabled = !!enabled;
  }

  /**
   * Enable/disable local camera send + preview tracks without touching mic.
   * Mute must never change this preference.
   *
   * Important: track.enabled=false alone often still sends black frames, so the
   * peer stays on a black <video> without track.muted. Detach via replaceTrack(null)
   * so the receiver mutes and UI can show gray.
   */
  setLocalVideoEnabled(enabled) {
    this.localVideoEnabled = !!enabled;
    this._syncVideoSenderAttachment();
    if (this.localVideoEnabled && !this.isOnHold) {
      void this.#repairOutboundVideoAfterNegotiate();
    }
    this.emit("local-video-enabled", { enabled: this.localVideoEnabled });
    return this.localVideoEnabled;
  }

  /** Attach/detach the outbound video sender to match cam + hold state. */
  _syncVideoSenderAttachment() {
    const want = this.localVideoEnabled !== false && !this.isOnHold;
    const liveGum = (this.media.localStream?.getVideoTracks?.() || [])
      .filter((t) => t && t.readyState === "live");
    const disableAll = () => {
      for (const track of liveGum) {
        try { track.enabled = false; } catch { /* ignore */ }
      }
      const pc2 = this.session?.sessionDescriptionHandler?.peerConnection;
      if (pc2 && typeof pc2.getSenders === "function") {
        for (const s of pc2.getSenders()) {
          if (s.track?.kind === "video") {
            try { s.track.enabled = false; } catch { /* ignore */ }
          }
        }
      }
    };
    if (want) {
      for (const track of liveGum) {
        try { track.enabled = true; } catch { /* ignore */ }
      }
    }
    // Mid camera-switch the outbound sender is owned by switchDevice — do not
    // race replaceTrack(null)/encodings from cam-off sync.
    if (this._videoSwitchInProgress) {
      if (!want) disableAll();
      return;
    }
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    const sender = this._findVideoSender(pc);
    if (!sender || typeof sender.replaceTrack !== "function") {
      if (!want) disableAll();
      else if (pc && typeof pc.getSenders === "function") {
        for (const s of pc.getSenders()) {
          if (s.track?.kind === "video") {
            try { s.track.enabled = true; } catch { /* ignore */ }
          }
        }
      }
      return;
    }
    if (!want) {
      // Deactivate RTP encodings FIRST so Chromium stops sending packets on the last
      // live frame without encoding/leaking black frames, then disable track.enabled.
      if (!this.isOnHold && typeof sender.getParameters === "function" && typeof sender.setParameters === "function") {
        try {
          const params = sender.getParameters();
          if (params?.encodings?.length) {
            let dirty = false;
            for (const enc of params.encodings) {
              if (enc && enc.active !== false) {
                enc.active = false;
                dirty = true;
              }
            }
            if (dirty) {
              void sender.setParameters(params).then(disableAll).catch(disableAll);
              return;
            }
          }
        } catch { /* ignore */ }
      }
      disableAll();
      return;
    }
    const restore = liveGum[liveGum.length - 1]
      || (this._detachedVideoTrack?.readyState === "live" ? this._detachedVideoTrack : null);
    if (!restore) return;
    try { restore.enabled = true; } catch { /* ignore */ }
    if (sender.track !== restore) {
      void sender.replaceTrack(restore).then(() => {
        this._detachedVideoTrack = null;
        void this.#forceVideoSenderEncodingActive(sender);
      }).catch(() => {});
    } else {
      this._detachedVideoTrack = null;
      void this.#forceVideoSenderEncodingActive(sender).then(() => {
        if (sender.track === restore && typeof sender.replaceTrack === "function") {
          return sender.replaceTrack(restore);
        }
      }).catch(() => {});
    }
  }

  /**
   * Source of truth for outbound video: MediaManager live track → RTCRtpSender,
   * with encodings.active repaired after any null-detach (hold / cam-off).
   * Keeps SIP.js localMediaStream from owning the send track (setLocalMediaStream
   * stop()s the previous same-kind track on its stream).
   */
  async #ensureOutboundVideoSending() {
    if (this._videoSwitchInProgress) return;
    if (this.isOnHold || this.localVideoEnabled === false) return;
    const stream = this.media?.localStream;
    const liveVideo = stream?.getVideoTracks?.().find((t) => t.readyState === "live")
      || (this._detachedVideoTrack?.readyState === "live" ? this._detachedVideoTrack : null);
    if (!liveVideo) return;
    try { liveVideo.enabled = true; } catch { /* ignore */ }
    // If GUM dropped the track from localStream during hold, put it back.
    if (stream && !stream.getVideoTracks?.().some((t) => t.id === liveVideo.id)) {
      try { stream.addTrack(liveVideo); } catch { /* ignore */ }
    }
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    const sender = this._findVideoSender(pc);
    if (sender && typeof sender.replaceTrack === "function") {
      if (sender.track !== liveVideo) {
        try { await sender.replaceTrack(liveVideo); } catch { /* ignore */ }
      }
      this._detachedVideoTrack = null;
      await this.#forceVideoSenderEncodingActive(sender);
      this.#ensureVideoTransceiverSendrecv(pc, sender);
    }
    this.#parkSdhVideoAwayFromSendTrack(liveVideo);
  }

  /** True when outbound video sender is live with at least one active encoding. */
  #outboundVideoLooksHealthy() {
    if (this.isOnHold || this.localVideoEnabled === false) return true;
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    const sender = this._findVideoSender(pc);
    const track = sender?.track;
    if (!track || track.kind !== "video" || track.readyState !== "live" || track.enabled === false) {
      return false;
    }
    try {
      const encodings = sender.getParameters?.()?.encodings || [];
      if (encodings.length && encodings.every((e) => e && e.active === false)) return false;
    } catch { /* ignore */ }
    return true;
  }

  /**
   * Hold resume / cam switch: replaceTrack(null) flips encodings.active=false and
   * Chromium may expose empty encodings for a tick. Retry until sender looks healthy.
   */
  async #repairOutboundVideoAfterNegotiate() {
    const delays = [0, 50, 200, 600, 1200];
    let lastBytesSent = -1;
    let stalledTicks = 0;
    for (const ms of delays) {
      if (!this.session) return;
      if (this.isOnHold || this.localVideoEnabled === false) return;
      if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
      if (this._videoSwitchInProgress) continue;
      try { await this.#ensureOutboundVideoSending(); } catch { /* ignore */ }
      // Re-apply mic mute — never leave audio unmuted after video repair.
      try { this._applyMuteToAudioSenderOnly(); } catch { /* ignore */ }
      if (!this.#outboundVideoLooksHealthy()) continue;
      if (ms < 200) continue;
      const pc = this.session?.sessionDescriptionHandler?.peerConnection;
      const sender = this._findVideoSender(pc);
      let bytesSent = null;
      if (sender && typeof sender.getStats === "function") {
        try {
          const stats = await sender.getStats();
          stats?.forEach?.((report) => {
            if (report?.type === "outbound-rtp" && (report.kind === "video" || report.mediaType === "video")) {
              bytesSent = Number(report.bytesSent || 0);
            }
          });
        } catch { /* ignore */ }
      }
      if (bytesSent == null) return;
      if (bytesSent > lastBytesSent && bytesSent > 0) return;
      lastBytesSent = bytesSent;
      stalledTicks += 1;
      if (stalledTicks >= 2 && sender && typeof sender.replaceTrack === "function") {
        const liveVideo = this.media?.localStream?.getVideoTracks?.().find((t) => t.readyState === "live");
        if (liveVideo && sender.track !== liveVideo) {
          try {
            await sender.replaceTrack(liveVideo);
            await this.#forceVideoSenderEncodingActive(sender);
          } catch { /* ignore */ }
        } else if (sender.track === liveVideo) {
          try { await this.#forceVideoSenderEncodingActive(sender); } catch { /* ignore */ }
        }
      }
    }
  }

  /**
   * SIP.js setLocalMediaStream stop()s the previous same-kind track on
   * _localMediaStream after replaceTrack. Never leave the live send track there.
   * Never stop() tracks that MediaManager still owns.
   */
  #parkSdhVideoAwayFromSendTrack(sendTrack) {
    const sdh = this.session?.sessionDescriptionHandler;
    const stream = sdh?.localMediaStream;
    if (!stream) return;
    const protect = new Set(
      (this.media?.localStream?.getTracks?.() || [])
        .filter((t) => t?.readyState === "live")
        .map((t) => t.id)
    );
    if (sendTrack?.id) protect.add(sendTrack.id);
    if (this._detachedVideoTrack?.id) protect.add(this._detachedVideoTrack.id);
    for (const track of (stream.getVideoTracks?.() || []).slice()) {
      try { stream.removeTrack(track); } catch { /* ignore */ }
      if (protect.has(track.id)) continue;
      if (track.readyState !== "ended") {
        try { track.stop(); } catch { /* ignore */ }
      }
    }
  }

  mute(forceMuted) {
    if (!this.media.localStream && !this.session) return false;
    this.isMuted = typeof forceMuted === "boolean" ? forceMuted : true;
    this._applyMuteToAudioSenderOnly();
    this.emit("mute-changed", { muted: this.isMuted });
    return this.isMuted;
  }

  unmute() {
    this.isMuted = false;
    this._applyMuteToAudioSenderOnly();
    this.emit("mute-changed", { muted: false });
    return false;
  }

  toggleMute() {
    return this.isMuted ? this.unmute() : this.mute(true);
  }

  /** True when this RTCRtpSender is the audio send path (never video). */
  _senderIsAudio(sender, pc = null) {
    if (!sender) return false;
    if (sender.track?.kind === "audio") return true;
    if (sender.track?.kind === "video") return false;
    if (sender.dtmf) return true;
    const conn = pc || this.session?.sessionDescriptionHandler?.peerConnection;
    if (conn && typeof conn.getTransceivers === "function") {
      for (const t of conn.getTransceivers()) {
        if (t.sender !== sender) continue;
        const kind = t.receiver?.track?.kind || t.sender?.track?.kind;
        if (kind === "audio") return true;
        if (kind === "video") return false;
        const mid = String(t.mid || "");
        if (mid === "audio" || /^0$/.test(mid)) return true;
      }
    }
    return false;
  }

  /** Resolve the audio RTCRtpSender even after replaceTrack(null). Never pick video. */
  _findAudioSender(pc) {
    if (!pc || typeof pc.getSenders !== "function") return null;
    const senders = pc.getSenders();
    const byLive = senders.find((s) => s.track?.kind === "audio");
    if (byLive) return byLive;
    if (typeof pc.getTransceivers === "function") {
      for (const t of pc.getTransceivers()) {
        if (!t.sender || t.direction === "stopped") continue;
        if (t.sender.track?.kind === "video") continue;
        const kind = t.receiver?.track?.kind || t.sender?.track?.kind;
        if (kind === "audio") return t.sender;
        if (t.sender.dtmf) return t.sender;
      }
    }
    const byDtmf = senders.find((s) => !!s.dtmf && s.track?.kind !== "video");
    return byDtmf || null;
  }

  /** Resolve the video RTCRtpSender — never fall back to a muted audio sender. */
  _findVideoSender(pc) {
    if (!pc || typeof pc.getSenders !== "function") return null;
    const senders = pc.getSenders();
    const byLive = senders.find((s) => s.track?.kind === "video");
    if (byLive) return byLive;
    if (typeof pc.getTransceivers === "function") {
      for (const t of pc.getTransceivers()) {
        if (!t.sender || t.direction === "stopped") continue;
        if (t.sender.track?.kind === "audio" || t.sender.dtmf) continue;
        const kind = t.receiver?.track?.kind || t.sender?.track?.kind;
        if (kind === "video") return t.sender;
        const mid = String(t.mid || "");
        // Common BUNDLE order: mid 0 = audio, mid 1 = video (not guaranteed).
        if (mid === "video") return t.sender;
        // After hold replaceTrack(null), both tracks may be null — detect via codecs.
        try {
          const codecs = t.sender.getParameters?.()?.codecs || [];
          if (codecs.some((c) => /video/i.test(String(c.mimeType || "")))) return t.sender;
        } catch { /* ignore */ }
      }
    }
    // No !track&&!dtmf fallback — after mic mute, audio sender is track-less and
    // some browsers leave dtmf unset; that stole video and broke flip / PiP.
    return null;
  }

  /**
   * Mute audio send path only — never touch video tracks / senders.
   * Use track.enabled only (no replaceTrack). replaceTrack(null) on the wrong
   * sender previously blanked the camera; enabled=false is enough to stop RTP audio
   * and silence in-app meters without disturbing the video transceiver.
   */
  _applyMuteToAudioSenderOnly() {
    const wantSend = !this.isMuted && !this.isOnHold;
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    const sender = this._findAudioSender(pc);
    const audioSender = sender && this._senderIsAudio(sender, pc) ? sender : null;
    const senderAudio = audioSender?.track?.kind === "audio" ? audioSender.track : null;
    const gumTracks = this.media.localStream?.getAudioTracks?.() || [];

    if (this._mutedAudioTrack && this._mutedAudioTrack.readyState === "ended") {
      this._mutedAudioTrack = null;
    }
    if (senderAudio) this._mutedAudioTrack = senderAudio;
    else if (!this._mutedAudioTrack) {
      this._mutedAudioTrack = gumTracks.find((t) => t.readyState === "live") || null;
    }

    // Gate every known local audio track (PC + GUM + stash) — never video.
    const seen = new Set();
    const gate = (track) => {
      if (!track || track.kind !== "audio" || seen.has(track.id)) return;
      seen.add(track.id);
      try { track.enabled = wantSend; } catch { /* ignore */ }
    };
    gate(this._mutedAudioTrack);
    gate(senderAudio);
    for (const track of gumTracks) gate(track);
    if (pc && typeof pc.getSenders === "function") {
      for (const s of pc.getSenders()) {
        if (s.track?.kind === "audio") gate(s.track);
      }
    }
  }

  async hold() {
    return this._setHold(true);
  }

  async resume() {
    return this._setHold(false);
  }

  _applyLocalHoldState(onHold) {
    const sdh = this.session?.sessionDescriptionHandler;
    // Never gate receiver.track.enabled — on Chromium/web it often stays muted after
    // resume and remote video is gone for the rest of the call. SDP hold is enough;
    // the UI gray overlay covers the frozen remote frame while held.
    // Video send path: detach/reattach like camera-off (not enabled=false alone).
    this._applyMuteToAudioSenderOnly();
    if (onHold) {
      this._syncVideoSenderAttachment();
    } else {
      // SIP.js hold may detach sender tracks — put GUM tracks back on the PC.
      try { this.#restoreSendTracksAfterResume(); } catch { /* ignore */ }
      try { sdh?.enableReceiverTracks?.(true); } catch { /* ignore */ }
      // Enable track.enabled=true synchronously; runResumeVideoKick in _setHold owns
      // the single awaited replaceTrack / encodings.active kick (avoid concurrent races).
      if (this.localVideoEnabled !== false) {
        for (const t of this.media?.localStream?.getVideoTracks?.() || []) {
          if (t?.readyState === "live") {
            try { t.enabled = true; } catch { /* ignore */ }
          }
        }
      } else {
        this._syncVideoSenderAttachment();
      }
    }
    try { this._attachLocal(this.media.localStream); } catch { /* ignore */ }
    try { this._attachRemoteFromSession(this.session); } catch { /* ignore */ }
  }

  /** After resume, ensure audio/video senders still reference live GUM tracks. */
  #restoreSendTracksAfterResume() {
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    const stream = this.media?.localStream;
    if (!pc || !stream || typeof pc.getSenders !== "function") return;
    const liveAudio = stream.getAudioTracks?.().find((t) => t.readyState === "live") || null;
    const audioSender = this._findAudioSender(pc);
    if (audioSender && liveAudio && audioSender.track !== liveAudio && typeof audioSender.replaceTrack === "function") {
      // Respect mute — muted calls keep audio gated via track.enabled, not null track.
      void audioSender.replaceTrack(liveAudio).catch(() => {});
    }
  }

  _holdIceRestartEnabled() {
    // Default OFF — same as legacy Phone/phone.js.
    // iceRestart:true + rtpengine ICE=force causes Role conflict / bad username / DTLS close.
    const raw = this.config.HoldIceRestart;
    return raw === true || raw === "1" || raw === 1 || raw === "true";
  }

  async _setHold(onHold) {
    if (!this.session) {
      throw new Error("No active session to hold");
    }
    const Established = this.SIP?.SessionState?.Established;
    if (Established && this.session.state !== Established) {
      throw new Error("Call is not established");
    }
    if (this._holdInProgress) {
      throw new Error("Hold request already in progress");
    }
    if (this.isOnHold === !!onHold) {
      // Re-sync UI only — do not pretend a new re-INVITE happened.
      this.emit("hold-changed", { onHold: !!onHold });
      return this.isOnHold;
    }

    if (typeof this.session.invite !== "function") {
      throw new Error("No active session to hold");
    }

    const previous = this.isOnHold;
    const wantHold = !!onHold;
    this._holdInProgress = true;
    // Emit progress so UI can disable Hold/Resume until the re-INVITE settles.
    this.emit("hold-changed", { onHold: previous, pending: true });

    // Always SIP re-INVITE hold (a=sendonly / resume a=sendrecv).
    // Never iceRestart unless explicitly enabled — restart + rtpengine ICE=force
    // → Role conflict / STUN 401 Unauthorized (bad username).
    const holdModifiers = this._holdSdpModifiers(wantHold);
    const reInviteOptions = {
      hold: wantHold,
      iceGatheringTimeout: this._holdIceGatheringTimeoutMs()
    };
    if (this._holdIceRestartEnabled()) {
      reInviteOptions.offerOptions = { iceRestart: true };
    }
    this.session.sessionDescriptionHandlerOptionsReInvite = reInviteOptions;
    this.session.sessionDescriptionHandlerModifiersReInvite = holdModifiers;
    if (!wantHold) {
      // If remote answered a=inactive on video during hold, SIP.js updateDirection({ hold: false })
      // maps inactive/recvonly -> recvonly. Restore sendrecv + live track before invite when local cam is active.
      const pc = this.session?.sessionDescriptionHandler?.peerConnection;
      const liveCam = this.media?.localStream?.getVideoTracks?.().find((t) => t.readyState === "live")
        || (this._detachedVideoTrack?.readyState === "live" ? this._detachedVideoTrack : null);
      if (pc && liveCam && this.localVideoEnabled !== false) {
        const videoSender = this._findVideoSender(pc);
        this.#ensureVideoTransceiverSendrecv(pc, videoSender);
        if (videoSender && videoSender.track !== liveCam && typeof videoSender.replaceTrack === "function") {
          try { liveCam.enabled = true; } catch { /* ignore */ }
          try {
            await videoSender.replaceTrack(liveCam);
            this._detachedVideoTrack = null;
          } catch { /* ignore */ }
        }
        if (videoSender) {
          try { await this.#forceVideoSenderEncodingActive(videoSender); } catch { /* ignore */ }
        }
      }
    }

    const failHold = (message) => {
      this.isOnHold = previous;
      this._restoreTransceiverHoldDirection(previous);
      this._applyLocalHoldState(previous);
      this.emit("hold-changed", { onHold: this.isOnHold, pending: false });
      return new Error(message || "Hold failed");
    };

    try {
      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn(value);
        };
        // Bound the whole renegotiation — ICE wait alone is not enough if 2xx
        // handling stalls or SIP.js fires a bogus onAccept after setAnswer fails.
        const timer = setTimeout(() => {
          finish(reject, failHold("Hold request timed out"));
        }, Math.max(8000, this._holdIceGatheringTimeoutMs() + 5000));

        const invitePromise = this.session.invite({
          sessionDescriptionHandlerOptions: reInviteOptions,
          sessionDescriptionHandlerModifiers: holdModifiers,
          requestDelegate: {
            onAccept: () => {
              // SIP.js invokes onAccept even when setAnswer() rejected the 2xx SDP
              // (RTCP-MUX missing, etc.). Only flip local hold after PC looks good.
              if (!this._holdRenegotiationSucceeded(wantHold)) {
                finish(reject, failHold(
                  wantHold
                    ? "Hold renegotiation failed (bad answer SDP)"
                    : "Resume renegotiation failed (bad answer SDP)"
                ));
                return;
              }
              this.isOnHold = wantHold;
              this._applyLocalHoldState(wantHold);
              const finishAccept = () => {
                try { this._attachRemoteFromSession(this.session); } catch { /* ignore */ }
                this.emit("hold-changed", { onHold: this.isOnHold, pending: false });
                finish(resolve, this.isOnHold);
              };
              // Resume: force a fresh keyframe + active encodings on the video sender before UI clears gray.
              if (!wantHold) {
                const pcResume = this.session?.sessionDescriptionHandler?.peerConnection;
                const vSender = this._findVideoSender(pcResume);
                const liveCam = this.media?.localStream?.getVideoTracks?.().find((t) => t.readyState === "live");
                const runResumeVideoKick = async () => {
                  if (pcResume && vSender && liveCam && this.localVideoEnabled !== false) {
                    this.#ensureVideoTransceiverSendrecv(pcResume, vSender);
                    try { liveCam.enabled = true; } catch { /* ignore */ }
                    if (typeof vSender.replaceTrack === "function") {
                      // replaceTrack(sameTrack) is a no-op in Chromium; bounce through null
                      // then immediately re-attach + re-enable encodings to force a fresh IDR keyframe.
                      if (vSender.track === liveCam) {
                        try { await vSender.replaceTrack(null); } catch { /* ignore */ }
                      }
                      try { await vSender.replaceTrack(liveCam); } catch { /* ignore */ }
                    }
                    try { await this.#forceVideoSenderEncodingActive(vSender); } catch { /* ignore */ }
                  }
                  await this.#repairOutboundVideoAfterNegotiate();
                };
                void runResumeVideoKick()
                  .catch(() => {})
                  .finally(finishAccept);
                return;
              }
              finishAccept();
            },
            onReject: (response) => {
              const code = response?.message?.statusCode || response?.statusCode;
              finish(reject, failHold(
                code ? `Hold request rejected: ${code}` : "Hold request rejected"
              ));
            }
          }
        });

        Promise.resolve(invitePromise).catch((err) => {
          const message = String(err?.message || err || "");
          if (/already in progress|RequestPending/i.test(message)) {
            finish(reject, failHold("Hold request already in progress"));
            return;
          }
          finish(reject, failHold(message || "Hold failed"));
        });
      });
    } catch (err) {
      if (this._holdInProgress) {
        // failHold already restored state when used; still normalize unknowns.
        if (this.isOnHold !== previous) {
          this.isOnHold = previous;
          this._restoreTransceiverHoldDirection(previous);
          this._applyLocalHoldState(previous);
          this.emit("hold-changed", { onHold: this.isOnHold, pending: false });
        } else {
          this.emit("hold-changed", { onHold: this.isOnHold, pending: false });
        }
      }
      const message = String(err?.message || err || "");
      if (/already in progress|RequestPending/i.test(message)) {
        throw new Error("Hold request already in progress");
      }
      throw err instanceof Error ? err : new Error(message || "Hold failed");
    } finally {
      this._holdInProgress = false;
    }
    return this.isOnHold;
  }

  #rollbackVideoDeviceSwitch(videoSwitch) {
    if (!videoSwitch?.nextVideo) return;
    const stream = this.media.localStream;
    try { stream?.removeTrack(videoSwitch.nextVideo); } catch { /* ignore */ }
    try { videoSwitch.nextVideo.stop(); } catch { /* ignore */ }
    if (typeof videoSwitch.prevPreferred === "string") {
      this.media.preferredDeviceIds.videoinput = videoSwitch.prevPreferred;
    }
    if (typeof videoSwitch.prevCall === "string") {
      this.media.callDeviceIds.videoinput = videoSwitch.prevCall;
    }
  }

  #commitVideoDeviceSwitch(videoSwitch) {
    if (!videoSwitch) return;
    const stream = this.media.localStream;
    if (!stream) return;
    for (const track of videoSwitch.previousTracks || []) {
      try { stream.removeTrack(track); } catch { /* ignore */ }
      try { track.stop(); } catch { /* ignore */ }
    }
    // New track inherits camera preference (mute must not force it on).
    try { videoSwitch.nextVideo.enabled = this.localVideoEnabled !== false && !this.isOnHold; } catch { /* ignore */ }
    this.localVideoEnabled = this.localVideoEnabled !== false;
    // Do not call setLocalVideoEnabled here — it races replaceTrack while
    // _videoSwitchInProgress and can null-detach. Sender already has nextVideo.
    // Swap PiP directly without blanking srcObject to null first.
    this._attachLocal(stream);
    this.media.emit("local-stream", stream);
  }

  /** Keep video m-line sendrecv after replaceTrack(null) during cam switch. */
  #ensureVideoTransceiverSendrecv(pc, sender = null) {
    if (!pc || typeof pc.getTransceivers !== "function") return;
    for (const t of pc.getTransceivers()) {
      if (!t || t.direction === "stopped") continue;
      const matchSender = sender ? t.sender === sender : false;
      const kind = t.sender?.track?.kind || t.receiver?.track?.kind;
      let isVideo = kind === "video" || matchSender;
      if (!isVideo && t.sender && typeof t.sender.getParameters === "function") {
        try {
          const codecs = t.sender.getParameters()?.codecs || [];
          isVideo = codecs.some((c) => /video/i.test(String(c.mimeType || "")));
        } catch { /* ignore */ }
      }
      if (!isVideo) continue;
      if (t.direction === "inactive" || t.direction === "recvonly") {
        try { t.direction = "sendrecv"; } catch { /* ignore */ }
      }
    }
  }

  async #applyAudioOutputDevice(deviceId) {
    const id = String(deviceId || "");
    const els = [this._boundRemoteEl, this._boundRemoteVideoEl].filter(Boolean);
    for (const el of els) {
      if (typeof el.setSinkId !== "function") continue;
      try {
        await el.setSinkId(id);
      } catch {
        /* browser / device may reject sink */
      }
    }
  }

  async #applyAudioInputToCall() {
    const stream = this.media?.localStream;
    const liveAudio = stream?.getAudioTracks?.().find((t) => t.readyState === "live") || null;
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    if (!pc || !liveAudio || typeof pc.getSenders !== "function") return;
    const sender = this._findAudioSender(pc);
    if (!sender || typeof sender.replaceTrack !== "function") return;
    if (sender.track === liveAudio) {
      this._applyMuteToAudioSenderOnly();
      return;
    }
    await sender.replaceTrack(liveAudio);
    this._applyMuteToAudioSenderOnly();
  }

  /** Stop PiP track.clone() — clones keep the old camera lit in the browser chip. */
  #releaseLocalPipPreview({ protectSendTracks = false } = {}) {
    const el = this._boundLocalEl;
    if (!el) return;
    try { el._vphonePipClone?.stop?.(); } catch { /* ignore */ }
    el._vphonePipClone = null;
    el._vphonePipSourceId = "";
    const protectedIds = new Set();
    if (protectSendTracks) {
      for (const track of this.media?.localStream?.getVideoTracks?.() || []) {
        if (track?.id) protectedIds.add(track.id);
      }
    }
    try {
      const stream = el.srcObject;
      if (stream?.getTracks) {
        for (const track of stream.getTracks()) {
          if (protectedIds.has(track.id)) continue;
          try { track.stop(); } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }
    try { el.srcObject = null; } catch { /* ignore */ }
  }

  /** Stop every video track on SIP.js SDH localMediaStream (separate from MediaManager). */
  #purgeSdhLocalVideoTracks() {
    const sdh = this.session?.sessionDescriptionHandler;
    const stream = sdh?.localMediaStream;
    if (!stream?.getVideoTracks) return;
    const liveSend = new Set(
      (this.media?.localStream?.getVideoTracks?.() || [])
        .filter((t) => t?.readyState === "live")
        .map((t) => t.id)
    );
    for (const track of stream.getVideoTracks()) {
      try { stream.removeTrack(track); } catch { /* ignore */ }
      // Never stop MediaManager's live send track via the SDH stream.
      if (liveSend.has(track.id)) continue;
      try { track.stop(); } catch { /* ignore */ }
    }
  }

  async #detachVideoSenderForSwitch() {
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    if (!pc || typeof pc.getSenders !== "function") return;
    for (const sender of pc.getSenders()) {
      const prev = sender?.track;
      if (!prev || prev.kind !== "video") continue;
      // Stop capture only. Do NOT replaceTrack(null) — that flips
      // encodings[].active=false and the peer freezes a few seconds later.
      if (prev.readyState !== "ended") {
        try { prev.stop(); } catch { /* ignore */ }
      }
    }
  }

  /** Re-enable RTP encodings after a device swap (null-detach leaves active:false). */
  async #forceVideoSenderEncodingActive(sender) {
    if (!sender || typeof sender.getParameters !== "function") return;
    const tryOnce = async () => {
      const params = sender.getParameters();
      if (!params) return false;
      // Chromium can briefly report encodings:[] right after replaceTrack.
      if (!params.encodings?.length) {
        params.encodings = [{ active: true }];
        if (typeof sender.setParameters === "function") {
          await sender.setParameters(params);
        }
        return true;
      }
      let dirty = false;
      for (const enc of params.encodings) {
        if (enc && enc.active === false) {
          enc.active = true;
          dirty = true;
        }
      }
      // Only write when needed — blind setParameters can stall outbound video.
      if (dirty && typeof sender.setParameters === "function") {
        await sender.setParameters(params);
      }
      return !params.encodings.every((e) => e && e.active === false);
    };
    try {
      if (await tryOnce()) return;
    } catch { /* ignore */ }
    // One deferred retry — encodings often populate a tick after replaceTrack.
    await new Promise((resolve) => setTimeout(resolve, 40));
    try { await tryOnce(); } catch { /* ignore */ }
  }

  #clearOutboundVideoWatchdog() {
    if (!this._videoSwitchWatchdog) return;
    try { clearTimeout(this._videoSwitchWatchdog); } catch { /* ignore */ }
    this._videoSwitchWatchdog = 0;
  }

  /** True when any known local video handle is still live (GUM / SDH / PiP / sender). */
  #hasLiveLocalVideo() {
    const streams = [
      this.media?.localStream,
      this.session?.sessionDescriptionHandler?.localMediaStream,
      this._boundLocalEl?.srcObject
    ];
    for (const stream of streams) {
      for (const track of stream?.getVideoTracks?.() || []) {
        if (track?.readyState === "live") return true;
      }
    }
    if (this._boundLocalEl?._vphonePipClone?.readyState === "live") return true;
    if (this._detachedVideoTrack?.readyState === "live") return true;
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    if (pc && typeof pc.getSenders === "function") {
      for (const sender of pc.getSenders()) {
        const track = sender?.track;
        if (track?.kind === "video" && track.readyState === "live") return true;
      }
    }
    return false;
  }

  /**
   * Hard-release every local video handle before opening another camera.
   * Soft cam-off (replaceTrack null) keeps the device lit — switch must stop().
   */
  async #releaseAllLocalVideoForSwitch() {
    if (this._detachedVideoTrack) {
      try { this._detachedVideoTrack.stop(); } catch { /* ignore */ }
      this._detachedVideoTrack = null;
    }
    this.#releaseLocalPipPreview();
    this.#purgeSdhLocalVideoTracks();
    await this.#detachVideoSenderForSwitch();
    try { this.media.stopLocalVideoTracks?.(); } catch { /* ignore */ }
  }

  /** Poll until previous cam tracks end (Windows/Chromium release is not instant). */
  async #waitForLocalVideoIdle(timeoutMs = 1000) {
    const started = Date.now();
    while (this.#hasLiveLocalVideo()) {
      if (Date.now() - started >= timeoutMs) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // Extra beat so the permission chip drops before GUM(exact).
    await new Promise((resolve) => setTimeout(resolve, 80));
  }

  /**
   * After cam switch: park send track off SIP.js localMediaStream.
   * Outbound video is owned solely by RTCRtpSender.replaceTrack.
   */
  #syncSdhLocalVideoTrack(nextVideo) {
    this.#parkSdhVideoAwayFromSendTrack(nextVideo || null);
  }

  async switchDevice(kind, deviceId, options = {}) {
    const mediaKind = String(kind || "").toLowerCase();
    const isVideo = mediaKind === "video" || mediaKind === "videoinput";
    const isAudioIn = mediaKind === "audio" || mediaKind === "audioinput";
    const isAudioOut = mediaKind === "audiooutput";
    if (isVideo) {
      this.#clearOutboundVideoWatchdog();
      this._videoSwitchInProgress = true;
      try {
        // Prefer opening the new camera before stopping the old track (zero gap on sender).
        // Only fall back to stop-first if an exclusive camera driver throws NotReadableError/AbortError.
        let result;
        try {
          result = await this.media.switchDevice(kind, deviceId, { ...options, emitStream: false, stopFirst: false });
        } catch (err) {
          const name = String(err?.name || "");
          const msg = String(err?.message || "");
          if (name === "NotReadableError" || name === "AbortError" || /in use|busy|notreadable/i.test(msg)) {
            await this.#releaseAllLocalVideoForSwitch();
            await this.#waitForLocalVideoIdle();
            result = await this.media.switchDevice(kind, deviceId, { ...options, emitStream: false, stopFirst: true });
          } else {
            throw err;
          }
        }
        const videoSwitch = result?.videoSwitch;
        if (videoSwitch?.nextVideo) {
          if (videoSwitch.nextVideo.muted) {
            // Give the browser capture pipeline a brief window to deliver the first frame
            // (especially when re-opening a previously stopped camera 1 -> 0).
            const waitStart = Date.now();
            while (videoSwitch.nextVideo.muted && videoSwitch.nextVideo.readyState === "live" && Date.now() - waitStart < 300) {
              await new Promise((resolve) => setTimeout(resolve, 30));
            }
          }
          const pc = this.session?.sessionDescriptionHandler?.peerConnection;
          const inCall = !!(pc && typeof pc.getSenders === "function");
          if (inCall) {
            const sender = this._findVideoSender(pc);
            if (!sender || typeof sender.replaceTrack !== "function") {
              this.#rollbackVideoDeviceSwitch(videoSwitch);
              throw new Error("Camera switch failed");
            }
            try {
              try { videoSwitch.nextVideo.enabled = true; } catch { /* ignore */ }
              await sender.replaceTrack(videoSwitch.nextVideo);
              // Same PC/m-line — no re-INVITE. Device swap stays on the live sender.
              this.#ensureVideoTransceiverSendrecv(pc, sender);
              await this.#forceVideoSenderEncodingActive(sender);
            } catch (err) {
              this.#rollbackVideoDeviceSwitch(videoSwitch);
              throw err instanceof Error ? err : new Error("Camera switch failed");
            }
          }
          this.#syncSdhLocalVideoTrack(videoSwitch.nextVideo);
          this.#commitVideoDeviceSwitch(videoSwitch);
        } else {
          this.#releaseLocalPipPreview();
          if (videoSwitch?.nextVideo) this.#syncSdhLocalVideoTrack(videoSwitch.nextVideo);
          this._attachLocal(this.media.localStream);
        }
        return result;
      } finally {
        this._videoSwitchInProgress = false;
        // After flag clears — retry encodings/track until outbound looks healthy.
        queueMicrotask(() => { void this.#repairOutboundVideoAfterNegotiate(); });
      }
    }
    const result = await this.media.switchDevice(kind, deviceId, options);
    if (isAudioOut) {
      await this.#applyAudioOutputDevice(deviceId);
      return result;
    }
    if (isAudioIn) {
      // MediaManager already swapped GUM track — push it onto the live PC sender.
      try {
        await this.#applyAudioInputToCall();
      } catch (err) {
        throw err instanceof Error ? err : new Error("Microphone switch failed");
      }
      return result;
    }
    return result;
  }

  listDevices() {
    return this.media.listDevices();
  }

  /** RFC 2833 via RTCDTMFSender. SIP.js SDH only checks getSenders()[0] (often video). */
  _sendRtpDtmf(tones, duration, interToneGap) {
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    if (!pc || typeof pc.getSenders !== "function") return false;
    const senders = pc.getSenders();
    for (const sender of senders) {
      const track = sender?.track;
      if (track && track.kind && track.kind !== "audio") continue;
      const dtmf = sender?.dtmf;
      if (!dtmf || typeof dtmf.insertDTMF !== "function") continue;
      if (dtmf.canInsertDTMF === false) continue;
      try {
        dtmf.insertDTMF(tones, duration, interToneGap);
        return true;
      } catch {
        // try next sender / INFO fallback
      }
    }
    // Last resort: SIP.js helper (still first-sender only).
    const sdh = this.session?.sessionDescriptionHandler;
    if (sdh && typeof sdh.sendDtmf === "function") {
      try {
        return !!sdh.sendDtmf(tones, { duration, interToneGap });
      } catch {
        return false;
      }
    }
    return false;
  }

  async sendDTMF(digits, options = {}) {
    if (!this.session) throw new Error("No active session");
    const Established = this.SIP?.SessionState?.Established;
    if (Established && this.session.state !== Established) {
      throw new Error("DTMF requires an established call");
    }
    const payload = String(digits || "").replace(/\s+/g, "");
    if (!payload) return;
    if (!/^[\dA-D*#]+$/i.test(payload)) {
      throw new Error(`Invalid DTMF digits: ${payload}`);
    }
    const duration = Number(options.duration || 200);
    const interToneGap = Number(options.interToneGap || 50);

    if (this._sendRtpDtmf(payload, duration, interToneGap)) {
      this.emit("dtmf-sent", { digits: payload, duration, transport: "rtp" });
      return;
    }

    // SIP.js Session.info expects requestOptions.body.{contentType,content}.
    if (typeof this.session.info !== "function") {
      throw new Error("DTMF is not supported by current SIP session");
    }
    for (const signal of payload) {
      await this.session.info({
        requestOptions: {
          body: {
            contentDisposition: "render",
            contentType: "application/dtmf-relay",
            content: `Signal=${signal}\r\nDuration=${duration}`
          }
        }
      });
    }
    this.emit("dtmf-sent", { digits: payload, duration, transport: "info" });
  }

  async transfer(target) {
    if (!this.session || typeof this.session.refer !== "function") throw new Error("Transfer is not supported for this call");
    const domain = resolveSipDomain(this.config);
    const transferTarget = String(target || "").trim();
    if (!transferTarget) throw new Error("Transfer target is required");
    const targetUri = this.SIP.UserAgent.makeURI(`sip:${transferTarget}@${domain}`);
    await this.session.refer(targetUri);
    this.emit("transfer-requested", { target: transferTarget });
  }

  async conference(target) {
    await this.transfer(target);
    this.emit("conference-requested", { target });
  }

  _wireSession(session, direction) {
    const stateChanged = () => {
      const st = session.state;
      if (st === this.SIP.SessionState.Established) {
        this.#parkSdhVideoAwayFromSendTrack();
        this._attachRemoteFromSession(session);
        const pc = session?.sessionDescriptionHandler?.peerConnection;
        if (pc && !pc._vphoneSignalingRepairBound && typeof pc.addEventListener === "function") {
          pc._vphoneSignalingRepairBound = true;
          const kickMediaAfterIceOrSignaling = async () => {
            this.#parkSdhVideoAwayFromSendTrack();
            if (this._boundRemoteVideoEl) {
              try { void this._boundRemoteVideoEl.play?.().catch?.(() => {}); } catch { /* ignore */ }
            }
            if (!this._holdInProgress && !this._videoSwitchInProgress && !this.isOnHold && this.localVideoEnabled !== false) {
              try { await this.#ensureOutboundVideoSending(); } catch { /* ignore */ }
              // Re-kick sender once ICE/DTLS connects so Chromium emits a fresh keyframe.
              const sender = this._findVideoSender(pc);
              const liveVideo = this.media?.localStream?.getVideoTracks?.().find((t) => t.readyState === "live");
              if (sender && liveVideo && typeof sender.replaceTrack === "function") {
                try {
                  if (sender.track === liveVideo) {
                    try { await sender.replaceTrack(null); } catch { /* ignore */ }
                  }
                  await sender.replaceTrack(liveVideo);
                  await this.#forceVideoSenderEncodingActive(sender);
                } catch { /* ignore */ }
              }
            }
          };
          pc.addEventListener("signalingstatechange", () => {
            if (pc.signalingState !== "stable") return;
            void kickMediaAfterIceOrSignaling();
          });
          pc.addEventListener("iceconnectionstatechange", () => {
            if (pc.iceConnectionState !== "connected" && pc.iceConnectionState !== "completed") return;
            if (pc._vphoneIceConnectedKicked) return;
            pc._vphoneIceConnectedKicked = true;
            void kickMediaAfterIceOrSignaling();
          });
        }
        this.emit("call-connected", { direction });
      }
      if (st === this.SIP.SessionState.Terminated) {
        this.isOnHold = false;
        this._holdInProgress = false;
        this.session = null;
        this.emit("call-ended");
        this.releaseMediaAfterCall();
      }
    };
    if (session.stateChange && typeof session.stateChange.addListener === "function") {
      session.stateChange.addListener(stateChanged);
    }
  }

  _attachLocal(stream) {
    if (!this._boundLocalEl) return;
    const liveVideo = stream?.getVideoTracks?.().filter((t) => t.readyState === "live") || [];
    const hasVideo = liveVideo.length > 0;
    const el = this._boundLocalEl;
    // Keep last frame when tracks are briefly gone (flip stop→GUM). Only hide on hold.
    if (this.isOnHold) {
      if (typeof el.style !== "undefined") el.style.display = "none";
      return;
    }
    if (this.localVideoEnabled === false) {
      try { el.classList?.add?.("isLocalCameraOff"); } catch { /* ignore */ }
      try { el._vphonePipClone?.stop?.(); } catch { /* ignore */ }
      el._vphonePipClone = null;
      el._vphonePipSourceId = "";
      try { el.srcObject = null; } catch { /* ignore */ }
      return;
    }
    try { el.classList?.remove?.("isLocalCameraOff"); } catch { /* ignore */ }
    try {
      if (hasVideo && typeof MediaStream !== "undefined") {
        const nextTrack = liveVideo[liveVideo.length - 1];
        // Clone so PC/GUM stop() or mic mute cannot blank the preview element.
        if (el._vphonePipSourceId !== nextTrack.id || !el.srcObject) {
          const oldClone = el._vphonePipClone;
          const clone = typeof nextTrack.clone === "function" ? nextTrack.clone() : nextTrack;
          el._vphonePipClone = clone !== nextTrack ? clone : null;
          el._vphonePipSourceId = nextTrack.id;
          el.srcObject = new MediaStream([clone]);
          if (oldClone && oldClone !== clone) {
            try { oldClone.stop?.(); } catch { /* ignore */ }
          }
        }
        if (typeof el.style !== "undefined") el.style.display = "";
        try { void el.play?.().catch?.(() => {}); } catch { /* ignore */ }
      } else if (typeof el.style !== "undefined" && el.srcObject) {
        // Transient gap — keep prior frame visible.
        el.style.display = "";
      }
    } catch {
      /* ignore */
    }
  }

  _attachRemoteFromSession(session) {
    const sdh = session?.sessionDescriptionHandler;
    if (!sdh) return;
    const applyRemote = () => {
      const remote = sdh.remoteMediaStream;
      if (!remote) return;
      this.emit("remote-stream", remote);
      if (this._boundRemoteEl) {
        if (this._boundRemoteEl.srcObject !== remote) this._boundRemoteEl.srcObject = remote;
        try { void this._boundRemoteEl.play?.().catch?.(() => {}); } catch { /* ignore */ }
      }
      if (this._boundRemoteVideoEl) {
        if (this._boundRemoteVideoEl.srcObject !== remote) this._boundRemoteVideoEl.srcObject = remote;
        try { void this._boundRemoteVideoEl.play?.().catch?.(() => {}); } catch { /* ignore */ }
      }
    };
    applyRemote();
    const pc = sdh.peerConnection;
    if (pc && !pc._vphoneRemoteTrackBound) {
      pc._vphoneRemoteTrackBound = true;
      pc.addEventListener("track", () => applyRemote());
    }
  }
}

export { EventEmitter, MediaManager };
