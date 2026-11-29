import { TLSSocket } from 'tls';
import { config } from '../config/index.js';
import { validateSessionToken } from './pairing.js';

// ─── Auth state per connection ────────────────────────────────────────────────

export type AuthState = 'pending' | 'pairing' | 'authenticated';

export interface ConnectionContext {
  socket: TLSSocket;
  id: string;
  deviceId: string | null;
  deviceName: string | null;
  authState: AuthState;
  sessionToken: string | null;
  remoteIp: string;
  connectedAt: number;
  lastActivityAt: number;
  seq: number;

  // Client metadata (optional for backwards compatibility).
  clientPlatform?: string;
  clientVersion?: string;
  clientName?: string;
  helloAt?: number;

  // Token-bucket rate limiting per socket, not per IP. Multiple devices can sit
  // behind the same NAT address and must not starve each other.
  tokens: number;
  lastTokenRefillAt: number;
}

const connections = new Map<string, ConnectionContext>();
let connCounter = 0;

// ─── Create a new connection context ─────────────────────────────────────────

export function createConnection(socket: TLSSocket, remoteIp: string): ConnectionContext {
  const id = `conn_${++connCounter}_${Date.now()}`;
  const now = Date.now();
  const ctx: ConnectionContext = {
    socket,
    id,
    deviceId: null,
    deviceName: null,
    authState: 'pending',
    sessionToken: null,
    remoteIp,
    connectedAt: now,
    lastActivityAt: now,
    seq: 0,
    tokens: 120,
    lastTokenRefillAt: now,
  };
  connections.set(id, ctx);
  console.log(`[Auth] New connection ${id} from ${remoteIp}`);
  return ctx;
}

export function removeConnection(id: string): void {
  connections.delete(id);
}

export function getConnections(): Map<string, ConnectionContext> {
  return connections;
}

/** Immediately terminate every live socket belonging to a revoked device. */
export function disconnectDevice(deviceId: string): void {
  for (const ctx of connections.values()) {
    if (ctx.deviceId !== deviceId) continue;
    ctx.authState = 'pending';
    try { ctx.socket.destroy(); } catch { /* ignore */ }
  }
}

export function getAuthenticatedConnections(): ConnectionContext[] {
  return Array.from(connections.values()).filter(c => c.authState === 'authenticated');
}

export function getConnectionsSummary() {
  return Array.from(connections.values()).map(ctx => ({
    id: ctx.id,
    deviceId: ctx.deviceId,
    deviceName: ctx.deviceName,
    authState: ctx.authState,
    remoteIp: ctx.remoteIp,
    connectedAt: ctx.connectedAt,
    lastActivityAt: ctx.lastActivityAt,
    clientPlatform: ctx.clientPlatform,
    clientVersion: ctx.clientVersion,
  }));
}

// ─── Authenticate with session token (reconnect) ──────────────────────────────

export function authenticateWithToken(ctx: ConnectionContext, token: string): boolean {
  const deviceId = validateSessionToken(token);
  if (!deviceId) return false;
  if (!config.isPaired(deviceId)) return false;

  ctx.authState = 'authenticated';
  ctx.sessionToken = token;
  ctx.deviceId = deviceId;

  const device = config.getPairedDevice(deviceId);
  ctx.deviceName = device?.deviceName ?? 'Unknown';

  config.updateLastSeen(deviceId, ctx.remoteIp);
  console.log(`[Auth] Device "${ctx.deviceName}" re-authenticated via token`);
  return true;
}

// ─── Authenticate after successful pairing ────────────────────────────────────

export function authenticateAfterPairing(
  ctx: ConnectionContext,
  deviceId: string,
  deviceName: string,
  sessionToken: string,
): void {
  ctx.authState = 'authenticated';
  ctx.deviceId = deviceId;
  ctx.deviceName = deviceName;
  ctx.sessionToken = sessionToken;
  config.updateLastSeen(deviceId, ctx.remoteIp);
  console.log(`[Auth] Device "${deviceName}" fully authenticated after pairing`);
}

// ─── Guard: reject unauthenticated messages ───────────────────────────────────

export function requireAuth(ctx: ConnectionContext): boolean {
  return ctx.authState === 'authenticated';
}

// ─── Token-bucket rate limiting ───────────────────────────────────────────────

/**
 * Authenticated input can legitimately exceed 200 messages/second (gyro at
 * 100–200 Hz plus touch deltas). The old limiter destroyed the socket when this
 * happened. We instead drop excess messages silently and keep the session alive.
 */
export function consumeMessageBudget(ctx: ConnectionContext): boolean {
  const now = Date.now();
  const rate = config.get('inputRateLimitPerSecond');
  const elapsed = Math.max(0, now - ctx.lastTokenRefillAt) / 1000;
  ctx.lastTokenRefillAt = now;
  ctx.tokens = Math.min(rate * 2, ctx.tokens + elapsed * rate);
  if (ctx.tokens < 1) return false;
  ctx.tokens -= 1;
  ctx.lastActivityAt = now;
  return true;
}

/** Kept for backwards compatibility; prefer per-connection budgets. */
const rateLimits = new Map<string, { count: number; resetAt: number }>();
export function checkRateLimit(remoteIp: string): boolean {
  const now = Date.now();
  let rl = rateLimits.get(remoteIp);
  if (!rl || now > rl.resetAt) {
    rl = { count: 0, resetAt: now + 1000 };
    rateLimits.set(remoteIp, rl);
  }
  rl.count++;
  return rl.count <= 1000;
}

export function updateClientMetadata(
  ctx: ConnectionContext,
  meta: { platform?: string; version?: string; name?: string },
): void {
  if (meta.platform) ctx.clientPlatform = meta.platform;
  if (meta.version) ctx.clientVersion = meta.version;
  if (meta.name) ctx.clientName = meta.name;
  if (ctx.deviceId) {
    config.updatePairedDevice(ctx.deviceId, {
      platform: ctx.clientPlatform,
      appVersion: ctx.clientVersion,
    });
  }
}

// ─── Broadcast ────────────────────────────────────────────────────────────────

/**
 * Send one pre-serialized message to every authenticated connection.
 * Avoids a circular import between the transport, clipboard and remotes.
 */
export function broadcastToAuthenticated(message: object | string): void {
  const payload = (typeof message === 'string' ? message : JSON.stringify(message)) + '\n';
  for (const ctx of connections.values()) {
    if (ctx.authState !== 'authenticated' || ctx.socket.destroyed) continue;
    try {
      ctx.socket.write(payload);
    } catch (error) {
      console.warn('[Auth] Broadcast write failed:', error);
    }
  }
}
