/**
 * Remote Action Plugin System
 *
 * Custom remotes are data, not code. A button names an action and supplies a
 * payload; the daemon resolves the action through this registry. Keeping the
 * registry explicit is what makes import/export of custom remotes safe.
 */

import { keyTap, keyDown, keyUp, sendShortcut, typeString } from '../input/keyboard.js';
import { clickMouse, mouseDown, mouseUp, scrollMouse, MouseButton } from '../input/mouse.js';
import { focusWindow, minimizeWindow, maximizeWindow, closeWindow, launchAppById, launchApp } from '../system/windows.js';
import { handleShellExec } from '../system/shell.js';
import { inputMacro } from '../input/index.js';
import { turnMonitorOff } from '../system/monitor.js';
import { sendWol } from '../wol/index.js';
import { ConnectionContext } from '../security/auth.js';
import { send } from '../protocol/router.js';
import { makeMessage } from '../types/protocol.js';

interface ActionHandler {
  execute: (value: Record<string, any>, ctx?: ConnectionContext) => Promise<void>;
}

const actionRegistry = new Map<string, ActionHandler>();

function register(actionId: string, handler: ActionHandler) {
  actionRegistry.set(actionId, handler);
}

function systemKey(actionId: string, key: string) {
  register(actionId, {
    execute: async () => { keyTap(key); },
  });
}

function registerBuiltinActions(): void {
  // ── Keyboard ────────────────────────────────────────────────────────────
  register('input.key.tap', {
    execute: async (value) => {
      const { key, modifiers = [] } = value;
      if (typeof key === 'string') keyTap(key, Array.isArray(modifiers) ? modifiers : []);
    },
  });
  register('input.key.down', {
    execute: async (value) => { if (typeof value.key === 'string') keyDown(value.key); },
  });
  register('input.key.up', {
    execute: async (value) => { if (typeof value.key === 'string') keyUp(value.key); },
  });
  register('input.shortcut', {
    execute: async (value) => {
      if (Array.isArray(value.keys)) sendShortcut(value.keys.filter((k: unknown) => typeof k === 'string'));
    },
  });
  register('input.type', {
    execute: async (value) => { if (typeof value.text === 'string') typeString(value.text); },
  });
  register('input.macro', {
    execute: async (value) => {
      if (Array.isArray(value.steps)) await inputMacro(value.steps.slice(0, 50));
    },
  });

  // ── Mouse ───────────────────────────────────────────────────────────────
  register('input.mouse.click', {
    execute: async (value) => {
      const { button = 'left', double = false } = value;
      clickMouse(button as MouseButton, !!double);
    },
  });
  register('input.mouse.down', {
    execute: async (value) => mouseDown((value.button || 'left') as MouseButton),
  });
  register('input.mouse.up', {
    execute: async (value) => mouseUp((value.button || 'left') as MouseButton),
  });
  register('input.mouse.scroll', {
    execute: async (value) => scrollMouse(Number(value.dx) || 0, Number(value.dy) || 0),
  });

  // ── Media / volume ──────────────────────────────────────────────────────
  systemKey('system.volume.up', 'volume_up');
  systemKey('system.volume.down', 'volume_down');
  systemKey('system.volume.mute', 'volume_mute');
  systemKey('system.media.play_pause', 'media_play_pause');
  systemKey('system.media.next', 'media_next');
  systemKey('system.media.previous', 'media_prev');
  systemKey('system.media.stop', 'media_stop');

  // ── Power ───────────────────────────────────────────────────────────────
  register('system.sleep', {
    execute: async () => {
      const { execFile } = await import('child_process');
      execFile('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { windowsHide: true }, () => { /* ignore */ });
    },
  });
  register('system.lock', {
    execute: async () => {
      const { execFile } = await import('child_process');
      execFile('rundll32.exe', ['user32.dll,LockWorkStation'], { windowsHide: true }, () => { /* ignore */ });
    },
  });
  register('system.shutdown', {
    execute: async () => {
      const { execFile } = await import('child_process');
      execFile('shutdown.exe', ['/s', '/t', '10', '/c', 'JetDesk: remote shutdown requested'], { windowsHide: true }, () => { /* ignore */ });
    },
  });
  register('system.restart', {
    execute: async () => {
      const { execFile } = await import('child_process');
      execFile('shutdown.exe', ['/r', '/t', '10', '/c', 'JetDesk: remote restart requested'], { windowsHide: true }, () => { /* ignore */ });
    },
  });
  register('system.power.cancel', {
    execute: async () => {
      const { execFile } = await import('child_process');
      execFile('shutdown.exe', ['/a'], { windowsHide: true }, () => { /* ignore */ });
    },
  });
  register('system.signout', {
    execute: async () => {
      const { execFile } = await import('child_process');
      execFile('shutdown.exe', ['/l'], { windowsHide: true }, () => { /* ignore */ });
    },
  });
  register('system.monitor.off', {
    execute: async () => { turnMonitorOff(); },
  });
  register('system.wol', {
    execute: async (value) => {
      if (typeof value.mac === 'string') {
        sendWol(value.mac, typeof value.broadcast === 'string' ? value.broadcast : '255.255.255.255', Number(value.port) || 9);
      }
    },
  });

  // ── App & Window ────────────────────────────────────────────────────────
  register('system.app.launch', {
    execute: async (value) => {
      if (typeof value.path === 'string') launchApp(value.path);
    },
  });
  register('system.apps.launch', {
    execute: async (value) => {
      if (typeof value.appId === 'string') await launchAppById(value.appId);
    },
  });
  register('system.windows.focus', {
    execute: async (value) => { if (typeof value.hwnd === 'string') focusWindow(value.hwnd); },
  });
  register('system.windows.minimize', {
    execute: async (value) => { if (typeof value.hwnd === 'string') minimizeWindow(value.hwnd); },
  });
  register('system.windows.maximize', {
    execute: async (value) => { if (typeof value.hwnd === 'string') maximizeWindow(value.hwnd); },
  });
  register('system.windows.close', {
    execute: async (value) => { if (typeof value.hwnd === 'string') closeWindow(value.hwnd); },
  });

  // ── Shell ───────────────────────────────────────────────────────────────
  register('system.shell.exec', {
    execute: async (value, ctx) => {
      if (!ctx) return;
      const processId = `remote-${Date.now()}`;
      const command = typeof value.command === 'string' ? value.command : undefined;
      const cmd = typeof value.cmd === 'string' ? value.cmd : '';
      const args = Array.isArray(value.args) ? value.args.filter((a: unknown) => typeof a === 'string') : [];
      handleShellExec(ctx, cmd, args, processId, { command });
    },
  });
}

let initialized = false;
function ensureInitialized() {
  if (!initialized) {
    registerBuiltinActions();
    initialized = true;
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

export async function executeRemoteAction(
  remoteId: string,
  actionId: string,
  value?: unknown,
  ctx?: ConnectionContext,
): Promise<void> {
  ensureInitialized();

  let parsedValue: Record<string, any> = {};
  if (typeof value === 'string') {
    if (value.trim()) {
      try { parsedValue = JSON.parse(value); } catch {
        parsedValue = { value };
      }
    }
  } else if (typeof value === 'number') {
    parsedValue = { value };
  } else if (value && typeof value === 'object') {
    parsedValue = value as Record<string, any>;
  }

  const handler = actionRegistry.get(actionId);
  if (!handler) {
    console.warn(`[Plugin] Unknown action: ${actionId} (remote: ${remoteId})`);
    if (ctx) {
      send(ctx, makeMessage('remote.action.response', {
        ok: false,
        remoteId,
        actionId,
        error: `Unknown action: ${actionId}`,
      }));
    }
    return;
  }

  try {
    await handler.execute(parsedValue, ctx);
    if (ctx) {
      send(ctx, makeMessage('remote.action.response', { ok: true, remoteId, actionId }));
    }
  } catch (error: any) {
    console.error(`[Plugin] Action ${actionId} failed:`, error);
    if (ctx) {
      send(ctx, makeMessage('remote.action.response', {
        ok: false,
        remoteId,
        actionId,
        error: error?.message || String(error),
      }));
    }
  }
}

export function listRegisteredActions(): { id: string }[] {
  ensureInitialized();
  return Array.from(actionRegistry.keys()).sort().map(id => ({ id }));
}

export function getPluginByAppTrigger(_exeName: string): ActionHandler | null {
  ensureInitialized();
  return null;
}

