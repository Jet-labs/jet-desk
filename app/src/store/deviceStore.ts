/**
 * Device Store — persisted device registry with session tokens.
 *
 * MMKV provides synchronous storage, which keeps startup fast and avoids the
 * async hydration race the old implementation had. Tokens are random strings
 * issued by the daemon and are revocable by removing the device on the PC.
 */

import { create } from 'zustand';
import { createMMKV } from 'react-native-mmkv';

export const storage = createMMKV({ id: 'jetdesk-storage' });

// ─── Types ──────────────────────────────────────────────────────────────────

export interface SavedDevice {
  id: string;
  hostname: string;
  ip: string;
  /** @deprecated PINs are ephemeral and must never be stored. */
  pin?: string;
  certFingerprint: string;
  sessionToken?: string;
  pairingId?: string;
  mac?: string;
  platform?: string;
  daemonVersion?: string;
  lastConnected?: number;
  lastSeenIp?: string;
}

interface DeviceStoreState {
  devices: SavedDevice[];
  activeDeviceId: string | null;

  loadDevices: () => void;
  addDevice: (device: SavedDevice) => void;
  removeDevice: (id: string) => void;
  updateDevice: (id: string, patch: Partial<SavedDevice>) => void;
  migrateDevice: (oldId: string, newId: string, patch?: Partial<SavedDevice>) => void;
  findByFingerprint: (fingerprint: string) => SavedDevice | undefined;
  setActiveDevice: (id: string | null) => void;
  getActiveDevice: () => SavedDevice | undefined;
  storeSessionToken: (deviceId: string, token: string) => void;
  getSessionToken: (deviceId: string) => string | undefined;
  clearSessionToken: (deviceId: string) => void;
  touchDevice: (deviceId: string) => void;
}

// ─── Persistence ────────────────────────────────────────────────────────────

const STORAGE_KEY = 'pc.devices.v2';
const ACTIVE_KEY = 'pc.activeDeviceId';
const CLIENT_ID_KEY = 'client.deviceId';

/**
 * Stable per-install identity sent to the daemon during pairing.
 *
 * The PC certificate fingerprint identifies the server, so it must never be
 * reused as the phone's device id: two phones pairing with the same PC would
 * otherwise collide and revoke each other. This id is not a secret.
 */
export function getClientDeviceId(): string {
  try {
    const existing = storage.getString(CLIENT_ID_KEY);
    if (existing) return existing;
    let random = '';
    for (let i = 0; i < 16; i++) {
      random += Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
    }
    const id = `phone-${Date.now().toString(36)}-${random}`;
    storage.set(CLIENT_ID_KEY, id);
    return id;
  } catch {
    return `phone-${Date.now().toString(36)}`;
  }
}

function normalizeFingerprint(value: string | undefined): string {
  return (value || '').replace(/[^a-f0-9]/gi, '').toLowerCase();
}

function sanitizeDevice(device: SavedDevice): SavedDevice {
  const { pin, ...rest } = device as SavedDevice & { pin?: string };
  return {
    ...rest,
    id: String(device.id || '').slice(0, 300),
    hostname: String(device.hostname || 'Unknown PC').slice(0, 120),
    ip: String(device.ip || '').slice(0, 64),
    certFingerprint: device.certFingerprint || '',
    sessionToken: device.sessionToken ? String(device.sessionToken) : undefined,
    pairingId: device.pairingId ? String(device.pairingId) : undefined,
  };
}

function persistDevices(devices: SavedDevice[]): void {
  try {
    storage.set(STORAGE_KEY, JSON.stringify(devices.map(sanitizeDevice)));
  } catch (error) {
    console.error('[DeviceStore] Failed to persist devices:', error);
  }
}

function loadDevicesFromStorage(): SavedDevice[] {
  try {
    const raw = storage.getString(STORAGE_KEY) || storage.getString('pc.devices');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const devices = parsed
      .filter((d: unknown) => d && typeof d === 'object' && (d as SavedDevice).id)
      .map((d: SavedDevice) => sanitizeDevice(d));
    // Deduplicate by fingerprint where possible; keep the most recent entry.
    const byKey = new Map<string, SavedDevice>();
    for (const device of devices) {
      const key = normalizeFingerprint(device.certFingerprint) || device.id;
      const existing = byKey.get(key);
      if (!existing || (device.lastConnected || 0) >= (existing.lastConnected || 0)) {
        byKey.set(key, device);
      }
    }
    return Array.from(byKey.values());
  } catch (error) {
    console.error('[DeviceStore] Failed to load devices:', error);
    return [];
  }
}

function persistActive(id: string | null): void {
  try {
    if (id) storage.set(ACTIVE_KEY, id);
    else storage.remove(ACTIVE_KEY);
  } catch { /* ignore */ }
}

// ─── Store ──────────────────────────────────────────────────────────────────

export const useDeviceStore = create<DeviceStoreState>((set, get) => ({
  devices: [],
  activeDeviceId: null,

  loadDevices: () => {
    const devices = loadDevicesFromStorage();
    const storedActive = storage.getString(ACTIVE_KEY) || null;
    const activeDeviceId = storedActive && devices.some(d => d.id === storedActive) ? storedActive : null;
    set({ devices, activeDeviceId });
  },

  addDevice: (device: SavedDevice) => {
    const clean = sanitizeDevice(device);
    const { devices } = get();
    const existing = devices.find(d => {
      if (d.id === clean.id) return true;
      const sameFingerprint =
        normalizeFingerprint(d.certFingerprint) &&
        normalizeFingerprint(d.certFingerprint) === normalizeFingerprint(clean.certFingerprint);
      return !!sameFingerprint;
    });

    // Never lose a valid session token just because the pairing screen was
    // opened again for the same PC.
    const merged = sanitizeDevice({
      ...(existing || {}),
      ...clean,
      sessionToken: clean.sessionToken || existing?.sessionToken,
      lastConnected: clean.lastConnected || existing?.lastConnected,
      mac: clean.mac || existing?.mac,
      daemonVersion: clean.daemonVersion || existing?.daemonVersion,
    });

    const filtered = devices.filter(d => {
      if (d.id === clean.id) return false;
      if (existing && d.id === existing.id) return false;
      const sameFingerprint =
        normalizeFingerprint(d.certFingerprint) &&
        normalizeFingerprint(d.certFingerprint) === normalizeFingerprint(clean.certFingerprint);
      return !sameFingerprint;
    });
    const updated = [...filtered, merged];
    persistDevices(updated);
    set({ devices: updated });
  },

  removeDevice: (id: string) => {
    const { devices, activeDeviceId } = get();
    const updated = devices.filter(d => d.id !== id);
    persistDevices(updated);
    const nextActive = activeDeviceId === id ? null : activeDeviceId;
    persistActive(nextActive);
    set({ devices: updated, activeDeviceId: nextActive });
  },

  updateDevice: (id: string, patch: Partial<SavedDevice>) => {
    const { devices } = get();
    const updated = devices.map(d => d.id === id ? sanitizeDevice({ ...d, ...patch }) : d);
    persistDevices(updated);
    set({ devices: updated });
  },

  migrateDevice: (oldId: string, newId: string, patch: Partial<SavedDevice> = {}) => {
    if (!oldId || !newId) return;
    const { devices, activeDeviceId } = get();
    const temp = devices.find(d => d.id === oldId);
    if (!temp) return;
    const existing = devices.find(d => d.id === newId && d.id !== oldId);
    const migrated = sanitizeDevice({
      ...temp,
      ...existing,
      ...patch,
      id: newId,
      sessionToken: patch.sessionToken || existing?.sessionToken || temp.sessionToken,
    });
    const updated = devices.filter(d => d.id !== oldId && d.id !== newId).concat(migrated);
    persistDevices(updated);
    const nextActive = activeDeviceId === oldId ? newId : activeDeviceId;
    persistActive(nextActive);
    set({ devices: updated, activeDeviceId: nextActive });
  },

  findByFingerprint: (fingerprint: string) => {
    const normalized = normalizeFingerprint(fingerprint);
    if (!normalized) return undefined;
    return get().devices.find(d => normalizeFingerprint(d.certFingerprint) === normalized);
  },

  setActiveDevice: (id: string | null) => {
    persistActive(id);
    set({ activeDeviceId: id });
  },

  getActiveDevice: () => {
    const { devices, activeDeviceId } = get();
    return devices.find(d => d.id === activeDeviceId);
  },

  storeSessionToken: (deviceId: string, token: string) => {
    const { devices } = get();
    const updated = devices.map(d =>
      d.id === deviceId ? { ...d, sessionToken: token, lastConnected: Date.now() } : d,
    );
    persistDevices(updated);
    if (get().activeDeviceId === deviceId) persistActive(deviceId);
    set({ devices: updated });
  },

  getSessionToken: (deviceId: string) => {
    return get().devices.find(d => d.id === deviceId)?.sessionToken;
  },

  clearSessionToken: (deviceId: string) => {
    const { devices } = get();
    const updated = devices.map(d =>
      d.id === deviceId ? { ...d, sessionToken: undefined, pairingId: undefined } : d,
    );
    persistDevices(updated);
    set({ devices: updated });
  },

  touchDevice: (deviceId: string) => {
    const { devices } = get();
    const updated = devices.map(d =>
      d.id === deviceId ? { ...d, lastConnected: Date.now() } : d,
    );
    persistDevices(updated);
    set({ devices: updated });
  },
}));
