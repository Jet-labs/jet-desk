/**
 * Protocol router.
 *
 * Every inbound message passes through a single, auditable pipeline:
 *   parse → framing/version check → heartbeat → pre-auth handlers →
 *   authentication guard → rate budget → payload validation → handler.
 *
 * Feature modules register handlers instead of extending one giant switch.
 * This keeps authentication, logging and error semantics consistent.
 */

import os from 'os';
import { JetDeskMessage, makeMessage } from '../types/protocol.js';
import {
  ConnectionContext,
  requireAuth,
  consumeMessageBudget,
  updateClientMetadata,
} from '../security/auth.js';
import { getLocalIp } from '../security/tls.js';
import { config } from '../config/index.js';

export type MessageHandler = (ctx: ConnectionContext, msg: JetDeskMessage) => Promise<void> | void;

export interface HandlerOptions {
  /** Defaults to true. Pairing and token auth register with false. */
  auth?: boolean;
  /** Return an error string to reject the message, or null/undefined to accept. */
  validate?: (payload: any) => string | null | undefined;
  /** Skip rate limiting for rare control messages (e.g. stop screen). */
  skipRateLimit?: boolean;
}

interface RegisteredHandler {
  handler: MessageHandler;
  options: Required<Pick<HandlerOptions, 'auth' | 'skipRateLimit'>> & Pick<HandlerOptions, 'validate'>;
}

const handlers = new Map<string, RegisteredHandler>();
let initialized = false;
let initPromise: Promise<void> | null = null;

// ─── Registration ────────────────────────────────────────────────────────────

export function registerHandler(type: string, handler: MessageHandler, options: HandlerOptions = {}): void {
  if (handlers.has(type)) {
    console.warn(`[Router] Duplicate handler for "${type}" — replacing`);
  }
  handlers.set(type, {
    handler,
    options: {
      auth: options.auth !== false,
      skipRateLimit: options.skipRateLimit === true,
      validate: options.validate,
    },
  });
}

export async function initRouter(): Promise<void> {
  if (initialized) return;
  if (!initPromise) {
    initPromise = import('../features/register.js').then(module => {
      module.registerAllHandlers();
      initialized = true;
      console.log(`[Router] Registered ${handlers.size} message handlers`);
    });
  }
  await initPromise;
}

// ─── Server capabilities ─────────────────────────────────────────────────────

export function getCapabilities(): string[] {
  return [
    'input.mouse',
    'input.keyboard',
    'input.shortcuts',
    'input.macro',
    'system.power',
    'system.clipboard',
    'system.telemetry',
    'system.windows',
    'system.apps',
    'system.shell',
    'screen.stream',
    'remotes.custom',
    'auth.token',
    'error.envelope',
    'latency.echo',
  ];
}

export function serverHello() {
  const addresses: Array<{ iface: string; address: string; mac: string; family: string }> = [];
  let mac = '';
  for (const [iface, list] of Object.entries(os.networkInterfaces())) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.internal) continue;
      addresses.push({ iface, address: addr.address, mac: addr.mac, family: addr.family });
      if (!mac && addr.family === 'IPv4' && addr.mac !== '00:00:00:00:00:00') mac = addr.mac;
    }
  }
  return {
    v: 1,
    hostname: os.hostname(),
    platform: os.platform(),
    ip: getLocalIp(),
    mac,
    addresses,
    ports: {
      tls: config.get('wsPort'),
      https: config.get('httpPort'),
    },
    daemonVersion: config.get('daemonVersion'),
    capabilities: getCapabilities(),
    limits: {
      inputRatePerSecond: config.get('inputRateLimitPerSecond'),
      screenFps: config.get('screenCaptureFps'),
    },
    serverTime: Date.now(),
  };
}

export function announceServer(ctx: ConnectionContext, force = false): void {
  if (ctx.helloAt && !force) return;
  ctx.helloAt = Date.now();
  send(ctx, makeMessage('server.hello', serverHello()));
}

// ─── Public entrypoint ───────────────────────────────────────────────────────

export async function handleMessage(ctx: ConnectionContext, raw: string, fingerprint: string): Promise<void> {
  await initRouter();

  let msg: JetDeskMessage;
  try {
    msg = JSON.parse(raw);
  } catch {
    sendError(ctx, 'INVALID_JSON', 'Message is not valid JSON');
    return;
  }

  if (!msg || msg.v !== 1 || typeof msg.type !== 'string' || !msg.type) {
    sendError(ctx, 'MALFORMED_MESSAGE', 'Expected { v: 1, type, payload }');
    return;
  }

  // Input floods are expected at high frequency; never write a log line per event.
  if (!msg.type.startsWith('input.')) {
    console.debug(`[Router] <- ${msg.type}`);
  }

  // ── Heartbeat (always allowed) ───────────────────────────────────────────
  if (msg.type === 'ping') {
    send(ctx, makeMessage('pong', {
      t: msg.payload?.t ?? null,
      serverTime: Date.now(),
    }, msg.seq));
    return;
  }

  // ── Client hello (pre-auth, used for diagnostics) ────────────────────────
  if (msg.type === 'client.hello') {
    const payload = msg.payload || {};
    updateClientMetadata(ctx, {
      platform: typeof payload.platform === 'string' ? payload.platform : undefined,
      version: typeof payload.version === 'string' ? payload.version : undefined,
      name: typeof payload.name === 'string' ? payload.name : undefined,
    });
    send(ctx, makeMessage('server.hello', serverHello(), msg.seq));
    ctx.helloAt = Date.now();
    return;
  }

  const registered = handlers.get(msg.type);
  if (!registered) {
    sendError(ctx, 'UNKNOWN_TYPE', `Unknown message type: ${msg.type}`, msg.seq);
    return;
  }

  // ── Pre-auth handlers (pairing / token auth) ─────────────────────────────
  if (registered.options.auth) {
    if (!requireAuth(ctx)) {
      sendError(ctx, 'AUTH_REQUIRED', 'Pair this device before sending commands.', msg.seq);
      return;
    }
  }

  // ── Rate budget ──────────────────────────────────────────────────────────
  if (!registered.options.skipRateLimit && !consumeMessageBudget(ctx)) {
    // Silent drop. Sending an error per dropped input would amplify the flood.
    if (!msg.type.startsWith('input.')) {
      sendError(ctx, 'RATE_LIMITED', 'Too many messages. Slow down and retry.', msg.seq, 1000);
    }
    return;
  }

  // ── Payload validation ───────────────────────────────────────────────────
  if (registered.options.validate) {
    const reason = registered.options.validate(msg.payload);
    if (reason) {
      sendError(ctx, 'INVALID_PAYLOAD', reason, msg.seq);
      return;
    }
  }

  try {
    await registered.handler(ctx, msg);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[Router] Handler "${msg.type}" failed:`, error);
    sendError(ctx, 'HANDLER_FAILED', message, msg.seq);
  }
}

// ─── Outbound helpers ────────────────────────────────────────────────────────

export function send(ctx: ConnectionContext, msg: JetDeskMessage): void {
  if (!ctx.socket || ctx.socket.destroyed || !ctx.socket.writable) return;
  ctx.seq++;
  msg.seq = ctx.seq;
  try {
    ctx.socket.write(JSON.stringify(msg) + '\n');
  } catch (error) {
    console.warn('[Router] Write failed:', error);
  }
}

export function sendEvent(ctx: ConnectionContext, type: string, payload: any): void {
  send(ctx, makeMessage(type, payload));
}

export function sendError(
  ctx: ConnectionContext,
  code: string,
  message: string,
  seq = 0,
  retryAfterMs?: number,
): void {
  send(ctx, {
    v: 1,
    seq,
    type: 'error',
    payload: { code, message, retryAfterMs },
  });
}

export function listHandlers(): string[] {
  return Array.from(handlers.keys()).sort();
}
