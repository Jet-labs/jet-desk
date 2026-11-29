import koffi from 'koffi';
import os from 'os';

let user32: any = null;
let kernel32: any = null;
let GetConsoleWindow: any = null;
let ShowWindow: any = null;
let isInitialized = false;

function initWin32(): void {
  if (isInitialized || os.platform() !== 'win32') return;
  try {
    kernel32 = koffi.load('kernel32.dll');
    user32 = koffi.load('user32.dll');
    GetConsoleWindow = kernel32.func('GetConsoleWindow', 'intptr_t', []);
    ShowWindow = user32.func('ShowWindow', 'bool', ['intptr_t', 'int']);
    isInitialized = true;
  } catch (err) {
    console.warn('[ConsoleWindow] Failed to load win32 console functions:', err);
  }
}

/**
 * Hides the terminal/cmd console window on Windows.
 */
export function hideConsoleWindow(): void {
  if (os.platform() !== 'win32') return;
  try {
    initWin32();
    if (!GetConsoleWindow || !ShowWindow) return;
    const hwnd = GetConsoleWindow();
    if (hwnd && hwnd !== 0) {
      // SW_HIDE = 0
      ShowWindow(hwnd, 0);
      console.log('[ConsoleWindow] Console window hidden.');
    }
  } catch (err) {
    // Non-fatal if no console attached
  }
}

/**
 * Restores the terminal/cmd console window on Windows.
 */
export function showConsoleWindow(): void {
  if (os.platform() !== 'win32') return;
  try {
    initWin32();
    if (!GetConsoleWindow || !ShowWindow) return;
    const hwnd = GetConsoleWindow();
    if (hwnd && hwnd !== 0) {
      // SW_SHOW = 5
      ShowWindow(hwnd, 5);
      console.log('[ConsoleWindow] Console window shown.');
    }
  } catch (err) {
    // Non-fatal
  }
}

/**
 * Determines if the daemon was started as a background standalone executable
 * and should automatically hide its console window.
 */
export function shouldAutoHideConsole(): boolean {
  if (os.platform() !== 'win32') return false;

  // If explicitly requested to keep console visible
  if (process.argv.includes('--show-console') || process.argv.includes('--dev') || process.env.JETDESK_DEV) {
    return false;
  }

  // If running via `npm run start` or nodemon development with tsx
  if (process.env.npm_lifecycle_event === 'start' || process.argv.some(a => a.includes('tsx') || a.endsWith('.ts'))) {
    return false;
  }

  // Standalone executable or production build
  return true;
}
