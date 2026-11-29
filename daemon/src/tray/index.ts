import SysTray from 'systray2';
import { config } from '../config/index.js';
import { getLocalIp } from '../security/tls.js';
import { exec } from 'child_process';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { getAutoStartStatus, syncAutoStart } from '../core/supervisor.js';
import { hideConsoleWindow, showConsoleWindow } from '../system/console-window.js';

let systray: any = null;
let isConsoleVisible = false;

// Official JetDesk ICO base64 (Win32 ICONDIR + PNG frame - valid for LoadImageW)
const DEFAULT_ICO_BASE64 =
  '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';

// Official JetDesk PNG base64 (for macOS/Linux)
const DEFAULT_PNG_BASE64 =
  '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';

function getTrayIcon(): string {
  const isWin = os.platform() === 'win32';

  const candidatePaths = isWin
    ? [
        path.resolve(process.cwd(), 'assets/icon.ico'),
        path.resolve(process.cwd(), '../daemon/assets/icon.ico'),
        path.resolve(__dirname, '../../assets/icon.ico'),
        path.resolve(__dirname, '../assets/icon.ico'),
        path.resolve(__dirname, '../../../assets/icon.ico'),
      ]
    : [
        path.resolve(process.cwd(), 'assets/favicon.png'),
        path.resolve(process.cwd(), '../app/assets/images/favicon.png'),
        path.resolve(__dirname, '../../assets/favicon.png'),
        path.resolve(__dirname, '../assets/favicon.png'),
      ];

  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      try {
        const buf = fs.readFileSync(p);
        if (buf && buf.length > 0) {
          return buf.toString('base64');
        }
      } catch (err) {
        console.warn(`[Tray] Could not read icon at ${p}:`, err);
      }
    }
  }

  return isWin ? DEFAULT_ICO_BASE64 : DEFAULT_PNG_BASE64;
}

export function openUrl(url: string): void {
  if (os.platform() === 'win32') {
    exec(`start "" "${url}"`);
  } else if (os.platform() === 'darwin') {
    exec(`open "${url}"`);
  } else {
    exec(`xdg-open "${url}"`);
  }
}

function consoleUrl(path = '/'): string {
  // Loopback + token is the trusted path. Binding the console to localhost
  // removes the old "anyone on the LAN can generate a pairing PIN" hole.
  const port = config.get('httpPort');
  const token = config.get('consoleToken');
  const suffix = path === '/' ? '/' : path;
  return `https://127.0.0.1:${port}${suffix}${suffix.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

export function openConsole(): void {
  const url = consoleUrl('/');
  console.log(`[Tray] Opening web console: https://127.0.0.1:${config.get('httpPort')}/`);
  openUrl(url);
}

export function openPairing(): void {
  const url = consoleUrl('/pair');
  console.log(`[Tray] Opening pairing UI: https://127.0.0.1:${config.get('httpPort')}/pair`);
  openUrl(url);
}

export function stopTray(): void {
  try { systray?.kill(); } catch { /* ignore */ }
  systray = null;
}

export async function initTray(): Promise<void> {
  const autoStart = getAutoStartStatus();

  const iconBase64 = getTrayIcon();

  systray = new SysTray({
    menu: {
      icon: iconBase64,
      title: 'JetDesk',
      tooltip: 'JetDesk Local Remote',
      items: [
        {
          title: 'JetDesk (Running)',
          tooltip: 'Status: Daemon active. Click to open Console.',
          checked: false,
          enabled: true,
        },
        SysTray.separator,
        {
          title: 'Open Console',
          tooltip: 'Open JetDesk Management Web Console',
          checked: false,
          enabled: true,
        },
        {
          title: 'Pair New Device (QR)',
          tooltip: 'Open the QR code pairing screen',
          checked: false,
          enabled: true,
        },
        {
          title: 'Start on Windows Login',
          tooltip: 'Auto-start and restart after a crash',
          checked: autoStart.enabled,
          enabled: true,
        },
        {
          title: 'Restart Daemon',
          tooltip: 'Restart the background service',
          checked: false,
          enabled: true,
        },
        {
          title: 'Show Terminal Console',
          tooltip: 'Toggle background terminal window',
          checked: false,
          enabled: true,
        },
        SysTray.separator,
        {
          title: 'Exit JetDesk',
          tooltip: 'Stop the daemon until the next login',
          checked: false,
          enabled: true,
        },
      ],
    },
    debug: false,
    copyDir: true // copies systray2 executable to temp dir
  });

  systray.onClick(async (action: any) => {
    switch (action.item.title) {
      case 'Open Console':
      case 'JetDesk (Running)':
        openConsole();
        break;

      case 'Pair New Device (QR)':
        openPairing();
        break;

      case 'Start on Windows Login': {
        const newState = !action.item.checked;
        action.item.checked = newState;
        await syncAutoStart(newState);
        // Reflect reality (dev builds and permission failures cannot install).
        const actual = getAutoStartStatus();
        action.item.checked = actual.installed;
        systray.sendAction({
          type: 'update-item',
          item: action.item,
          seq_id: action.seq_id
        });
        break;
      }

      case 'Restart Daemon': {
        console.log('[Tray] Restart requested');
        const { restartDaemon } = await import('../core/lifecycle.js');
        await restartDaemon('tray');
        break;
      }

      case 'Show Terminal Console':
      case 'Hide Terminal Console':
        isConsoleVisible = !isConsoleVisible;
        if (isConsoleVisible) {
          showConsoleWindow();
          action.item.title = 'Hide Terminal Console';
        } else {
          hideConsoleWindow();
          action.item.title = 'Show Terminal Console';
        }
        action.item.checked = isConsoleVisible;
        systray.sendAction({
          type: 'update-item',
          item: action.item,
          seq_id: action.seq_id
        });
        break;

      case 'Exit JetDesk':
      case 'Exit': {
        console.log('[Tray] Exit requested');
        const { stopDaemon } = await import('../core/lifecycle.js');
        await stopDaemon('tray');
        break;
      }
    }
  });

  systray.ready().then(() => {
    console.log('[Tray] SysTray initialized with JetDesk icon');
  }).catch((e: any) => {
    console.error('[Tray] SysTray failed to start:', e);
  });
}
