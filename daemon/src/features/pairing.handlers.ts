import { registerHandler, send, sendError, announceServer } from '../protocol/router.js';
import { makeMessage } from '../types/protocol.js';
import { verifyPairing } from '../security/pairing.js';
import { authenticateAfterPairing, authenticateWithToken, disconnectDevice } from '../security/auth.js';
import { config } from '../config/index.js';

function reject(ctx: any, reason: string, code: string, retryAfterMs?: number): void {
  send(ctx, makeMessage('pairing.reject', {
    reason,
    code,
    retryAfterMs,
    at: Date.now(),
  }));
}

export function registerPairingHandlers(): void {
  registerHandler('pairing.verify', (ctx, msg) => {
    const payload = msg.payload || {};
    const deviceId = payload.deviceId;
    const deviceName = payload.deviceName;
    const pin = payload.pin;
    const nonce = payload.nonce;
    const pairingId = payload.pairingId;
    const fingerprint = payload.fingerprint || '';

    if (typeof deviceId !== 'string' || !deviceId || deviceId.length > 256) {
      sendError(ctx, 'INVALID_PAYLOAD', 'Missing deviceId', msg.seq);
      return;
    }
    if (typeof deviceName !== 'string' || !deviceName) {
      sendError(ctx, 'INVALID_PAYLOAD', 'Missing deviceName', msg.seq);
      return;
    }
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
      sendError(ctx, 'INVALID_PAYLOAD', 'PIN must be 6 digits', msg.seq);
      return;
    }
    if (typeof nonce !== 'string' || !nonce) {
      sendError(ctx, 'INVALID_PAYLOAD', 'Missing pairing nonce', msg.seq);
      return;
    }

    const result = verifyPairing({
      deviceId,
      deviceName,
      pin,
      nonce,
      pairingId: typeof pairingId === 'string' ? pairingId : undefined,
      fingerprint,
      remoteIp: ctx.remoteIp,
      platform: ctx.clientPlatform,
      appVersion: ctx.clientVersion,
    });

    if (!result.success || !result.sessionToken) {
      reject(ctx, result.reason || 'Pairing rejected', 'PAIRING_REJECTED', result.retryAfterMs);
      return;
    }

    authenticateAfterPairing(ctx, deviceId, deviceName, result.sessionToken);
    send(ctx, makeMessage('pairing.accept', {
      sessionToken: result.sessionToken,
      deviceId,
      serverTime: Date.now(),
    }, msg.seq));
    announceServer(ctx, true);
    console.log(`[Pairing] Accepted "${deviceName}" (${deviceId.slice(0, 12)}...) from ${ctx.remoteIp}`);
  }, { auth: false, validate: payload => payload && typeof payload === 'object' ? null : 'Expected pairing payload' });

  // ── Token re-auth ─────────────────────────────────────────────────────────
  registerHandler('auth.token', (ctx, msg) => {
    const token = msg.payload?.token;
    if (typeof token !== 'string' || !token) {
      reject(ctx, 'Missing session token', 'AUTH_REQUIRED');
      return;
    }
    if (!authenticateWithToken(ctx, token)) {
      reject(ctx, 'Session expired. Pair this device again.', 'TOKEN_INVALID');
      return;
    }
    send(ctx, makeMessage('pairing.accept', {
      sessionToken: token,
      deviceId: ctx.deviceId,
      serverTime: Date.now(),
    }, msg.seq));
    announceServer(ctx, true);
  }, { auth: false });

  registerHandler('auth.revoke', (ctx, msg) => {
    if (!ctx.deviceId) {
      sendError(ctx, 'AUTH_REQUIRED', 'Not authenticated', msg.seq);
      return;
    }
    const deviceId = ctx.deviceId;
    config.removePairedDevice(deviceId);
    send(ctx, makeMessage('auth.revoke.response', { ok: true }, msg.seq));
    console.log(`[Pairing] Device ${deviceId.slice(0, 12)} revoked itself`);
    // Let the response flush before dropping the socket.
    setTimeout(() => disconnectDevice(deviceId), 120);
  });

  /**
   * Legacy reconnect message. The pre-1.1 client overloaded the server
   * challenge type and put the session token in `nonce`. Keep accepting it so
   * existing installs survive the upgrade; new clients use `auth.token`.
   */
  registerHandler('pairing.challenge', (ctx, msg) => {
    const token = msg.payload?.nonce || msg.payload?.token;
    if (typeof token !== 'string' || !token) {
      reject(ctx, 'Missing session token', 'AUTH_REQUIRED');
      return;
    }
    if (!authenticateWithToken(ctx, token)) {
      reject(ctx, 'Session expired. Pair this device again.', 'TOKEN_INVALID');
      return;
    }
    send(ctx, makeMessage('pairing.accept', {
      sessionToken: token,
      deviceId: ctx.deviceId,
      serverTime: Date.now(),
    }, msg.seq));
    announceServer(ctx, true);
  }, { auth: false });
}
