import { execFile } from 'child_process';
import { promisify } from 'util';
import { getAuthenticatedConnections, broadcastToAuthenticated } from '../security/auth.js';
import { makeMessage } from '../types/protocol.js';
import { config } from '../config/index.js';
import {
  getClipboardSequenceNumber,
  readClipboardText as nativeRead,
  writeClipboardText as nativeWrite,
} from './clipboard-native.js';

const execFileAsync = promisify(execFile);

const CLIPBOARD_MAX_SIZE = 256 * 1024; // 256 KiB is plenty for text
const CLIPBOARD_MAX_AGE_MS = 10 * 60 * 1000; // do not broadcast ancient copies

let pollInterval: NodeJS.Timeout | null = null;
let lastClipboardText = '';
let lastSequence = -1;
let lastChangedAt = 0;
let lastSource: 'native' | 'powershell' = 'native';
let writeGuardUntil = 0;

// ─── PowerShell fallback ─────────────────────────────────────────────────────

async function powershellReadClipboard(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw'],
      { timeout: 4000, windowsHide: true, maxBuffer: CLIPBOARD_MAX_SIZE * 2 },
    );
    // Get-Clipboard -Raw adds a trailing CRLF.
    return stdout.replace(/\r?\n$/, '');
  } catch {
    return null;
  }
}

async function powershellWriteClipboard(text: string): Promise<boolean> {
  try {
    const b64 = Buffer.from(text, 'utf-8').toString('base64');
    const ps = `[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}')) | Set-Clipboard`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      timeout: 5000,
      windowsHide: true,
    });
    return true;
  } catch (error) {
    console.error('[Clipboard] PowerShell write failed:', error);
    return false;
  }
}

// ─── Platform abstraction ────────────────────────────────────────────────────

async function readClipboard(): Promise<string> {
  const native = nativeRead();
  if (native !== null) {
    lastSource = 'native';
    return native;
  }
  lastSource = 'powershell';
  return (await powershellReadClipboard()) ?? '';
}

async function writeClipboard(text: string): Promise<boolean> {
  if (nativeWrite(text)) {
    lastSource = 'native';
    return true;
  }
  lastSource = 'powershell';
  return powershellWriteClipboard(text);
}

// ─── Watcher ────────────────────────────────────────────────────────────────

export async function startClipboardWatcher(intervalMs?: number): Promise<void> {
  if (pollInterval) return;
  if (!config.get('clipboardSync')) {
    console.log('[Clipboard] Watcher disabled in settings');
    return;
  }

  const interval = Math.max(250, intervalMs ?? config.get('clipboardPollMs'));

  // Seed state without broadcasting the current clipboard.
  lastClipboardText = await readClipboard();
  lastSequence = getClipboardSequenceNumber() ?? -1;
  lastChangedAt = Date.now();

  pollInterval = setInterval(async () => {
    try {
      // Do not touch the clipboard at all when nobody is connected.
      if (getAuthenticatedConnections().length === 0) return;
      if (Date.now() < writeGuardUntil) return;

      const sequence = getClipboardSequenceNumber();
      if (sequence !== null && sequence === lastSequence && lastSequence !== -1) return;

      const text = await readClipboard();
      lastSequence = sequence ?? -1;

      if (text === lastClipboardText) return;
      lastClipboardText = text;
      lastChangedAt = Date.now();

      if (text.length > CLIPBOARD_MAX_SIZE) {
        console.warn(`[Clipboard] Skipping oversized clipboard (${text.length} chars)`);
        return;
      }

      broadcastToAuthenticated(makeMessage('clipboard.changed', {
        text,
        ts: lastChangedAt,
        source: lastSource,
      }));
    } catch {
      // Clipboard can be locked transiently by other applications.
    }
  }, interval);

  console.log(`[Clipboard] Watcher started (${interval}ms, ${lastSource})`);
}

export function stopClipboardWatcher(): void {
  if (!pollInterval) return;
  clearInterval(pollInterval);
  pollInterval = null;
  console.log('[Clipboard] Watcher stopped');
}

export async function handleClipboardSet(text: string): Promise<{ ok: boolean; error?: string }> {
  if (typeof text !== 'string') return { ok: false, error: 'Expected text' };
  if (text.length > CLIPBOARD_MAX_SIZE) return { ok: false, error: 'Clipboard text too large' };

  const ok = await writeClipboard(text);
  if (!ok) return { ok: false, error: 'Windows rejected the clipboard write' };

  // Suppress the watcher echo for a moment; some apps update the sequence
  // number asynchronously after SetClipboardData.
  lastClipboardText = text;
  lastSequence = getClipboardSequenceNumber() ?? -1;
  lastChangedAt = Date.now();
  writeGuardUntil = Date.now() + 400;
  return { ok: true };
}

export async function handleClipboardGet(): Promise<string> {
  const text = await readClipboard();
  lastClipboardText = text;
  lastSequence = getClipboardSequenceNumber() ?? -1;
  return text;
}

export function getClipboardStatus() {
  return {
    enabled: config.get('clipboardSync'),
    watching: !!pollInterval,
    source: lastSource,
    changedAt: lastChangedAt,
    lastLength: lastClipboardText.length,
  };
}

export function setClipboardSyncEnabled(enabled: boolean): void {
  config.set('clipboardSync', enabled);
  if (enabled) void startClipboardWatcher();
  else stopClipboardWatcher();
}
