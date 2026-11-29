import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

// ─── Config schema ────────────────────────────────────────────────────────────

export interface PairedDevice {
  deviceId: string;
  deviceName: string;
  pairedAt: number;
  lastSeen: number;
  certFingerprint: string;
  /** SHA-256 of the random session token. Legacy devices may not have this. */
  tokenHash?: string;
  lastIp?: string;
  platform?: string;
  appVersion?: string;
}

export interface CustomRemoteButton {
  id: string;
  label: string;
  action: string;
  payload: Record<string, any>;
  size?: '1x1' | '2x1' | '1x2' | '2x2';
  color?: string;
  icon?: string;
}

export interface CustomRemoteConfig {
  id: string;
  name: string;
  icon: string;
  columns: number;
  enabled: boolean;
  buttons: CustomRemoteButton[];
  createdAt: number;
  updatedAt: number;
}

export interface DaemonConfig {
  configVersion: number;

  // Network
  wsPort: number;
  httpPort: number;
  daemonVersion: string;
  lastHostname: string;
  lastLocalIp: string;

  // Pairing / devices
  pairedDevices: PairedDevice[];
  certPath: string;
  keyPath: string;
  /** Legacy global PIN. New pairings are bound to a pairing session. */
  currentPin: string | null;
  pinExpiresAt: number | null;

  // Screen capture
  screenCaptureFps: number;
  screenCaptureQuality: number;
  screenCaptureScale: number;

  // Runtime
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  autoStartOnBoot: boolean;
  autoRestartOnCrash: boolean;
  openConsoleOnStart: boolean;
  allowLanConsole: boolean;
  consoleToken: string;
  clipboardSync: boolean;
  clipboardPollMs: number;
  telemetryIntervalMs: number;
  inputRateLimitPerSecond: number;

  // Terminal
  allowedShellCommands: string[];
  allowCustomShellCommands: boolean;

  // Remotes
  customRemotes: CustomRemoteConfig[];
}

// ─── Paths ────────────────────────────────────────────────────────────────────

const CONFIG_DIR = path.join(os.homedir(), '.jetdesk');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const CONFIG_BACKUP = path.join(CONFIG_DIR, 'config.backup.json');
const CERT_FILE = path.join(CONFIG_DIR, 'server.crt');
const KEY_FILE = path.join(CONFIG_DIR, 'server.key');
const LOG_DIR = path.join(CONFIG_DIR, 'logs');

export const CONFIG_FILES = {
  dir: CONFIG_DIR,
  config: CONFIG_FILE,
  backup: CONFIG_BACKUP,
  cert: CERT_FILE,
  key: KEY_FILE,
  logs: LOG_DIR,
} as const;

// ─── Defaults ─────────────────────────────────────────────────────────────────

function makeConsoleToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

const DEFAULTS: DaemonConfig = {
  configVersion: 2,

  wsPort: 57423,
  httpPort: 57424,
  daemonVersion: '1.1.0',
  lastHostname: '',
  lastLocalIp: '',

  pairedDevices: [],
  certPath: CERT_FILE,
  keyPath: KEY_FILE,
  currentPin: null,
  pinExpiresAt: null,

  screenCaptureFps: 15,
  screenCaptureQuality: 60,
  screenCaptureScale: 0.5,

  logLevel: 'info',
  autoStartOnBoot: true,
  autoRestartOnCrash: true,
  openConsoleOnStart: false,
  allowLanConsole: false,
  consoleToken: '',
  clipboardSync: true,
  clipboardPollMs: 1000,
  telemetryIntervalMs: 2000,
  inputRateLimitPerSecond: 400,

  allowedShellCommands: [],
  allowCustomShellCommands: true,

  customRemotes: [],
};

// ─── Config manager ───────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

class ConfigManager {
  private data: DaemonConfig;
  private loadedFromDisk = false;
  private dirty = false;

  constructor() {
    this.data = this.load();
    this.ensureRuntimeSecrets();
    // Avoid rewriting config.json from the watchdog process on every launch.
    // Unconditional writes raced the daemon and could overwrite fresh changes.
    if (this.dirty || !this.loadedFromDisk) this.persist();
  }

  private load(): DaemonConfig {
    try {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
      fs.mkdirSync(LOG_DIR, { recursive: true });

      let raw: string | null = null;
      if (fs.existsSync(CONFIG_FILE)) raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
      else if (fs.existsSync(CONFIG_BACKUP)) raw = fs.readFileSync(CONFIG_BACKUP, 'utf-8');

      // Notepad and PowerShell often save UTF-8 with a BOM. JSON.parse rejects
      // it, which previously caused a silent reset to defaults (and auto-start
      // being re-enabled). Strip it before parsing.
      if (raw) raw = raw.replace(/^\uFEFF/, '');

      if (!raw) {
        this.dirty = true;
        return { ...DEFAULTS, consoleToken: makeConsoleToken() };
      }

      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) throw new Error('Config root must be an object');

      this.loadedFromDisk = true;
      if ((parsed as any).configVersion !== 2) this.dirty = true;
      if ((parsed as any).daemonVersion !== DEFAULTS.daemonVersion) this.dirty = true;
      const merged = { ...DEFAULTS, ...parsed } as DaemonConfig;

      // ── Migrations ────────────────────────────────────────────────────────
      merged.configVersion = 2;
      // The build owns the reported version, not a stale config file.
      merged.daemonVersion = DEFAULTS.daemonVersion;
      merged.lastHostname = merged.lastHostname || os.hostname();
      if (!Array.isArray(merged.pairedDevices)) merged.pairedDevices = [];
      if (!Array.isArray(merged.customRemotes)) merged.customRemotes = [];
      if (!Array.isArray(merged.allowedShellCommands)) merged.allowedShellCommands = [];
      for (const device of merged.pairedDevices) {
        if (device && typeof device.tokenHash !== 'string') delete (device as any).tokenHash;
      }

      // Clamp values written by older builds or the console.
      merged.screenCaptureFps = clampNumber(merged.screenCaptureFps, 1, 30, 15);
      merged.screenCaptureQuality = clampNumber(merged.screenCaptureQuality, 10, 95, 60);
      merged.screenCaptureScale = clampNumber(merged.screenCaptureScale, 0.2, 1, 0.5);
      merged.clipboardPollMs = clampNumber(merged.clipboardPollMs, 250, 10_000, 1000);
      merged.telemetryIntervalMs = clampNumber(merged.telemetryIntervalMs, 500, 30_000, 2000);
      merged.inputRateLimitPerSecond = clampNumber(merged.inputRateLimitPerSecond, 60, 2000, 400);

      return merged;
    } catch (error) {
      console.error('[Config] Failed to load config, using defaults:', error);
      this.dirty = true;
      return { ...DEFAULTS, consoleToken: makeConsoleToken() };
    }
  }

  private ensureRuntimeSecrets(): void {
    if (!this.data.consoleToken || this.data.consoleToken.length < 32) {
      this.data.consoleToken = makeConsoleToken();
      this.dirty = true;
      console.log('[Config] Generated a new local console token');
    }
    this.data.lastHostname = os.hostname();
  }

  private persist(): void {
    try {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
      const json = JSON.stringify(this.data, null, 2);
      const tmp = `${CONFIG_FILE}.tmp`;
      fs.writeFileSync(tmp, json, { mode: 0o600 });
      if (fs.existsSync(CONFIG_FILE)) {
        try { fs.copyFileSync(CONFIG_FILE, CONFIG_BACKUP); } catch { /* best effort */ }
      }
      fs.renameSync(tmp, CONFIG_FILE);
    } catch (error) {
      console.error('[Config] Failed to save config:', error);
    }
  }

  get<K extends keyof DaemonConfig>(key: K): DaemonConfig[K] {
    return this.data[key];
  }

  set<K extends keyof DaemonConfig>(key: K, value: DaemonConfig[K]): void {
    this.data[key] = value;
    this.persist();
  }

  update(patch: Partial<DaemonConfig>): void {
    this.data = { ...this.data, ...patch };
    this.persist();
  }

  /** Persist the in-memory host metadata after a successful startup. */
  persistRuntimeMetadata(ip?: string): void {
    if (this.data.lastHostname !== os.hostname() || (ip && this.data.lastLocalIp !== ip)) {
      this.data.lastHostname = os.hostname();
      if (ip) this.data.lastLocalIp = ip;
      this.persist();
    }
  }

  getAll(): Readonly<DaemonConfig> {
    return this.data;
  }

  getPublicSettings() {
    const d = this.data;
    return {
      screenCaptureFps: d.screenCaptureFps,
      screenCaptureQuality: d.screenCaptureQuality,
      screenCaptureScale: d.screenCaptureScale,
      logLevel: d.logLevel,
      autoStartOnBoot: d.autoStartOnBoot,
      autoRestartOnCrash: d.autoRestartOnCrash,
      openConsoleOnStart: d.openConsoleOnStart,
      allowLanConsole: d.allowLanConsole,
      clipboardSync: d.clipboardSync,
      clipboardPollMs: d.clipboardPollMs,
      telemetryIntervalMs: d.telemetryIntervalMs,
      inputRateLimitPerSecond: d.inputRateLimitPerSecond,
      allowedShellCommands: d.allowedShellCommands,
      allowCustomShellCommands: d.allowCustomShellCommands,
    };
  }

  // ── Device whitelist ──────────────────────────────────────────────────────

  addPairedDevice(device: PairedDevice): void {
    const index = this.data.pairedDevices.findIndex(d => d.deviceId === device.deviceId);
    if (index >= 0) this.data.pairedDevices[index] = { ...this.data.pairedDevices[index], ...device };
    else this.data.pairedDevices.push(device);
    this.persist();
  }

  updatePairedDevice(deviceId: string, patch: Partial<PairedDevice>): void {
    const index = this.data.pairedDevices.findIndex(d => d.deviceId === deviceId);
    if (index < 0) return;
    this.data.pairedDevices[index] = { ...this.data.pairedDevices[index], ...patch };
    this.persist();
  }

  removePairedDevice(deviceId: string): void {
    this.data.pairedDevices = this.data.pairedDevices.filter(d => d.deviceId !== deviceId);
    this.persist();
  }

  getPairedDevice(deviceId: string): PairedDevice | undefined {
    return this.data.pairedDevices.find(d => d.deviceId === deviceId);
  }

  findPairedDeviceByTokenHash(tokenHash: string): PairedDevice | undefined {
    return this.data.pairedDevices.find(d => d.tokenHash === tokenHash);
  }

  isPaired(deviceId: string): boolean {
    return !!this.getPairedDevice(deviceId);
  }

  updateLastSeen(deviceId: string, ip?: string): void {
    const device = this.getPairedDevice(deviceId);
    if (!device) return;
    device.lastSeen = Date.now();
    if (ip) device.lastIp = ip;
    this.persist();
  }

  // ── PIN management (legacy + manual pairing) ────────────────────────────

  generatePin(ttlMs = 5 * 60 * 1000): string {
    const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    this.data.currentPin = pin;
    this.data.pinExpiresAt = Date.now() + ttlMs;
    this.persist();
    return pin;
  }

  validatePin(pin: string): boolean {
    if (!this.data.currentPin || !this.data.pinExpiresAt) return false;
    if (Date.now() > this.data.pinExpiresAt) {
      this.invalidatePin();
      return false;
    }
    if (typeof pin !== 'string' || pin.length !== this.data.currentPin.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(this.data.currentPin), Buffer.from(pin));
    } catch {
      return false;
    }
  }

  invalidatePin(): void {
    this.data.currentPin = null;
    this.data.pinExpiresAt = null;
    this.persist();
  }

  // ── Custom remotes ────────────────────────────────────────────────────────

  addCustomRemote(remote: CustomRemoteConfig): void {
    this.data.customRemotes.push(remote);
    this.persist();
  }

  updateCustomRemote(id: string, updates: Partial<CustomRemoteConfig>): void {
    const idx = this.data.customRemotes.findIndex(r => r.id === id);
    if (idx < 0) return;
    this.data.customRemotes[idx] = { ...this.data.customRemotes[idx], ...updates, updatedAt: Date.now() };
    this.persist();
  }

  removeCustomRemote(id: string): void {
    this.data.customRemotes = this.data.customRemotes.filter(r => r.id !== id);
    this.persist();
  }

  getCustomRemote(id: string): CustomRemoteConfig | undefined {
    return this.data.customRemotes.find(r => r.id === id);
  }

  listCustomRemotes(): CustomRemoteConfig[] {
    return this.data.customRemotes;
  }

  wasLoadedFromDisk(): boolean {
    return this.loadedFromDisk;
  }
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export const config = new ConfigManager();
export { CONFIG_DIR, CERT_FILE, KEY_FILE, LOG_DIR, CONFIG_FILE };
