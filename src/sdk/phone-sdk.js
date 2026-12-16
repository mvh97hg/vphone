import { PhoneCore } from "../core/phone-core.js";
import { installTabLeader, shouldEnableTabLeader } from "./tab-leader.js";
import { normalizeSipPasswordAndType } from "./sip-auth.js";
import {
  normalizePhoneConfig,
  readStorageValue,
  writeStorageValue,
  STORAGE_KEYS
} from "./phone-config.js";

export { installTabLeader, shouldEnableTabLeader } from "./tab-leader.js";
export {
  normalizeSipPasswordAndType,
  prepareSipPasswordForStorage,
  computeHa1,
  sipAuthorizationOptions
} from "./sip-auth.js";
export {
  normalizePhoneConfig,
  compactPhoneConfig,
  PHONE_CONFIG_DEFAULTS,
  PHONE_UI_FRAME_SIZE,
  getConfigValue,
  readStorageValue,
  writeStorageValue
} from "./phone-config.js";

/** Prefix for OS-encrypted secrets persisted in localStorage (Electron safeStorage). */
export const SECRET_STORAGE_PREFIX = "vphone:safe:";

function desktopSecretApi() {
  if (typeof window === "undefined") return null;
  const api = window.VPhoneDesktop;
  if (!api || typeof api.encryptSecret !== "function" || typeof api.decryptSecret !== "function") {
    return null;
  }
  return api;
}

export function isEncryptedSecret(value) {
  return typeof value === "string" && value.startsWith(SECRET_STORAGE_PREFIX);
}

async function isSecretStorageAvailable() {
  const api = desktopSecretApi();
  if (!api) return false;
  try {
    if (typeof api.isSecretStorageAvailable === "function") {
      return !!(await api.isSecretStorageAvailable());
    }
    return true;
  } catch {
    return false;
  }
}

/** Decrypt or migrate a stored SipPassword value. Plaintext is re-encrypted on Electron when possible. */
export async function resolveStoredSipPassword(raw) {
  if (raw == null) return "";
  const value = String(raw);
  if (!value) return "";

  if (!isEncryptedSecret(value)) {
    if (await isSecretStorageAvailable()) {
      try {
        await persistSipPassword(value);
      } catch {
        // Keep using plaintext if migration fails.
      }
    }
    return value;
  }

  const api = desktopSecretApi();
  if (!api) return "";
  try {
    return String(await api.decryptSecret(value.slice(SECRET_STORAGE_PREFIX.length)) ?? "");
  } catch {
    return "";
  }
}

/**
 * Persist Password when Electron is available.
 * Prefer OS safeStorage; if encryption is unavailable, keep a desktop localStorage
 * fallback so restarts still restore the account (web embed never stores secrets).
 */
export async function persistSipPassword(plain) {
  if (typeof window === "undefined" || !window.localStorage) return false;
  const value = String(plain ?? "");
  const desktop = !!desktopSecretApi();

  if (!value) {
    writeStorageValue("Password", "");
    return desktop;
  }

  if (await isSecretStorageAvailable()) {
    const api = desktopSecretApi();
    const cipher = await api.encryptSecret(value);
    writeStorageValue("Password", `${SECRET_STORAGE_PREFIX}${cipher}`);
    return true;
  }

  if (desktop) {
    // Encryption unavailable (rare) — still persist so Electron restarts keep working.
    writeStorageValue("Password", value);
    return true;
  }

  // Web embed: memory only.
  return false;
}

/** SIP provisioning keys — host/memory owned on web; not reloaded from localStorage. */
const WEB_MEMORY_ONLY_KEYS = new Set([
  "Password",
  "PasswordType",
  "Username",
  "Server",
  "Port",
  "Domain",
  "ServerPath",
  "profileName"
]);

function configFromStorage() {
  if (typeof window === "undefined" || !window.localStorage) return {};
  const electron = !!desktopSecretApi();
  const config = {};
  for (const key of STORAGE_KEYS) {
    const value = readStorageValue(key);
    if (!value) continue;
    // Never feed ciphertext into SIP auth; hydrateSecrets() decrypts first.
    if (key === "Password") continue;
    if (!electron && WEB_MEMORY_ONLY_KEYS.has(key)) continue;
    config[key] = value;
  }
  return config;
}

/** Host config wins only when it provides a non-empty value; else keep storage. */
function mergeHostAndStorageConfig(hostConfig = {}) {
  const stored = configFromStorage();
  const host = hostConfig && typeof hostConfig === "object" ? { ...hostConfig } : {};
  const merged = { ...stored, ...host };
  if (desktopSecretApi()) {
    for (const key of STORAGE_KEYS) {
      if (key === "Password") continue;
      const fromStore = stored[key];
      const fromHost = host[key];
      const hostEmpty = fromHost === undefined || fromHost === null || String(fromHost).trim() === "";
      if (fromStore && hostEmpty) merged[key] = fromStore;
    }
  }
  return normalizePhoneConfig(merged);
}

export class PhoneSDK {
  constructor(config = {}, deps = {}) {
    const mergedConfig = mergeHostAndStorageConfig(config || {});
    if (isEncryptedSecret(mergedConfig.Password)) delete mergedConfig.Password;
    this.core = deps.core || new PhoneCore(mergedConfig, deps);
    this._tabLeaderController = null;
    // Multi-tab leader: one SIP REGISTER; followers proxy answer/hangup via BroadcastChannel.
    if (deps.tabLeader !== false && shouldEnableTabLeader(mergedConfig)) {
      this._tabLeaderController = installTabLeader(this, {
        config: mergedConfig,
        ...(deps.tabLeaderOptions || {})
      });
    }
  }

  /** @returns {{ tabId: string, getRole: Function, isLeader: Function, destroy: Function } | null} */
  getTabLeader() {
    return this._tabLeaderController || null;
  }

  /**
   * Normalize in-memory Password for register().
   * Electron may also load OS-encrypted storage; web embed never reads Password from localStorage.
   */
  async hydrateSecrets() {
    const configValue = this.core?.config?.Password;
    const configPassword = configValue && !isEncryptedSecret(configValue) ? String(configValue) : "";
    let storageValue = "";
    let storedType = null;
    // Electron: load vaulted/plaintext Password from localStorage when memory is empty.
    if (!configPassword && desktopSecretApi()) {
      const raw = readStorageValue("Password") || null;
      storageValue = raw ? await resolveStoredSipPassword(raw) : "";
      storedType = readStorageValue("PasswordType") || null;
    }
    const fromConfig = !!configPassword;
    const password = configPassword || storageValue || "";
    const type = fromConfig
      ? (this.core?.config?.PasswordType || "")
      : (storedType || this.core?.config?.PasswordType || "");
    const auth = normalizeSipPasswordAndType(password, type);
    // Legacy auto-HA1 used SIP Domain as realm; Asterisk challenges with realm="asterisk".
    // Drop stored HA1 so the user re-enters plaintext (SIP.js hashes with the challenge realm).
    if (auth.password && auth.type === "ha1") {
      await this.clearStoredSipPassword();
      this.core.emit?.("credentials-invalid", {
        reason: "ha1-migration",
        error: "401 Unauthorized — re-enter SIP password"
      });
      return "";
    }
    if (auth.password) {
      this.configure({ Password: auth.password, PasswordType: auth.type });
      if (await isSecretStorageAvailable()) {
        try {
          await persistSipPassword(auth.password);
          // Default is plaintext — only persist PasswordType when explicitly HA1.
          writeStorageValue(
            "PasswordType",
            auth.type === "ha1" ? "ha1" : "",
          );
        } catch {
          // Non-fatal: in-memory password is enough for this session.
        }
      }
    }
    return auth.password;
  }

  on(eventName, handler) {
    return this.core.on(eventName, handler);
  }

  off(eventName, handler) {
    return this.core.off(eventName, handler);
  }

  configure(config = {}) {
    return this.core.configure?.(config);
  }

  bindAudioElements(elements) {
    return this.core.bindAudioElements?.(elements);
  }

  emitRegistrationChanged(state) {
    return this.core.emit?.("registration-changed", state);
  }

  /** Drop vaulted SIP password (stale HA1 / failed Digest). Account fields stay in localStorage. */
  async clearStoredSipPassword() {
    // Keep PasswordType unset (= plaintext default). Do not write userData/config.json.
    this.configure({ Password: "", PasswordType: "" });
    writeStorageValue("Password", "");
    writeStorageValue("PasswordType", "");
    try {
      this.core?._disposeUserAgent?.();
    } catch {
      // ignore
    }
    try {
      await persistSipPassword("");
    } catch {
      // ignore
    }
  }

  async register() {
    try {
      return await this.core.register();
    } catch (err) {
      const formatted = this.core?._formatRegisterError?.(err)
        || String(err?.message || err || "");
      // Digest rejected — vault may hold Domain-hashed HA1 treated as plain, or a typo.
      // Always clear so the password field cannot silently re-save the bad secret.
      if (/^401\b|authentication loop|cannot authenticate/i.test(formatted)) {
        await this.clearStoredSipPassword();
        const error = "401 Unauthorized — re-enter SIP password";
        this.core._lastRegisterError = error;
        this.core.emit?.("registration-changed", this.core._registrationStatusPayload?.({
          online: false,
          user: this.core?.config?.Username || "",
          error
        }) || {
          online: false,
          status: "register-failed",
          reason: "failure",
          user: this.core?.config?.Username || "",
          error
        });
        this.core.emit?.("credentials-invalid", { reason: "digest-rejected", error });
        throw new Error(error);
      }
      throw err;
    }
  }

  unregister() {
    return this.core.unregister();
  }

  call(number, options) {
    return this.core.call(number, options);
  }

  answer(options) {
    return this.core.answer(options);
  }

  reject(options) {
    return this.core.reject(options);
  }

  hangup() {
    return this.core.hangup();
  }

  mute(forceMuted) {
    return this.core.mute(forceMuted);
  }

  unmute() {
    return this.core.unmute();
  }

  toggleMute() {
    return this.core.toggleMute();
  }

  isMuted() {
    return !!this.core.isMuted;
  }

  isOnHold() {
    return !!this.core.isOnHold;
  }

  hold() {
    return this.core.hold();
  }

  resume() {
    return this.core.resume();
  }

  warmMedia(constraints) {
    return this.core.warmMedia?.(constraints);
  }

  async ensureMediaAccess(constraints) {
    const ensure = this.core?.media?.ensureMediaAccess;
    if (typeof ensure !== "function") {
      const err = new Error("Media devices unavailable");
      err.name = "NotAllowedError";
      throw err;
    }
    return ensure.call(this.core.media, constraints);
  }

  sendDTMF(digits, options) {
    return this.core.sendDTMF(digits, options);
  }

  switchDevice(kind, deviceId, options) {
    return this.core.switchDevice(kind, deviceId, options);
  }

  toggleRegistration() {
    return this.core.toggleRegistration();
  }

  getRegistrationState() {
    return this.core.getRegistrationState();
  }

  listDevices() {
    return this.core.listDevices();
  }

  reconnect(options) {
    return this.core.reconnect(options);
  }

  transfer(target) {
    return this.core.transfer(target);
  }

  conference(target) {
    return this.core.conference(target);
  }
}
