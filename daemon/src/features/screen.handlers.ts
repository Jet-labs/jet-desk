import { JetDeskMessage, makeMessage } from '../types/protocol.js';
import { ConnectionContext } from '../security/auth.js';
import { registerHandler, send, sendError } from '../protocol/router.js';
import { config } from '../config/index.js';
import { captureFrame, listDisplays } from '../capture/screen.js';

interface ScreenSubscriber {
  ctx: ConnectionContext;
  fps: number;
  quality: number;
  scale: number;
  display?: number | string;
  startedAt: number;
  missedFrames: number;
}

const subscribers = new Map<string, ScreenSubscriber>();
let loopRunning = false;
let loopTimer: ReturnType<typeof setTimeout> | null = null;
let globalSeq = 0;
let consecutiveFailures = 0;

const MAX_FPS = 30;
const MAX_QUEUED_BYTES = 2 * 1024 * 1024; // skip this subscriber, not the whole stream

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function registerScreenHandlers(): void {
  registerHandler('screen.start', (ctx, msg) => {
    const payload = msg.payload || {};
    const fps = Math.min(MAX_FPS, Math.max(1, numberOr(payload.fps, config.get('screenCaptureFps'))));
    const quality = Math.min(95, Math.max(10, numberOr(payload.quality, config.get('screenCaptureQuality'))));
    const scale = Math.min(1, Math.max(0.2, numberOr(payload.scale, config.get('screenCaptureScale'))));
    const display = payload.display;

    subscribers.set(ctx.id, {
      ctx,
      fps,
      quality,
      scale,
      display: typeof display === 'number' || typeof display === 'string' ? display : undefined,
      startedAt: Date.now(),
      missedFrames: 0,
    });

    send(ctx, makeMessage('screen.started', { fps, quality, scale, display: display ?? null }));
    startLoop();
  }, { skipRateLimit: true });

  registerHandler('screen.stop', (ctx) => {
    subscribers.delete(ctx.id);
    send(ctx, makeMessage('screen.stopped', {}));
    if (subscribers.size === 0) stopLoop();
  }, { skipRateLimit: true });

  registerHandler('screen.info', async (ctx) => {
    const displays = await listDisplays();
    send(ctx, makeMessage('screen.info.response', {
      displays,
      defaults: {
        fps: config.get('screenCaptureFps'),
        quality: config.get('screenCaptureQuality'),
        scale: config.get('screenCaptureScale'),
      },
    }));
  }, { skipRateLimit: true });

  // Backwards compatibility alias.
  registerHandler('system.open_cast', () => {
    import('child_process').then(({ exec }) => {
      exec('start ms-settings:project', { windowsHide: true });
    }).catch(error => console.error('[Screen] open cast settings failed:', error));
  }, { skipRateLimit: true });
}

function startLoop(): void {
  if (loopRunning) return;
  loopRunning = true;
  console.log(`[Screen] Stream loop started (${subscribers.size} subscriber(s))`);
  scheduleNext(0);
}

function stopLoop(): void {
  loopRunning = false;
  if (loopTimer) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
  console.log('[Screen] Stream loop stopped');
}

function scheduleNext(delayMs: number): void {
  if (!loopRunning) return;
  loopTimer = setTimeout(runLoop, Math.max(0, delayMs));
}

async function runLoop(): Promise<void> {
  if (!loopRunning) return;

  // Remove dead sockets opportunistically.
  for (const [id, sub] of subscribers) {
    if (sub.ctx.socket.destroyed) subscribers.delete(id);
  }
  if (subscribers.size === 0) {
    stopLoop();
    return;
  }

  const start = Date.now();
  let fps = 1;
  let quality = 10;
  let scale = 0.2;
  let display: number | string | undefined;
  for (const sub of subscribers.values()) {
    fps = Math.max(fps, sub.fps);
    quality = Math.max(quality, sub.quality);
    scale = Math.max(scale, sub.scale);
    if (sub.display !== undefined) display = sub.display;
  }

  try {
    const frame = await captureFrame({ quality, scale, display });
    consecutiveFailures = 0;
    globalSeq++;

    for (const sub of subscribers.values()) {
      if (sub.ctx.socket.destroyed || !sub.ctx.socket.writable) {
        subscribers.delete(sub.ctx.id);
        continue;
      }

      // Do not let a slow phone build an unbounded socket queue in daemon RAM.
      if (sub.ctx.socket.writableLength > MAX_QUEUED_BYTES) {
        sub.missedFrames++;
        if (sub.missedFrames % 30 === 1) {
          console.warn(`[Screen] Backpressure for ${sub.ctx.id}; dropped ${sub.missedFrames} frame(s)`);
        }
        continue;
      }

      send(sub.ctx, makeMessage('screen.frame', {
        data: frame.buffer.toString('base64'),
        width: frame.width,
        height: frame.height,
        sourceWidth: frame.sourceWidth,
        sourceHeight: frame.sourceHeight,
        format: frame.format,
        displayId: frame.displayId,
        seq: globalSeq,
        ts: frame.capturedAt,
        captureMs: frame.captureMs,
      }));
    }

    const elapsed = Date.now() - start;
    const delay = Math.max(0, 1000 / fps - elapsed);
    scheduleNext(delay);
  } catch (error) {
    consecutiveFailures++;
    console.error(`[Screen] Capture failed (${consecutiveFailures}/5):`, error);
    if (consecutiveFailures >= 5) {
      for (const sub of subscribers.values()) {
        send(sub.ctx, makeMessage('error', {
          code: 'SCREEN_UNAVAILABLE',
          message: 'Screen capture failed repeatedly. Check the desktop session and capture backend.',
        }));
      }
      subscribers.clear();
      consecutiveFailures = 0;
      stopLoop();
      return;
    }
    scheduleNext(1000);
  }
}

export const screenStreams = {
  has: (id: string) => subscribers.has(id),
  delete: (id: string) => {
    subscribers.delete(id);
    if (subscribers.size === 0) stopLoop();
  },
  stopAll: () => {
    subscribers.clear();
    stopLoop();
  },
  stats: () => ({
    running: loopRunning,
    subscribers: subscribers.size,
    globalSeq,
  }),
};
