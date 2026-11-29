import os from 'os';
import { execFile } from 'child_process';
import { registerHandler, send, sendEvent } from '../protocol/router.js';
import { config } from '../config/index.js';
import { getLocalIp } from '../security/tls.js';
import { getConnectionsSummary } from '../security/auth.js';
import {
  listWindows, focusWindow, minimizeWindow, maximizeWindow, closeWindow,
  listInstalledApps, launchAppById, launchApp,
} from '../system/windows.js';
import { handleClipboardGet, handleClipboardSet, getClipboardStatus } from '../system/clipboard.js';
import { startTelemetry, stopTelemetry } from '../system/telemetry.js';
import { handleShellExec, handleShellKill, getAllowedCommands } from '../system/shell.js';
import { sendWol } from '../wol/index.js';
import { turnMonitorOff } from '../system/monitor.js';
import { makeMessage } from '../types/protocol.js';
import { inputKeyTap } from '../input/index.js';

function runDetached(exe: string, args: string[]): void {
  try {
    const child = execFile(exe, args, { windowsHide: true }, error => {
      if (error) console.warn(`[System] ${exe} failed:`, error.message);
    });
    child.unref();
  } catch (error) {
    console.warn(`[System] ${exe} failed:`, error);
  }
}

function collectInfo() {
  const nets = os.networkInterfaces();
  const addresses: Array<{ iface: string; address: string; mac: string; family: string }> = [];
  let mac = '';
  for (const [name, iface] of Object.entries(nets)) {
    if (!iface) continue;
    for (const addr of iface) {
      if (addr.internal) continue;
      addresses.push({ iface: name, address: addr.address, mac: addr.mac, family: addr.family });
      if (!mac && addr.family === 'IPv4' && addr.mac !== '00:00:00:00:00:00') mac = addr.mac;
    }
  }

  return {
    hostname: os.hostname(),
    platform: os.platform(),
    os: `${os.type()} ${os.release()}`,
    arch: os.arch(),
    mac,
    localIp: getLocalIp(),
    addresses,
    cpu: {
      model: os.cpus()[0]?.model || 'Unknown CPU',
      cores: os.cpus().length,
    },
    memory: {
      total: os.totalmem(),
      free: os.freemem(),
    },
    uptime: os.uptime(),
    daemonVersion: config.get('daemonVersion'),
    ports: { tls: config.get('wsPort'), https: config.get('httpPort') },
    capabilities: {
      clipboard: true,
      screen: true,
      shell: true,
      apps: true,
      telemetry: true,
    },
  };
}

export function registerSystemHandlers(): void {
  // ── Info ──────────────────────────────────────────────────────────────────
  registerHandler('system.info', (ctx, msg) => {
    send(ctx, makeMessage('system.info.response', collectInfo(), msg.seq));
  });

  // ── Volume / media convenience (key-tap semantics) ────────────────────────
  const mediaTap = (key: string) => inputKeyTap(key);
  registerHandler('system.volume.up', () => mediaTap('volume_up'));
  registerHandler('system.volume.down', () => mediaTap('volume_down'));
  registerHandler('system.volume.mute', () => mediaTap('volume_mute'));
  registerHandler('system.media.play_pause', () => mediaTap('media_play_pause'));
  registerHandler('system.media.next', () => mediaTap('media_next'));
  registerHandler('system.media.previous', () => mediaTap('media_prev'));
  registerHandler('system.media.stop', () => mediaTap('media_stop'));

  // ── Power ─────────────────────────────────────────────────────────────────
  registerHandler('system.lock', () => {
    runDetached('rundll32.exe', ['user32.dll,LockWorkStation']);
  });

  registerHandler('system.sleep', () => {
    runDetached('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']);
  });

  registerHandler('system.shutdown', (ctx) => {
    runDetached('shutdown.exe', ['/s', '/t', '10', '/c', 'JetDesk: remote shutdown requested']);
    sendEvent(ctx, 'system.power.pending', { action: 'shutdown', at: Date.now() + 10_000, cancelable: true });
  });

  registerHandler('system.restart', (ctx) => {
    runDetached('shutdown.exe', ['/r', '/t', '10', '/c', 'JetDesk: remote restart requested']);
    sendEvent(ctx, 'system.power.pending', { action: 'restart', at: Date.now() + 10_000, cancelable: true });
  });

  registerHandler('system.power.cancel', (ctx) => {
    runDetached('shutdown.exe', ['/a']);
    sendEvent(ctx, 'system.power.cancelled', { at: Date.now() });
  });

  registerHandler('system.signout', () => {
    runDetached('shutdown.exe', ['/l']);
  });

  registerHandler('system.monitor.off', (ctx) => {
    const ok = turnMonitorOff();
    sendEvent(ctx, 'system.monitor.response', { ok });
  });

  registerHandler('system.wol', (ctx, msg) => {
    const { mac, broadcast = '255.255.255.255', port = 9 } = msg.payload || {};
    if (typeof mac !== 'string' || !/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(mac.replace(/\s/g, ''))) {
      sendEvent(ctx, 'system.wol.response', { ok: false, error: 'Invalid MAC address' });
      return;
    }
    sendWol(mac, typeof broadcast === 'string' ? broadcast : '255.255.255.255', Number(port) || 9);
    sendEvent(ctx, 'system.wol.response', { ok: true });
  });

  // ── Clipboard ─────────────────────────────────────────────────────────────
  registerHandler('clipboard.get', async (ctx, msg) => {
    const text = await handleClipboardGet();
    send(ctx, makeMessage('clipboard.data', { text, status: getClipboardStatus() }, msg.seq));
  });

  registerHandler('system.clipboard.get', async (ctx, msg) => {
    const text = await handleClipboardGet();
    send(ctx, makeMessage('clipboard.data', { text, status: getClipboardStatus() }, msg.seq));
  });

  registerHandler('clipboard.set', async (ctx, msg) => {
    const result = await handleClipboardSet(msg.payload?.text ?? '');
    sendEvent(ctx, 'clipboard.set.response', result);
  });

  registerHandler('system.clipboard.set', async (ctx, msg) => {
    const result = await handleClipboardSet(msg.payload?.text ?? '');
    sendEvent(ctx, 'clipboard.set.response', result);
  });

  // ── Telemetry ─────────────────────────────────────────────────────────────
  registerHandler('system.telemetry.start', (ctx) => startTelemetry(ctx));
  registerHandler('system.telemetry.stop', (ctx) => stopTelemetry(ctx), { skipRateLimit: true });

  // ── Windows ───────────────────────────────────────────────────────────────
  registerHandler('system.windows.list', async (ctx, msg) => {
    const windows = await listWindows(true);
    send(ctx, makeMessage('system.windows.list.response', { windows }, msg.seq));
  });

  registerHandler('system.windows.focus', (_ctx, msg) => {
    if (typeof msg.payload?.hwnd === 'string') focusWindow(msg.payload.hwnd);
  });

  registerHandler('system.windows.minimize', (_ctx, msg) => {
    if (typeof msg.payload?.hwnd === 'string') minimizeWindow(msg.payload.hwnd);
  });

  registerHandler('system.windows.maximize', (_ctx, msg) => {
    if (typeof msg.payload?.hwnd === 'string') maximizeWindow(msg.payload.hwnd);
  });

  registerHandler('system.windows.close', (_ctx, msg) => {
    if (typeof msg.payload?.hwnd === 'string') closeWindow(msg.payload.hwnd);
  });

  // ── Apps ──────────────────────────────────────────────────────────────────
  registerHandler('system.apps.list', async (ctx, msg) => {
    const apps = await listInstalledApps(!!msg.payload?.refresh);
    send(ctx, makeMessage('system.apps.list.response', { apps }, msg.seq));
  }, { skipRateLimit: true });

  registerHandler('system.apps.launch', async (ctx, msg) => {
    const appId = msg.payload?.appId;
    if (typeof appId !== 'string' || !appId) {
      sendEvent(ctx, 'system.apps.launch.response', { ok: false, error: 'Missing appId' });
      return;
    }
    const result = await launchAppById(appId);
    sendEvent(ctx, 'system.apps.launch.response', { ...result, appId });
  });

  registerHandler('system.app.launch', (ctx, msg) => {
    const target = msg.payload?.path;
    if (typeof target === 'string' && target.trim()) launchApp(target.trim());
    sendEvent(ctx, 'system.app.launch.response', { ok: true });
  });

  // ── Shell ─────────────────────────────────────────────────────────────────
  registerHandler('system.shell.get_allowed', (ctx, msg) => {
    send(ctx, makeMessage('system.shell.allowed_commands', {
      commands: getAllowedCommands(),
      allowCustom: config.get('allowCustomShellCommands'),
    }, msg.seq));
  }, { skipRateLimit: true });

  registerHandler('system.shell.exec', (ctx, msg) => {
    const payload = msg.payload || {};
    const processId = typeof payload.processId === 'string' ? payload.processId : `proc-${Date.now()}`;
    const command = typeof payload.command === 'string' ? payload.command : undefined;
    const cmd = typeof payload.cmd === 'string' ? payload.cmd : '';
    const args = Array.isArray(payload.args) ? payload.args.filter((a: unknown) => typeof a === 'string') : [];
    const cwd = typeof payload.cwd === 'string' ? payload.cwd : undefined;
    handleShellExec(ctx, cmd, args, processId, { command, cwd });
  });

  registerHandler('system.shell.kill', (_ctx, msg) => {
    if (typeof msg.payload?.processId === 'string') handleShellKill(msg.payload.processId);
  }, { skipRateLimit: true });

  // ── Diagnostics ───────────────────────────────────────────────────────────
  registerHandler('system.connections', (ctx, msg) => {
    send(ctx, makeMessage('system.connections.response', {
      connections: getConnectionsSummary(),
    }, msg.seq));
  }, { skipRateLimit: true });
}
