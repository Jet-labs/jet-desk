import QRCode from 'qrcode';
import crypto from 'crypto';
import os from 'os';
import fs from 'fs';
import { config, KEY_FILE } from '../config/index.js';
import { getLocalIp } from './tls.js';

// ─── Pairing payload (encoded in QR code) ────────────────────────────────────

export interface QrPayload {
  ip: string;
  wsPort: number;
  httpPort: number;
  fingerprint: string;
  hostname: string;
  pin: string;
  pairingId: string;
  v: number;
}

// ─── Pairing sessions ────────────────────────────────────────────────────────

type SessionKind = 'connection' | 'invite';

interface PairingSession {
  nonce: string;
  fingerprint: string;
  kind: SessionKind;
  pinHash: string | null;
  createdAt: number;
  expiresAt: number;
  attempts: number;
  used: boolean;
}

const SESSION_TTL_MS = 5 * 60 * 1000;
const MAX_PIN_ATTEMPTS = 5;
const MAX_PAIRING_ATTEMPTS_PER_IP = 12;

let activeSessions = new Map<string, PairingSession>();
const ipAttempts = new Map<string, { count: number; resetAt: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [nonce, session] of activeSessions) {
    if (now > session.expiresAt || session.used) activeSessions.delete(nonce);
  }
  for (const [ip, entry] of ipAttempts) {
    if (now > entry.resetAt) ipAttempts.delete(ip);
  }
}, 60_000).unref?.();

function hashPin(pin: string): string {
  return crypto.createHash('sha256').update(`jetdesk:pin:${pin}`).digest('hex');
}

function fingerprintsMatch(a: string, b: string): boolean {
  const normalize = (value: string) => value.replace(/[^a-f0-9]/gi, '').toLowerCase();
  const left = normalize(a || '');
  const right = normalize(b || '');
  if (!left || !right) return false;
  return left === right;
}

// ─── Session management ───────────────────────────────────────────────────────

export function createConnectionSession(fingerprint: string): PairingSession {
  const nonce = crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  const session: PairingSession = {
    nonce,
    fingerprint,
    kind: 'connection',
    pinHash: null,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    attempts: 0,
    used: false,
  };
  activeSessions.set(nonce, session);
  return session;
}

/** Backwards-compatible alias used by the TLS server. */
export function createPairingSession(fingerprint: string): PairingSession {
  return createConnectionSession(fingerprint);
}

export function createPairingInvite(fingerprint: string): { session: PairingSession; pin: string } {
  const nonce = crypto.randomBytes(16).toString('hex');
  const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const now = Date.now();
  const session: PairingSession = {
    nonce,
    fingerprint,
    kind: 'invite',
    pinHash: hashPin(pin),
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    attempts: 0,
    used: false,
  };
  activeSessions.set(nonce, session);
  return { session, pin };
}

/** Peek without consuming. Sessions are consumed only after a successful pairing. */
export function getPairingSession(nonce: string): PairingSession | null {
  const session = activeSessions.get(nonce);
  if (!session) return null;
  if (session.used || Date.now() > session.expiresAt) {
    activeSessions.delete(nonce);
    return null;
  }
  return session;
}

export function consumePairingSession(nonce: string): PairingSession | null {
  const session = getPairingSession(nonce);
  if (!session) return null;
  session.used = true;
  activeSessions.delete(nonce);
  return session;
}

// ─── QR code generation ───────────────────────────────────────────────────────

export async function generateQrCode(fingerprint: string): Promise<{ qr: string; pin: string; payload: QrPayload }> {
  const { session, pin } = createPairingInvite(fingerprint);
  const ip = getLocalIp();

  const payload: QrPayload = {
    ip,
    wsPort: config.get('wsPort'),
    httpPort: config.get('httpPort'),
    fingerprint,
    hostname: os.hostname(),
    pin,
    pairingId: session.nonce,
    v: 1,
  };

  // Deep-link format. The scanner also accepts the raw JSON for older codes.
  const qrString = `jetdesk://pair?data=${encodeURIComponent(JSON.stringify(payload))}`;
  const qr = await QRCode.toDataURL(qrString, {
    errorCorrectionLevel: 'H',
    width: 320,
    margin: 2,
  });

  // Keep the legacy global PIN in sync for manual entry on the phone.
  config.set('currentPin', pin);
  config.set('pinExpiresAt', session.expiresAt);

  return { qr, pin, payload };
}

// ─── Verify incoming pairing request ─────────────────────────────────────────

export interface PairingResult {
  success: boolean;
  reason?: string;
  sessionToken?: string;
  retryAfterMs?: number;
}

export interface PairingRequest {
  deviceId: string;
  deviceName: string;
  pin: string;
  nonce: string;
  pairingId?: string;
  fingerprint: string;
  remoteIp: string;
  platform?: string;
  appVersion?: string;
}

export function verifyPairing(opts: PairingRequest): PairingResult {
  const now = Date.now();
  const ipEntry = ipAttempts.get(opts.remoteIp);
  if (ipEntry && now < ipEntry.resetAt && ipEntry.count >= MAX_PAIRING_ATTEMPTS_PER_IP) {
    return {
      success: false,
      reason: 'Too many pairing attempts. Wait a few minutes and try again.',
      retryAfterMs: ipEntry.resetAt - now,
    };
  }

  const recordFailure = (reason: string): PairingResult => {
    const entry = ipAttempts.get(opts.remoteIp) || { count: 0, resetAt: now + 5 * 60 * 1000 };
    entry.count++;
    ipAttempts.set(opts.remoteIp, entry);
    return { success: false, reason };
  };

  // A connection session proves this socket received our TLS challenge.
  const connectionSession = getPairingSession(opts.nonce);
  if (!connectionSession || connectionSession.kind !== 'connection') {
    return recordFailure('Invalid or expired pairing session');
  }
  if (!fingerprintsMatch(connectionSession.fingerprint, opts.fingerprint)) {
    return recordFailure('Certificate fingerprint mismatch');
  }

  // Prefer the invite nonce from the QR code. Manual PIN entry falls back to
  // the legacy global PIN (still shown on the console pairing page).
  const invite = opts.pairingId ? getPairingSession(opts.pairingId) : null;
  if (opts.pairingId && (!invite || invite.kind !== 'invite')) {
    return recordFailure('Pairing code expired. Generate a new one on the PC.');
  }

  let pinOk = false;
  if (invite) {
    if (!fingerprintsMatch(invite.fingerprint, opts.fingerprint)) {
      return recordFailure('Certificate fingerprint mismatch');
    }
    invite.attempts++;
    pinOk = !!invite.pinHash && crypto.timingSafeEqual(
      Buffer.from(invite.pinHash),
      Buffer.from(hashPin(opts.pin)),
    );
    if (!pinOk) {
      const remaining = MAX_PIN_ATTEMPTS - invite.attempts;
      if (remaining <= 0) {
        invite.used = true;
        activeSessions.delete(invite.nonce);
        return recordFailure('Too many incorrect PIN attempts. Generate a new code.');
      }
      return recordFailure(`Incorrect PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`);
    }
  } else {
    pinOk = config.validatePin(opts.pin);
    if (!pinOk) return recordFailure('Incorrect PIN. Enter the 6-digit code shown on the PC.');
  }

  if (!pinOk) return recordFailure('Incorrect PIN');

  // Success: consume the invite and invalidate the legacy PIN.
  if (invite) {
    invite.used = true;
    activeSessions.delete(invite.nonce);
  }
  ipAttempts.delete(opts.remoteIp);
  config.invalidatePin();

  // Rotate the per-device session token on every pairing.
  const { token, tokenHash } = createSessionTokenHash();

  // Manual pairing uses a temporary `ip:...` id until the certificate is
  // known. Remove only those temporary leftovers for this PC; the certificate
  // fingerprint identifies the PC, not the phone. Removing every device with
  // the same fingerprint would unpair every other phone whenever a new one
  // pairs.
  for (const existing of config.get('pairedDevices')) {
    if (
      existing.deviceId !== opts.deviceId &&
      existing.deviceId.startsWith('ip:') &&
      fingerprintsMatch(existing.certFingerprint, opts.fingerprint)
    ) {
      config.removePairedDevice(existing.deviceId);
    }
  }

  config.addPairedDevice({
    deviceId: opts.deviceId,
    deviceName: opts.deviceName,
    pairedAt: now,
    lastSeen: now,
    certFingerprint: opts.fingerprint,
    tokenHash,
    lastIp: opts.remoteIp,
    platform: opts.platform,
    appVersion: opts.appVersion,
  });

  return { success: true, sessionToken: token };
}

// ─── Session tokens (random + hashed at rest) ────────────────────────────────

function createSessionTokenHash(): { token: string; tokenHash: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  return { token, tokenHash };
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

/**
 * Validate a session token.
 *
 * New tokens are random and only their SHA-256 hash is stored in config. This
 * makes per-device revocation meaningful: removing a paired device instantly
 * invalidates its token.
 *
 * Devices paired by older builds are still validated with the previous
 * key-derived HMAC until they re-pair.
 */
export function validateSessionToken(token: string): string | null {
  if (!token || typeof token !== 'string') return null;

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  for (const device of config.get('pairedDevices')) {
    if (device.tokenHash && safeEqualHex(device.tokenHash, tokenHash)) {
      return device.deviceId;
    }
  }

  // Legacy compatibility. Deliberately slow path; only used until re-pairing.
  for (const device of config.get('pairedDevices')) {
    if (device.tokenHash) continue;
    const expected = crypto
      .createHmac('sha256', getStableSecret())
      .update(`jetdesk:session:${device.deviceId}`)
      .digest('hex');
    if (expected.length === token.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token))) {
      console.warn(`[Pairing] Legacy token accepted for ${device.deviceName}. Re-pair to migrate.`);
      return device.deviceId;
    }
  }

  return null;
}

export function revokeSessionToken(token: string): void {
  const deviceId = validateSessionToken(token);
  if (!deviceId) return;
  config.updatePairedDevice(deviceId, { tokenHash: undefined });
}

/**
 * Derive a stable secret from the TLS private key. Used only for legacy token
 * validation; new tokens are random.
 */
function getStableSecret(): string {
  try {
    const keyData = fs.readFileSync(KEY_FILE, 'utf-8');
    return crypto.createHash('sha256').update(keyData).digest('hex');
  } catch {
    console.warn('[Pairing] Could not read TLS key for legacy token validation');
    return crypto.createHash('sha256').update('jetdesk-fallback').digest('hex');
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function resetPairingAttempts(remoteIp: string): void {
  ipAttempts.delete(remoteIp);
}

export function getPairingStats(): { activeSessions: number; ipsWithAttempts: number } {
  return { activeSessions: activeSessions.size, ipsWithAttempts: ipAttempts.size };
}
