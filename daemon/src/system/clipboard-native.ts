/**
 * Native Win32 clipboard access.
 *
 * The previous implementation spawned PowerShell twice per second to poll the
 * clipboard. That is both slow (100–300 ms process startup) and heavy on a
 * laptop. The clipboard sequence number lets us poll cheaply and only read the
 * text when it actually changed.
 */

import koffi from 'koffi';
import os from 'os';

const CF_UNICODETEXT = 13;
const GMEM_MOVEABLE = 0x0002;

interface ClipboardApi {
  open: (owner: number) => boolean;
  close: () => boolean;
  empty: () => boolean;
  available: (format: number) => boolean;
  getData: (format: number) => bigint;
  setData: (format: number, handle: bigint) => bigint;
  sequence: () => number;
  globalAlloc: (flags: number, bytes: number) => bigint;
  globalLock: (handle: bigint) => any;
  globalUnlock: (handle: bigint) => boolean;
  globalSize: (handle: bigint) => bigint;
  globalFree: (handle: bigint) => bigint;
}

let api: ClipboardApi | null = null;
let failed = false;

function ensureApi(): ClipboardApi | null {
  if (api) return api;
  if (failed || os.platform() !== 'win32') return null;

  try {
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');

    api = {
      open: user32.func('bool __stdcall OpenClipboard(intptr_t hWndNewOwner)'),
      close: user32.func('bool __stdcall CloseClipboard()'),
      empty: user32.func('bool __stdcall EmptyClipboard()'),
      available: user32.func('bool __stdcall IsClipboardFormatAvailable(uint32 format)'),
      getData: user32.func('intptr_t __stdcall GetClipboardData(uint32 format)'),
      setData: user32.func('intptr_t __stdcall SetClipboardData(uint32 format, intptr_t handle)'),
      sequence: user32.func('uint32 __stdcall GetClipboardSequenceNumber()'),
      globalAlloc: kernel32.func('intptr_t __stdcall GlobalAlloc(uint32 flags, uintptr_t bytes)'),
      globalLock: kernel32.func('void* __stdcall GlobalLock(intptr_t handle)'),
      globalUnlock: kernel32.func('bool __stdcall GlobalUnlock(intptr_t handle)'),
      globalSize: kernel32.func('uintptr_t __stdcall GlobalSize(intptr_t handle)'),
      globalFree: kernel32.func('intptr_t __stdcall GlobalFree(intptr_t handle)'),
    };

    console.log('[Clipboard] Native Win32 clipboard initialized');
    return api;
  } catch (error) {
    failed = true;
    console.warn('[Clipboard] Native clipboard unavailable, falling back to PowerShell:', error);
    return null;
  }
}

function openWithRetry(a: ClipboardApi, attempts = 4): boolean {
  for (let i = 0; i < attempts; i++) {
    if (a.open(0)) return true;
    // Another process can hold the clipboard briefly during a copy.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
  }
  return false;
}

export function getClipboardSequenceNumber(): number | null {
  const a = ensureApi();
  if (!a) return null;
  try { return a.sequence() >>> 0; } catch { return null; }
}

export function hasClipboardText(): boolean {
  const a = ensureApi();
  if (!a) return false;
  if (!openWithRetry(a)) return false;
  try { return a.available(CF_UNICODETEXT); } finally { a.close(); }
}

export function readClipboardText(): string | null {
  const a = ensureApi();
  if (!a) return null;
  if (!openWithRetry(a)) return null;

  try {
    if (!a.available(CF_UNICODETEXT)) return '';
    const handle = a.getData(CF_UNICODETEXT);
    if (!handle) return '';
    const ptr = a.globalLock(handle);
    if (!ptr) return '';
    try {
      const bytes = Number(a.globalSize(handle));
      if (!bytes || bytes > 32 * 1024 * 1024) return '';
      const raw = koffi.decode(ptr, 'uint8', bytes);
      const buffer = Buffer.from(raw as ArrayLike<number>);
      // UTF-16LE with a trailing NUL. Stop at the first NUL to be safe.
      let end = buffer.length;
      for (let i = 0; i + 1 < buffer.length; i += 2) {
        if (buffer[i] === 0 && buffer[i + 1] === 0) { end = i; break; }
      }
      return buffer.subarray(0, end).toString('utf16le');
    } finally {
      a.globalUnlock(handle);
    }
  } catch (error) {
    console.warn('[Clipboard] Native read failed:', error);
    return null;
  } finally {
    a.close();
  }
}

export function writeClipboardText(text: string): boolean {
  const a = ensureApi();
  if (!a) return false;

  // UTF-16LE + trailing NUL.
  const payload = Buffer.from(text + '\0', 'utf16le');
  if (payload.length > 32 * 1024 * 1024) return false;

  if (!openWithRetry(a)) return false;
  let handle: bigint | null = null;
  try {
    if (!a.empty()) return false;
    handle = a.globalAlloc(GMEM_MOVEABLE, payload.length);
    if (!handle) return false;

    const ptr = a.globalLock(handle);
    if (!ptr) {
      a.globalFree(handle);
      return false;
    }
    try {
      koffi.encode(ptr as any, 'uint8', payload, payload.length);
    } finally {
      a.globalUnlock(handle);
    }

    // SetClipboardData takes ownership of the HGLOBAL on success.
    const result = a.setData(CF_UNICODETEXT, handle);
    if (!result) {
      a.globalFree(handle);
      return false;
    }
    handle = null;
    return true;
  } catch (error) {
    console.warn('[Clipboard] Native write failed:', error);
    return false;
  } finally {
    if (handle) {
      try { a.globalFree(handle); } catch { /* ignore */ }
    }
    a.close();
  }
}
