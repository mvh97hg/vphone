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
    this.audioProcessing = {
      noiseSuppression: true,
      echoCancellation: true,
      autoGainControl: true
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
    const micId = this.preferredDeviceIds.audioinput;
    if (micId) audio.deviceId = { ideal: micId };
    return audio;
  }

  getVideoConstraints(video = true) {
    if (!video) return false;
    const camId = this.preferredDeviceIds.videoinput;
    if (video && typeof video === "object") {
      if (camId && video.deviceId == null) {
        return { ...video, deviceId: { ideal: camId } };
      }
      return video;
    }
    // Prefer saved camera; otherwise plain true (facingMode bare strings act as
    // exact on some mobile browsers and cause OverconstrainedError).
    if (camId) return { deviceId: { ideal: camId } };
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

  /** True when live tracks already cover the requested audio/video kinds. */
  streamMatchesConstraints(stream, constraints) {
    const wantAudio = !!constraints?.audio;
    const wantVideo = !!constraints?.video;
    const live = stream?.getTracks?.().filter((track) => track.readyState === "live") || [];
    const hasAudio = live.some((track) => track.kind === "audio");
    const hasVideo = live.some((track) => track.kind === "video");
    // Audio-only request must not keep a live camera track.
    if (!wantVideo && hasVideo) return false;
    return (!wantAudio || hasAudio) && (!wantVideo || hasVideo);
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
    const liveAfter = this.#liveTracks();
    const hasAudioAfter = liveAfter.some((track) => track.kind === "audio");
    const hasVideoAfter = liveAfter.some((track) => track.kind === "video");
    if (this.localStream && (!wantAudio || hasAudioAfter) && (!wantVideo || hasVideoAfter)) {
      this.emit("local-stream", this.localStream);
      return this.localStream;
    }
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
    if (this.localStream && (!wantAudio || hasLiveAudio) && (!wantVideo || hasLiveVideo)) {
      this.emit("local-stream", this.localStream);
      return this.localStream;
    }

    let stream;
    try {
      stream = await this.#getUserMediaWithTimeout(normalized);
    } catch (err) {
      // Retry with simple constraints — preferred deviceId can fail as OverconstrainedError.
      const simple = { audio: !!wantAudio, video: !!wantVideo };
      try {
        stream = await this.#getUserMediaWithTimeout(simple);
      } catch (retryErr) {
        const name = String(retryErr?.name || err?.name || "NotAllowedError");
        const message = String(retryErr?.message || err?.message || "Microphone permission required");
        throw this.#mediaAccessError(message, name);
      }
    }

    this.#assertStreamMatches(stream, { wantAudio, wantVideo });
    this.localStream = stream;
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

  async switchDevice(kind, deviceId) {
    if (!kind || !deviceId) throw new Error("kind and deviceId are required");
    const normalizedKind = String(kind).toLowerCase();
    const mediaKind = normalizedKind === "audio" ? "audioinput" : normalizedKind === "video" ? "videoinput" : normalizedKind;
    if (mediaKind !== "audioinput" && mediaKind !== "videoinput" && mediaKind !== "audiooutput") {
      throw new Error(`Unsupported device kind: ${kind}`);
    }
    this.preferredDeviceIds[mediaKind] = deviceId;

    if (!this.localStream || mediaKind === "audiooutput") {
      this.emit("device-switch-requested", { kind: mediaKind, deviceId });
      return { kind: mediaKind, deviceId, stream: this.localStream };
    }

    const existingAudio = this.localStream.getAudioTracks();
    const existingVideo = this.localStream.getVideoTracks();

    if (mediaKind === "videoinput") {
      const nextStream = await this.mediaDevices.getUserMedia({
        audio: false,
        video: { deviceId: { exact: deviceId } }
      });
      const [nextVideo] = nextStream.getVideoTracks();
      for (const track of nextStream.getAudioTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      if (!nextVideo) {
        for (const track of nextStream.getTracks()) track.stop();
        throw new Error("Camera switch failed");
      }
      // Keep old track live until PhoneCore replaceTrack succeeds on the peer connection.
      this.localStream.addTrack(nextVideo);
      // Emit early so PiP can show the new camera before PC replaceTrack finishes.
      this.emit("local-stream", this.localStream);
      this.emit("device-switch-requested", { kind, deviceId });
      return {
        kind: mediaKind,
        deviceId,
        stream: this.localStream,
        videoSwitch: { nextVideo, previousTracks: existingVideo.slice() }
      };
    }

    if (mediaKind === "audioinput") {
      const nextStream = await this.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: deviceId } },
        video: false
      });
      const [nextAudio] = nextStream.getAudioTracks();
      for (const track of nextStream.getVideoTracks()) track.stop();
      if (nextAudio) this.#replaceTrack(existingAudio, nextAudio);
      this.emit("device-switch-requested", { kind, deviceId });
      this.emit("local-stream", this.localStream);
      return { kind: mediaKind, deviceId, stream: this.localStream };
    }

    this.emit("device-switch-requested", { kind: mediaKind, deviceId });
    return { kind: mediaKind, deviceId, stream: this.localStream };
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
    /** Saved local audio track while muted via sender.replaceTrack(null). */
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
    try {
      await this.userAgent.transport?.disconnect?.();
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
      mediaStreamFactory: (constraints) => {
        const existing = media?.localStream;
        if (existing && media.streamMatchesConstraints(existing, constraints)) {
          return Promise.resolve(existing);
        }
        if (!media?.mediaDevices || typeof media.mediaDevices.getUserMedia !== "function") {
          return Promise.reject(new Error("Media devices unavailable"));
        }
        return media.mediaDevices.getUserMedia(constraints || { audio: true });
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

    const fingerprint = this._uaFingerprint();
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

  async warmMedia(constraints = { audio: true, video: false }) {
    try {
      await this.media.ensureMediaAccess(constraints);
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
        // Outbound early dialog: cancel(). Inbound early: reject(). Established: bye().
        // Calling bye() first on a ringing Inviter can no-op while the call keeps running.
        if (Established != null && state === Established) {
          if (typeof session.bye === "function") session.bye();
        } else if (typeof session.cancel === "function") {
          session.cancel();
        } else if (typeof session.reject === "function") {
          session.reject();
        } else if (typeof session.bye === "function") {
          session.bye();
        }
      } catch {
        try {
          if (typeof session.bye === "function") session.bye();
          else if (typeof session.cancel === "function") session.cancel();
          else if (typeof session.reject === "function") session.reject();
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
    try {
      this.media?.stopLocalStream?.();
    } catch {
      // ignore
    }
    this.localVideoEnabled = true;
  }

  _resetLocalAudioEnabled(enabled) {
    if (!this.media.localStream) return;
    for (const track of this.media.localStream.getAudioTracks()) track.enabled = !!enabled;
  }

  /**
   * Enable/disable local camera send + preview tracks without touching mic.
   * Mute must never change this preference.
   */
  setLocalVideoEnabled(enabled) {
    this.localVideoEnabled = !!enabled;
    const want = this.localVideoEnabled && !this.isOnHold;
    if (this.media.localStream) {
      for (const track of this.media.localStream.getVideoTracks()) {
        track.enabled = want;
      }
    }
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    if (pc && typeof pc.getSenders === "function") {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === "video") sender.track.enabled = want;
      }
    }
    this.emit("local-video-enabled", { enabled: this.localVideoEnabled });
    return this.localVideoEnabled;
  }

  mute(forceMuted) {
    if (!this.media.localStream && !this.session) return false;
    this.isMuted = typeof forceMuted === "boolean" ? forceMuted : !this.isMuted;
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
    return this.isMuted ? this.unmute() : this.mute();
  }

  /**
   * Mute without touching MediaStreamTrack.enabled on the gUM stream.
   * Disabling the shared audio track freezes sibling video tracks / PiP on some browsers.
   * Use RTCRtpSender.replaceTrack(null) instead; keep local tracks live for preview.
   */
  _applyMuteToAudioSenderOnly() {
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    const audioTrack =
      this._mutedAudioTrack
      || this.media.localStream?.getAudioTracks?.().find((t) => t.readyState === "live")
      || null;
    if (audioTrack) this._mutedAudioTrack = audioTrack;

    if (pc && typeof pc.getSenders === "function") {
      const sender = pc.getSenders().find((s) => s.track?.kind === "audio")
        || pc.getSenders().find((s) => !s.track && s.dtmf);
      if (sender && typeof sender.replaceTrack === "function") {
        if (this.isMuted || this.isOnHold) {
          if (sender.track) this._mutedAudioTrack = sender.track;
          void sender.replaceTrack(null).catch(() => {});
          return;
        }
        if (this._mutedAudioTrack) {
          void sender.replaceTrack(this._mutedAudioTrack).catch(() => {});
        }
        return;
      }
    }

    // No PC yet — fall back to track.enabled on audio only (never video).
    if (this.media.localStream) {
      for (const track of this.media.localStream.getAudioTracks()) {
        track.enabled = !this.isMuted && !this.isOnHold;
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
    const camWanted = this.localVideoEnabled !== false;
    const pc = this.session?.sessionDescriptionHandler?.peerConnection;
    if (pc) {
      for (const receiver of pc.getReceivers()) {
        if (receiver.track) receiver.track.enabled = !onHold;
      }
      for (const sender of pc.getSenders()) {
        if (!sender.track) continue;
        if (sender.track.kind === "video") {
          sender.track.enabled = !onHold && camWanted;
        }
      }
    }
    if (this.media.localStream) {
      for (const track of this.media.localStream.getVideoTracks()) {
        track.enabled = !onHold && camWanted;
      }
    }
    // Audio mute/hold via replaceTrack — do not flip audio MediaStreamTrack.enabled.
    this._applyMuteToAudioSenderOnly();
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
              try { this._attachRemoteFromSession(this.session); } catch { /* ignore */ }
              this.emit("hold-changed", { onHold: this.isOnHold, pending: false });
              finish(resolve, this.isOnHold);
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
    this.setLocalVideoEnabled(this.localVideoEnabled !== false);
    this.media.emit("local-stream", stream);
    this._attachLocal(stream);
  }

  async switchDevice(kind, deviceId) {
    const result = await this.media.switchDevice(kind, deviceId);
    const mediaKind = String(kind || "").toLowerCase();
    const isVideo = mediaKind === "video" || mediaKind === "videoinput";
    const videoSwitch = result?.videoSwitch;
    if (isVideo && videoSwitch?.nextVideo) {
      const pc = this.session?.sessionDescriptionHandler?.peerConnection;
      const inCall = !!(pc && typeof pc.getSenders === "function");
      if (inCall) {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video")
          || pc.getSenders().find((s) => !s.track);
        if (!sender || typeof sender.replaceTrack !== "function") {
          this.#rollbackVideoDeviceSwitch(videoSwitch);
          throw new Error("Camera switch failed");
        }
        try {
          await sender.replaceTrack(videoSwitch.nextVideo);
        } catch (err) {
          this.#rollbackVideoDeviceSwitch(videoSwitch);
          throw err instanceof Error ? err : new Error("Camera switch failed");
        }
      }
      this.#commitVideoDeviceSwitch(videoSwitch);
    } else if (isVideo) {
      this._attachLocal(this.media.localStream);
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
        this._attachRemoteFromSession(session);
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
    try {
      // Video-only preview — sharing muted mic tracks with <video> freezes PiP on some browsers.
      this._boundLocalEl.srcObject = hasVideo && typeof MediaStream !== "undefined"
        ? new MediaStream([liveVideo[liveVideo.length - 1]])
        : stream;
    } catch {
      this._boundLocalEl.srcObject = stream;
    }
    if (typeof this._boundLocalEl.style !== "undefined") {
      this._boundLocalEl.style.display = hasVideo ? "" : "none";
    }
  }

  _attachRemoteFromSession(session) {
    const sdh = session?.sessionDescriptionHandler;
    if (!sdh) return;
    const applyRemote = () => {
      const remote = sdh.remoteMediaStream;
      if (!remote) return;
      this.emit("remote-stream", remote);
      if (this._boundRemoteEl) this._boundRemoteEl.srcObject = remote;
      if (this._boundRemoteVideoEl) this._boundRemoteVideoEl.srcObject = remote;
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
