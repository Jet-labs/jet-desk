/**
 * ConnectionManager — resilient TLS session with certificate pinning.
 *
 * Lifecycle:
 *   connect → TLS handshake → pairing.challenge → auth.token (stored token)
 *     └─ or manual pairing → pairing.verify → pairing.accept → connected
 *
 * Hardening in this version:
 *   - Verifies the server's SHA-256 TLS fingerprint against the saved device /
 *     pairing challenge (the old client disabled verification entirely).
 *   - Uses a generation counter so stale socket events cannot corrupt a new
 *     connection (the old suppressCloseHandling flag leaked across attempts).
 *   - Detects half-open sockets with a pong deadline.
 *   - Does not reconnect while the app is backgrounded.
 *   - Reports latency for the UI.
 */

import TcpSocket from 'react-native-tcp-socket';
import { Buffer } from 'buffer';
import { AppState, AppStateStatus, Platform } from 'react-native';
import Constants from 'expo-constants';
import { useConnectionStore } from '../store/connectionStore';
import { getClientDeviceId, useDeviceStore } from '../store/deviceStore';
import { useSettingsStore } from '../store/settingsStore';
import { JetDeskMessage, makeMessage, MSG, ServerHello } from './protocol';

type MessageHandler = (msg: JetDeskMessage) => void;

/**
 * Split a byte chunk into complete UTF-8 text plus any trailing partial code
 * point. Without this, a multi-byte character split across TCP reads becomes
 * one or more U+FFFD replacement characters.
 */
function splitCompleteUtf8(input: Buffer): { text: string; rest: Buffer } {
  let lead = -1;
  const lookback = Math.min(4, input.length);
  for (let back = 1; back <= lookback; back++) {
    const byte = input[input.length - back];
    if ((byte & 0xC0) !== 0x80) {
      lead = input.length - back;
      break;
    }
  }
  if (lead >= 0) {
    const byte = input[lead];
    let needed = 1;
    if ((byte & 0x80) === 0) needed = 1;
    else if ((byte & 0xE0) === 0xC0) needed = 2;
    else if ((byte & 0xF0) === 0xE0) needed = 3;
    else if ((byte & 0xF8) === 0xF0) needed = 4;
    if (needed > 1 && input.length - lead < needed) {
      return {
        text: input.subarray(0, lead).toString('utf8'),
        rest: input.subarray(lead),
      };
    }
  }
  return { text: input.toString('utf8'), rest: Buffer.alloc(0) };
}

interface PendingPairing {
  resolve: (token: string) => void;
  reject: (reason: string) => void;
}

interface PairingChallengePayload {
  nonce: string;
  certFingerprint?: string;
  fingerprint?: string;
  server?: {
    hostname?: string;
    daemonVersion?: string;
    protocolVersion?: number;
  };
  expiresAt?: number;
}

// Timeouts
export const CONNECT_TIMEOUT_MS = 10_000;
const AUTH_TIMEOUT_MS = 8_000;
const PAIR_TIMEOUT_MS = 12_000;
const PING_INTERVAL_MS = 8_000;
const PONG_DEADLINE_MS = 24_000;

function normalizeFingerprint(value: string | undefined | null): string {
  return (value || '').replace(/[^a-f0-9]/gi, '').toLowerCase();
}

function appVersion(): string {
  return (Constants.expoConfig as any)?.version || '1.1.0';
}

class ConnectionManager {
  private socket: any = null;
  private generation = 0;
  private seq = 0;
  private dataBuffer = '';
  private pendingBytes: Buffer = Buffer.alloc(0);
  private listeners = new Map<string, MessageHandler[]>();

  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private pongInterval: ReturnType<typeof setInterval> | null = null;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private connectTimeout: ReturnType<typeof setTimeout> | null = null;
  private pairingTimeout: ReturnType<typeof setTimeout> | null = null;
  private appStateSubscription: any = null;

  private intentionalDisconnect = false;
  private pendingPairing: PendingPairing | null = null;
  private isConnecting = false;
  private wasAuthenticated = false;
  private appIsActive = true;
  private lastPongAt = 0;

  private challengeNonce: string | null = null;
  private challengeFingerprint: string | null = null;
  private challengeServer: PairingChallengePayload['server'] | null = null;
  private challengeMessage: JetDeskMessage | null = null;

  // ─── Connect ──────────────────────────────────────────────────────────────

  connect(deviceId?: string): void {
    if (this.isConnecting && this.socket) {
      console.log('[CM] Already connecting, skipping');
      return;
    }
    if (this.socket && !this.socket.destroyed) {
      console.log('[CM] Already connected, skipping');
      return;
    }

    const deviceStore = useDeviceStore.getState();
    const targetId = deviceId || deviceStore.activeDeviceId;
    if (!targetId) {
      useConnectionStore.getState().setError('No device selected', 'NO_DEVICE');
      return;
    }

    const device = deviceStore.devices.find(d => d.id === targetId);
    if (!device) {
      useConnectionStore.getState().setError('Device not found', 'NO_DEVICE');
      return;
    }

    deviceStore.setActiveDevice(targetId);

    const store = useConnectionStore.getState();
    const isRetry = store.status === 'reconnecting' || !!this.reconnectTimeout;
    this.cleanupSocket();
    this.cancelReconnect();
    this.intentionalDisconnect = false;
    this.isConnecting = true;
    this.dataBuffer = '';
    this.pendingBytes = Buffer.alloc(0);
    this.challengeNonce = null;
    this.challengeFingerprint = null;
    this.challengeServer = null;
    this.challengeMessage = null;
    this.lastPongAt = 0;
    this.wasAuthenticated = !!device.sessionToken;
    if (!isRetry) store.resetReconnect();

    store.setManualDisconnect(false);
    store.setStatus('connecting');
    store.clearError();

    const generation = this.generation;
    const port = 57423;
    console.log(`[CM] Connecting to tls://${device.ip}:${port}...`);
    this.startConnectTimeout();

    try {
      const options: any = {
        port,
        host: device.ip,
        rejectUnauthorized: false, // self-signed; we pin the fingerprint below
      };

      const socket = (TcpSocket as any).connectTLS(options, () => {
        if (generation !== this.generation || this.socket !== socket) return;
        console.log('[CM] TLS connected, waiting for challenge');
        this.isConnecting = false;
        try { socket.setNoDelay?.(true); } catch { /* optional */ }
        this.startConnectTimeout(AUTH_TIMEOUT_MS, 'Authentication timed out. Try again.', true);
        useConnectionStore.getState().setStatus('authenticating');
      });

      this.socket = socket;

      socket.on('data', (data: Buffer | string) => {
        if (generation !== this.generation || this.socket !== socket) return;
        this.handleData(data);
      });

      socket.on('error', (error: any) => {
        if (generation !== this.generation || this.socket !== socket) return;
        const message = error?.message || String(error);
        // 'close' always follows 'error'; let it own the reconnect decision.
        console.warn('[CM] Socket error:', message);
      });

      socket.on('close', () => {
        if (generation !== this.generation || this.socket !== socket) return;
        console.log('[CM] Socket closed');
        this.isConnecting = false;
        this.socket = null;
        this.clearConnectTimeout();
        this.clearPairingTimeout();
        this.rejectPendingPairing('Connection closed');
        this.stopPing();

        if (this.intentionalDisconnect) {
          useConnectionStore.getState().setStatus('disconnected');
          return;
        }

        this.wasAuthenticated = this.wasAuthenticated || useConnectionStore.getState().status === 'connected';
        if (this.wasAuthenticated) {
          useConnectionStore.getState().setStatus('disconnected');
          this.scheduleReconnect('socket closed');
        } else {
          useConnectionStore.getState().setError('Connection lost before authentication', 'SOCKET_CLOSED');
        }
      });

      this.setupAppStateListener();
    } catch (error: any) {
      console.error('[CM] Failed to initiate connection:', error);
      this.isConnecting = false;
      this.clearConnectTimeout();
      useConnectionStore.getState().setError(error?.message || 'Connection failed', 'CONNECT_FAILED');
    }
  }

  // ─── Disconnect / cancel ──────────────────────────────────────────────────

  disconnect(): void {
    console.log('[CM] Intentional disconnect');
    this.intentionalDisconnect = true;
    this.wasAuthenticated = false;
    this.isConnecting = false;
    this.clearConnectTimeout();
    this.clearPairingTimeout();
    this.rejectPendingPairing('Connection cancelled');
    this.cleanupSocket();
    this.stopPing();
    this.cancelReconnect();
    useConnectionStore.getState().reset();
  }

  cancelConnect(): void {
    const status = useConnectionStore.getState().status;
    if (status === 'connected') return;
    const socketAlive = !!this.socket && !this.socket.destroyed;
    const activeAttempt = status === 'connecting' || status === 'authenticating' || status === 'reconnecting';
    if (!activeAttempt && !socketAlive) return;
    console.log('[CM] Connection attempt cancelled');
    this.disconnect();
  }

  // ─── Send ─────────────────────────────────────────────────────────────────

  send(type: string, payload: any): boolean {
    // react-native-tcp-socket exposes `destroyed` but not Node's `writable`.
    if (!this.socket || this.socket.destroyed) return false;
    try {
      this.socket.write(JSON.stringify({
        v: 1,
        type,
        seq: ++this.seq,
        payload,
      }) + '\n');
      return true;
    } catch (error) {
      console.warn('[CM] Failed to write:', error);
      return false;
    }
  }

  // ─── Pairing ──────────────────────────────────────────────────────────────

  pair(opts: {
    deviceId?: string;
    deviceName: string;
    pin: string;
    pairingId?: string;
  }): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!this.challengeNonce) {
        reject('No pairing challenge received. Try reconnecting.');
        return;
      }

      const store = useDeviceStore.getState();
      const active = store.getActiveDevice();
      if (!active) {
        reject('No device selected');
        return;
      }

      this.pendingPairing = { resolve, reject };
      this.clearPairingTimeout();

      const sent = this.send(MSG.PAIRING_VERIFY, {
        deviceId: opts.deviceId || getClientDeviceId(),
        deviceName: opts.deviceName,
        pin: opts.pin,
        nonce: this.challengeNonce,
        pairingId: opts.pairingId || active.pairingId || undefined,
        fingerprint: this.challengeFingerprint || active.certFingerprint,
      });
      if (!sent) {
        this.pendingPairing = null;
        reject('Connection lost. Reconnect and try again.');
        return;
      }

      this.pairingTimeout = setTimeout(() => {
        this.pairingTimeout = null;
        this.rejectPendingPairing('Pairing timed out');
      }, PAIR_TIMEOUT_MS);
    });
  }

  // ─── Events ───────────────────────────────────────────────────────────────

  on(type: string, handler: MessageHandler): () => void {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type)!.push(handler);
    return () => {
      const handlers = this.listeners.get(type);
      if (!handlers) return;
      const index = handlers.indexOf(handler);
      if (index >= 0) handlers.splice(index, 1);
    };
  }

  isConnected(): boolean {
    return useConnectionStore.getState().status === 'connected';
  }

  getStatus() {
    return useConnectionStore.getState().status;
  }

  getChallengeNonce(): string | null {
    return this.challengeNonce;
  }

  getChallengeFingerprint(): string | null {
    return this.challengeFingerprint;
  }

  getServerInfo() {
    return this.challengeServer;
  }

  // ─── Data handling ────────────────────────────────────────────────────────

  private handleData(data: Buffer | string): void {
    try {
      const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
      const combined = this.pendingBytes.length
        ? Buffer.concat([this.pendingBytes, chunk])
        : chunk;
      const decoded = splitCompleteUtf8(combined);
      this.pendingBytes = decoded.rest;
      this.dataBuffer += decoded.text;
      if (this.dataBuffer.length > 24 * 1024 * 1024) {
        console.warn('[CM] Inbound frame exceeded 24 MiB; closing');
        this.dataBuffer = '';
        this.pendingBytes = Buffer.alloc(0);
        this.forceReconnect('oversized frame');
        return;
      }
      const lines = this.dataBuffer.split('\n');
      this.dataBuffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          this.handleMessage(JSON.parse(line));
        } catch {
          console.warn('[CM] Failed to parse message:', line.slice(0, 120));
        }
      }
    } catch (error) {
      console.warn('[CM] Data handling error:', error);
    }
  }

  private handleMessage(msg: JetDeskMessage): void {
    switch (msg.type) {
      case MSG.PAIRING_CHALLENGE:
        void this.handlePairingChallenge(msg);
        break;
      case MSG.PAIRING_ACCEPT:
        this.handlePairingAccept(msg);
        break;
      case MSG.PAIRING_REJECT:
        this.handlePairingReject(msg);
        break;
      case MSG.ERROR:
        this.handleProtocolError(msg);
        break;
      case MSG.PONG:
        this.handlePong(msg);
        break;
      case MSG.SERVER_HELLO:
        this.handleServerHello(msg);
        break;
      default:
        this.emit(msg.type, msg);
        break;
    }
  }

  private async handlePairingChallenge(msg: JetDeskMessage): Promise<void> {
    const payload = (msg.payload || {}) as PairingChallengePayload;
    if (!payload.nonce) return;
    const socket = this.socket;
    const generation = this.generation;

    this.challengeNonce = payload.nonce;
    this.challengeFingerprint = payload.certFingerprint || payload.fingerprint || null;
    this.challengeServer = payload.server || null;
    this.challengeMessage = msg;
    this.clearConnectTimeout();

    const pinned = await this.verifyServerFingerprint(payload);
    if (!pinned) return;
    if (generation !== this.generation || this.socket !== socket || socket?.destroyed) return;

    const deviceStore = useDeviceStore.getState();
    const active = deviceStore.getActiveDevice();

    if (active) {
      const patch: any = {};
      if (!active.certFingerprint && this.challengeFingerprint) patch.certFingerprint = this.challengeFingerprint;
      if (payload.server?.hostname && payload.server.hostname !== active.hostname) patch.hostname = payload.server.hostname;
      if (payload.server?.daemonVersion) patch.daemonVersion = payload.server.daemonVersion;
      if (Object.keys(patch).length) deviceStore.updateDevice(active.id, patch);
    }

    if (active?.sessionToken) {
      console.log('[CM] Re-authenticating with stored session token');
      this.startConnectTimeout(AUTH_TIMEOUT_MS, 'Authentication timed out. Pair this device again.', true);
      this.send(MSG.AUTH_TOKEN, { token: active.sessionToken });
      return;
    }

    console.log('[CM] No session token — waiting for manual pairing');
    this.emit(MSG.PAIRING_CHALLENGE, msg);
  }

  private async verifyServerFingerprint(payload: PairingChallengePayload): Promise<boolean> {
    const challengeFp = normalizeFingerprint(payload.certFingerprint || payload.fingerprint);
    let peerFp = '';
    try {
      const cert = await Promise.resolve(this.socket?.getPeerCertificate?.());
      peerFp = normalizeFingerprint(cert?.fingerprint256 || cert?.fingerprint);
    } catch (error) {
      console.warn('[CM] Could not read peer certificate:', error);
    }

    if (challengeFp && peerFp && challengeFp !== peerFp) {
      this.failCertificate(
        'The PC certificate does not match its pairing challenge. Possible man-in-the-middle attack.',
      );
      return false;
    }

    const active = useDeviceStore.getState().getActiveDevice();
    const pinFp = normalizeFingerprint(active?.certFingerprint);
    const observed = peerFp || challengeFp;

    if (pinFp && !observed) {
      this.failCertificate(
        'Could not verify this PC’s certificate fingerprint. Reconnect and try again.',
      );
      return false;
    }

    if (pinFp && observed && pinFp !== observed) {
      this.failCertificate(
        'This PC’s certificate changed. If you regenerated the JetDesk certificate, forget and re-pair the device.',
      );
      return false;
    }

    if (!observed) {
      console.warn('[CM] No server fingerprint available to pin');
    }
    return true;
  }

  private failCertificate(message: string): void {
    console.error('[CM] Certificate verification failed');
    this.intentionalDisconnect = true;
    useConnectionStore.getState().setError(message, 'CERT_MISMATCH');
    this.cleanupSocket();
    this.clearConnectTimeout();
    this.stopPing();
  }

  private handlePairingAccept(msg: JetDeskMessage): void {
    const { sessionToken, deviceId } = msg.payload || {};
    console.log('[CM] Pairing accepted');
    this.clearConnectTimeout();
    this.wasAuthenticated = true;

    const deviceStore = useDeviceStore.getState();
    let active = deviceStore.getActiveDevice();
    let targetId = deviceId || active?.id;

    // Manual pairing creates a temporary `ip:...` device before the real
    // certificate fingerprint is known. Migrate it now so later QR/discovery
    // pairing deduplicates correctly.
    if (active && targetId && active.id.startsWith('ip:') && this.challengeFingerprint) {
      const newId = this.challengeFingerprint;
      deviceStore.migrateDevice(active.id, newId, {
        certFingerprint: this.challengeFingerprint,
        hostname: this.challengeServer?.hostname || active.hostname,
        daemonVersion: this.challengeServer?.daemonVersion,
        sessionToken,
      });
      targetId = newId;
      active = deviceStore.devices.find(d => d.id === newId);
    }

    if (targetId && !deviceStore.devices.some(d => d.id === targetId) && active) {
      // The daemon's id is authoritative, but the local record may still use
      // a temporary/compact id. Never silently drop the session token.
      targetId = active.id;
    }

    if (targetId) {
      deviceStore.storeSessionToken(targetId, sessionToken || '');
      deviceStore.updateDevice(targetId, {
        pairingId: undefined,
        lastConnected: Date.now(),
        certFingerprint: this.challengeFingerprint || active?.certFingerprint || '',
        daemonVersion: this.challengeServer?.daemonVersion,
      });
      deviceStore.setActiveDevice(targetId);
    }

    useConnectionStore.getState().setStatus('connected');
    useConnectionStore.getState().resetReconnect();
    useConnectionStore.getState().markPong();

    this.sendClientHello();
    this.startPing();

    this.clearPairingTimeout();
    if (this.pendingPairing) {
      this.pendingPairing.resolve(sessionToken || '');
      this.pendingPairing = null;
    }
    this.emit(MSG.PAIRING_ACCEPT, msg);
  }

  private handlePairingReject(msg: JetDeskMessage): void {
    const reason = msg.payload?.reason || 'Rejected';
    const code = msg.payload?.code || 'PAIRING_REJECTED';
    console.warn('[CM] Pairing rejected:', reason, code);

    this.clearConnectTimeout();
    this.clearPairingTimeout();

    if (code === 'TOKEN_INVALID' || code === 'AUTH_REQUIRED') {
      this.wasAuthenticated = false;
      const active = useDeviceStore.getState().getActiveDevice();
      if (active) useDeviceStore.getState().clearSessionToken(active.id);
      // Make the challenge available for the recovery flow.
      if (this.challengeMessage) this.emit(MSG.PAIRING_CHALLENGE, this.challengeMessage);
    }

    if (this.pendingPairing) {
      this.pendingPairing.reject(reason);
      this.pendingPairing = null;
    }

    useConnectionStore.getState().setError(reason, code);
    this.emit(MSG.PAIRING_REJECT, msg);
    // Keep the socket open for manual PIN entry.
  }

  private handleProtocolError(msg: JetDeskMessage): void {
    const code = msg.payload?.code || 'PROTOCOL_ERROR';
    const message = msg.payload?.message || 'Request failed';
    console.warn('[CM] Protocol error:', code, message);

    if (code === 'TOKEN_INVALID' || code === 'AUTH_REQUIRED') {
      this.wasAuthenticated = false;
      const active = useDeviceStore.getState().getActiveDevice();
      if (active) useDeviceStore.getState().clearSessionToken(active.id);
      useConnectionStore.getState().setError(message, code);
      if (this.challengeMessage) this.emit(MSG.PAIRING_CHALLENGE, this.challengeMessage);
      this.emit(MSG.PAIRING_REJECT, makeMessage(MSG.PAIRING_REJECT, { reason: message, code }));
      return;
    }

    // Non-fatal command errors should not tear down a healthy session.
    this.emit(MSG.ERROR, msg);
  }

  private handleServerHello(msg: JetDeskMessage): void {
    const hello = msg.payload as ServerHello;
    if (!hello) return;
    useConnectionStore.getState().setServerHello(hello);

    const deviceStore = useDeviceStore.getState();
    const active = deviceStore.getActiveDevice();
    if (active) {
      deviceStore.updateDevice(active.id, {
        hostname: hello.hostname || active.hostname,
        daemonVersion: hello.daemonVersion,
        mac: hello.mac || active.mac,
        platform: hello.platform,
        lastConnected: Date.now(),
        lastSeenIp: active.ip,
      });
    }
    this.emit(MSG.SERVER_HELLO, msg);
  }

  private handlePong(msg: JetDeskMessage): void {
    const sentAt = msg.payload?.t;
    if (typeof sentAt === 'number') {
      const rtt = Math.max(0, Date.now() - sentAt);
      useConnectionStore.getState().setLatency(rtt);
    }
    useConnectionStore.getState().markPong();
    this.lastPongAt = Date.now();
    this.emit(MSG.PONG, msg);
  }

  private emit(type: string, msg: JetDeskMessage): void {
    const handlers = this.listeners.get(type);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      try { handler(msg); } catch (error) { console.warn(`[CM] Handler error for ${type}:`, error); }
    }
  }

  private sendClientHello(): void {
    this.send(MSG.CLIENT_HELLO, {
      platform: Platform.OS,
      version: appVersion(),
      name: 'JetDesk Mobile',
    });
  }

  // ─── Keep-alive ───────────────────────────────────────────────────────────

  private startPing(): void {
    this.stopPing();
    this.lastPongAt = Date.now();
    this.pingInterval = setInterval(() => {
      if (!this.socket || this.socket.destroyed) return;
      this.send(MSG.PING, { t: Date.now() });
    }, PING_INTERVAL_MS);

    this.pongInterval = setInterval(() => {
      if (!this.appIsActive || !this.socket || this.socket.destroyed) return;
      if (Date.now() - this.lastPongAt > PONG_DEADLINE_MS) {
        console.warn('[CM] Heartbeat deadline exceeded');
        this.forceReconnect('heartbeat timeout');
      }
    }, 5_000);
  }

  private stopPing(): void {
    if (this.pingInterval) { clearInterval(this.pingInterval); this.pingInterval = null; }
    if (this.pongInterval) { clearInterval(this.pongInterval); this.pongInterval = null; }
  }

  private forceReconnect(reason: string): void {
    console.warn('[CM] Forcing reconnect:', reason);
    this.cleanupSocket();
    this.clearConnectTimeout();
    this.stopPing();
    if (this.wasAuthenticated) {
      useConnectionStore.getState().setStatus('disconnected');
      this.scheduleReconnect(reason);
    } else {
      useConnectionStore.getState().setError('Connection lost. Try again.', 'CONNECTION_LOST');
    }
  }

  // ─── Timeouts ─────────────────────────────────────────────────────────────

  private startConnectTimeout(
    ms = CONNECT_TIMEOUT_MS,
    message = 'Connection timed out. Check the IP and that the PC app is running.',
    authPhase = false,
  ): void {
    this.clearConnectTimeout();
    this.connectTimeout = setTimeout(() => {
      this.connectTimeout = null;
      const status = useConnectionStore.getState().status;
      if (status !== 'connecting' && status !== 'authenticating') return;
      console.warn('[CM] Connection attempt timed out');
      this.cleanupSocket();
      this.stopPing();
      if (this.wasAuthenticated) {
        this.scheduleReconnect('connection timeout');
      } else {
        useConnectionStore.getState().setError(message, authPhase ? 'AUTH_TIMEOUT' : 'CONNECT_TIMEOUT');
      }
    }, ms);
  }

  private clearConnectTimeout(): void {
    if (this.connectTimeout) { clearTimeout(this.connectTimeout); this.connectTimeout = null; }
  }

  private clearPairingTimeout(): void {
    if (this.pairingTimeout) { clearTimeout(this.pairingTimeout); this.pairingTimeout = null; }
  }

  private rejectPendingPairing(reason: string): void {
    if (!this.pendingPairing) return;
    try { this.pendingPairing.reject(reason); } catch { /* ignore */ }
    this.pendingPairing = null;
  }

  // ─── Reconnect ────────────────────────────────────────────────────────────

  private scheduleReconnect(reason: string): void {
    if (this.intentionalDisconnect) return;
    if (!this.appIsActive) {
      console.log('[CM] Deferring reconnect until foreground');
      return;
    }
    if (!useSettingsStore.getState().reconnectAutomatically) {
      useConnectionStore.getState().setError('Connection lost. Automatic reconnect is disabled.', 'RECONNECT_DISABLED');
      return;
    }
    if (this.reconnectTimeout) return;

    const store = useConnectionStore.getState();
    if (!store.canReconnect()) {
      store.setError('Unable to reconnect after multiple attempts. Check the PC and try again.', 'RECONNECT_EXHAUSTED');
      return;
    }

    const attempt = store.incrementReconnect();
    const baseDelay = Math.min(1000 * Math.pow(2, attempt - 1), 30_000);
    const jitter = Math.random() * 750;
    const delay = baseDelay + jitter;

    console.log(`[CM] Reconnecting in ${Math.round(delay)}ms (attempt ${attempt}, ${reason})`);
    store.setStatus('reconnecting');
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, delay);
  }

  private cancelReconnect(): void {
    if (this.reconnectTimeout) { clearTimeout(this.reconnectTimeout); this.reconnectTimeout = null; }
  }

  // ─── AppState ─────────────────────────────────────────────────────────────

  private setupAppStateListener(): void {
    if (this.appStateSubscription) return;
    this.appStateSubscription = AppState.addEventListener('change', this.handleAppStateChange.bind(this));
  }

  private handleAppStateChange(state: AppStateStatus): void {
    const wasActive = this.appIsActive;
    this.appIsActive = state === 'active';

    if (state === 'background') {
      console.log('[CM] Backgrounded, pausing heartbeat');
      this.stopPing();
      return;
    }

    if (state === 'active' && !wasActive) {
      console.log('[CM] Foregrounded');
      if (this.socket && !this.socket.destroyed && this.wasAuthenticated) {
        this.startPing();
      } else if (this.wasAuthenticated && !this.intentionalDisconnect) {
        useConnectionStore.getState().resetReconnect();
        this.intentionalDisconnect = false;
        this.connect();
      }
    }
  }

  // ─── Cleanup ──────────────────────────────────────────────────────────────

  private cleanupSocket(): void {
    this.generation++;
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    try { socket.destroy(); } catch { /* ignore */ }
  }
}

export const connectionManager = new ConnectionManager();
