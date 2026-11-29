import koffi from 'koffi';
import os from 'os';

const WM_SYSCOMMAND = 0x0112;
const SC_MONITORPOWER = 0xF170;
const HWND_BROADCAST = 0xffff;

let SendMessageW: any = null;

function init(): void {
  if (SendMessageW || os.platform() !== 'win32') return;
  try {
    const user32 = koffi.load('user32.dll');
    SendMessageW = user32.func('intptr_t __stdcall SendMessageW(intptr_t hWnd, uint32 msg, uintptr_t wParam, intptr_t lParam)');
  } catch (error) {
    console.warn('[Monitor] Failed to load user32:', error);
  }
}

/** Turn the display off without sleeping the machine. */
export function turnMonitorOff(): boolean {
  if (os.platform() !== 'win32') return false;
  init();
  if (!SendMessageW) return false;
  try {
    // 2 = power off, -1 = power on. Broadcast to all top-level windows.
    SendMessageW(HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, 2);
    return true;
  } catch (error) {
    console.warn('[Monitor] turn off failed:', error);
    return false;
  }
}
