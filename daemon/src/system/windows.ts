import os from 'os';
import koffi from 'koffi';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const isWin = os.platform() === 'win32';

let SetForegroundWindow: any;
let ShowWindow: any;
let PostMessageA: any;
let SwitchToThisWindow: any;
let IsIconic: any;

const SW_MINIMIZE = 6;
const SW_RESTORE = 9;
const SW_MAXIMIZE = 3;
const WM_CLOSE = 0x0010;

if (isWin) {
  try {
    const user32 = koffi.load('user32.dll');
    const HWND = koffi.pointer('HWND', koffi.opaque());

    SetForegroundWindow = user32.func('int SetForegroundWindow(HWND)');
    ShowWindow = user32.func('int ShowWindow(HWND, int)');
    PostMessageA = user32.func('int PostMessageA(HWND, uint, uint, intptr_t)');
    SwitchToThisWindow = user32.func('void SwitchToThisWindow(HWND, int)');
    IsIconic = user32.func('int IsIconic(HWND)');
  } catch (error) {
    console.warn('[Windows] Failed to initialize user32 FFI:', error);
  }
}

export interface AppWindow {
  id: string;
  title: string;
  name: string;
  pid?: number;
  minimized?: boolean;
}

export interface InstalledApp {
  appId: string;
  name: string;
}

// ─── PowerShell helpers ──────────────────────────────────────────────────────

async function runPowerShell(script: string, timeout = 5000): Promise<string> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
  return stdout;
}

function parseJsonArray<T>(raw: string): T[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed as T[];
    if (parsed && typeof parsed === 'object') return [parsed as T];
  } catch (error) {
    console.warn('[Windows] Could not parse PowerShell JSON:', error);
  }
  return [];
}

// ─── Windows ─────────────────────────────────────────────────────────────────

let windowCache: { at: number; value: AppWindow[] } = { at: 0, value: [] };
const WINDOW_CACHE_MS = 700;

/**
 * List top-level windows.
 *
 * Uses ConvertTo-Json so titles containing the old `|` separator no longer
 * break parsing. Results are cached briefly because Get-Process is relatively
 * expensive and the mobile UI can refresh frequently.
 */
export async function listWindows(force = false): Promise<AppWindow[]> {
  if (!isWin) return [];
  if (!force && Date.now() - windowCache.at < WINDOW_CACHE_MS) return windowCache.value;

  try {
    const script = `
      $items = @(Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowHandle -ne 0 } | ForEach-Object {
        [pscustomobject]@{
          id = $_.MainWindowHandle.ToString()
          title = $_.MainWindowTitle
          name = $_.ProcessName
          pid = $_.Id
        }
      })
      $items | ConvertTo-Json -Compress
    `;
    const stdout = await runPowerShell(script, 4000);
    const rows = parseJsonArray<{ id: string; title: string; name: string; pid: number }>(stdout);
    const windows = rows
      .filter(row => row && row.id && row.title)
      .map(row => ({
        id: String(row.id),
        title: row.title.trim(),
        name: row.name || '',
        pid: row.pid,
      }));
    windowCache = { at: Date.now(), value: windows };
    return windows;
  } catch (error) {
    console.warn('[Windows] listWindows failed:', error);
    return windowCache.value;
  }
}

function parseHwnd(hwnd: string): bigint | null {
  try {
    const value = BigInt(hwnd);
    return value > 0n ? value : null;
  } catch {
    return null;
  }
}

export function focusWindow(hwndStr: string): void {
  if (!isWin) return;
  const hwnd = parseHwnd(hwndStr);
  if (hwnd === null) return;
  try {
    if (IsIconic && IsIconic(hwnd) !== 0) ShowWindow?.(hwnd, SW_RESTORE);
    if (SetForegroundWindow) SetForegroundWindow(hwnd);
    // SwitchToThisWindow behaves like Alt-Tab and works around foreground-lock
    // rules when the daemon is not the active process.
    if (SwitchToThisWindow) SwitchToThisWindow(hwnd, 1);
  } catch (error) {
    console.error('[Windows] focus error:', error);
  }
}

export function minimizeWindow(hwndStr: string): void {
  if (!isWin || !ShowWindow) return;
  const hwnd = parseHwnd(hwndStr);
  if (hwnd === null) return;
  try { ShowWindow(hwnd, SW_MINIMIZE); } catch (error) { console.error('[Windows] minimize error:', error); }
}

export function maximizeWindow(hwndStr: string): void {
  if (!isWin || !ShowWindow) return;
  const hwnd = parseHwnd(hwndStr);
  if (hwnd === null) return;
  try { ShowWindow(hwnd, SW_MAXIMIZE); } catch (error) { console.error('[Windows] maximize error:', error); }
}

export function closeWindow(hwndStr: string): void {
  if (!isWin || !PostMessageA) return;
  const hwnd = parseHwnd(hwndStr);
  if (hwnd === null) return;
  try { PostMessageA(hwnd, WM_CLOSE, 0, 0); } catch (error) { console.error('[Windows] close error:', error); }
}

// ─── Installed apps / launcher ───────────────────────────────────────────────

let appCache: { at: number; value: InstalledApp[] } = { at: 0, value: [] };
const APP_CACHE_MS = 5 * 60 * 1000;

/**
 * List launchable Start Menu applications (Win32 shortcuts + UWP apps).
 * This mirrors the "app launcher" in Unified Remote and avoids asking users to
 * type executable paths.
 */
export async function listInstalledApps(force = false): Promise<InstalledApp[]> {
  if (!isWin) return [];
  if (!force && Date.now() - appCache.at < APP_CACHE_MS) return appCache.value;

  try {
    const script = `
      $items = @(Get-StartApps | ForEach-Object {
        [pscustomobject]@{ appId = $_.AppID; name = $_.Name }
      })
      $items | ConvertTo-Json -Compress
    `;
    const stdout = await runPowerShell(script, 8000);
    const rows = parseJsonArray<{ appId: string; name: string }>(stdout);
    const apps = rows
      .filter(row => row && row.appId && row.name)
      .map(row => ({ appId: row.appId, name: row.name.trim() }))
      .sort((a, b) => a.name.localeCompare(b.name));
    appCache = { at: Date.now(), value: apps };
    return apps;
  } catch (error) {
    console.warn('[Windows] listInstalledApps failed:', error);
    return appCache.value;
  }
}

export async function launchAppById(appId: string): Promise<{ ok: boolean; error?: string }> {
  if (!isWin) return { ok: false, error: 'App launch is only supported on Windows' };
  const apps = await listInstalledApps();
  const match = apps.find(app => app.appId.toLowerCase() === appId.toLowerCase());
  if (!match) return { ok: false, error: 'Unknown application' };

  return launchTarget(`shell:AppsFolder\\${match.appId}`);
}

/**
 * Launch a path, URL or shell target. Prefer `launchAppById` for Start Menu
 * applications so the input is validated against a known list.
 */
export function launchApp(target: string): void {
  void launchTarget(target);
}

async function launchTarget(target: string): Promise<{ ok: boolean; error?: string }> {
  if (!isWin) return { ok: false, error: 'App launch is only supported on Windows' };
  if (!target || target.length > 2048) return { ok: false, error: 'Invalid target' };

  try {
    // detach: the daemon should not own the application's lifetime.
    const child = execFile(
      'cmd.exe',
      ['/d', '/s', '/c', 'start', '""', target],
      { windowsHide: true, timeout: 10_000 },
      () => { /* fire-and-forget */ },
    );
    child.unref();
    return { ok: true };
  } catch (error: any) {
    return { ok: false, error: error?.message || 'Launch failed' };
  }
}
