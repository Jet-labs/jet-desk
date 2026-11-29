/**
 * JetDesk Protocol — Message types and helpers
 * Mirrors the daemon's protocol.ts
 */

// ─── Message structure ──────────────────────────────────────────────────────────

export interface JetDeskMessage {
  v: number;
  type: string;
  seq: number;
  payload: any;
}

export function makeMessage(type: string, payload: any, seq = 0): JetDeskMessage {
  return { v: 1, type, payload, seq };
}

// ─── Message types ──────────────────────────────────────────────────────────────

export const MSG = {
  // Handshake / lifecycle
  CLIENT_HELLO: 'client.hello',
  SERVER_HELLO: 'server.hello',
  AUTH_TOKEN: 'auth.token',
  AUTH_REVOKE_SELF: 'auth.revoke',
  AUTH_REVOKE_RESPONSE: 'auth.revoke.response',
  ERROR: 'error',

  // Heartbeat
  PING: 'ping',
  PONG: 'pong',

  // Pairing lifecycle
  PAIRING_CHALLENGE: 'pairing.challenge',
  PAIRING_VERIFY: 'pairing.verify',
  PAIRING_ACCEPT: 'pairing.accept',
  PAIRING_REJECT: 'pairing.reject',

  // Mouse input
  MOUSE_MOVE: 'input.mouse.move',
  MOUSE_MOVE_ABS: 'input.mouse.move.absolute',
  MOUSE_CLICK: 'input.mouse.click',
  MOUSE_DOWN: 'input.mouse.down',
  MOUSE_UP: 'input.mouse.up',
  MOUSE_SCROLL: 'input.mouse.scroll',
  MOUSE_DRAG: 'input.mouse.drag',

  // Keyboard input
  KEY_TAP: 'input.key.tap',
  KEY_DOWN: 'input.key.down',
  KEY_UP: 'input.key.up',
  KEY_TYPE: 'input.type',
  KEY_SHORTCUT: 'input.shortcut',

  // Remote plugins
  REMOTE_ACTION: 'remote.action',
  REMOTE_ACTION_RESPONSE: 'remote.action.response',
  REMOTE_CONFIG_PULL: 'remote.config.pull',
  REMOTE_CONFIG_PULL_RESPONSE: 'remote.config.pull.response',
  REMOTE_CONFIG_PUSH: 'remote.config.push',
  REMOTE_CONFIG_PUSH_RESPONSE: 'remote.config.push.response',
  REMOTE_CONFIG_DELETE: 'remote.config.delete',
  REMOTE_CONFIG_DELETE_RESPONSE: 'remote.config.delete.response',
  REMOTE_CONFIG_EXPORT: 'remote.config.export',
  REMOTE_CONFIG_EXPORT_RESPONSE: 'remote.config.export.response',
  REMOTE_CONFIG_IMPORT: 'remote.config.import',
  REMOTE_CONFIG_IMPORT_RESPONSE: 'remote.config.import.response',
  REMOTE_ACTIONS_LIST: 'remote.actions.list',
  REMOTE_ACTIONS_LIST_RESPONSE: 'remote.actions.list.response',

  // System
  SYSTEM_INFO: 'system.info',
  SYSTEM_INFO_RESPONSE: 'system.info.response',
  SYSTEM_SLEEP: 'system.sleep',
  SYSTEM_WOL: 'system.wol',
  SYSTEM_LOCK: 'system.lock',
  SYSTEM_SHUTDOWN: 'system.shutdown',
  SYSTEM_RESTART: 'system.restart',
  SYSTEM_POWER_CANCEL: 'system.power.cancel',
  SYSTEM_POWER_PENDING: 'system.power.pending',
  SYSTEM_POWER_CANCELLED: 'system.power.cancelled',
  SYSTEM_SIGNOUT: 'system.signout',
  SYSTEM_MONITOR_OFF: 'system.monitor.off',
  SYSTEM_MONITOR_RESPONSE: 'system.monitor.response',
  SYSTEM_VOLUME_UP: 'system.volume.up',
  SYSTEM_VOLUME_DOWN: 'system.volume.down',
  SYSTEM_VOLUME_MUTE: 'system.volume.mute',
  SYSTEM_MEDIA_PLAY_PAUSE: 'system.media.play_pause',
  SYSTEM_MEDIA_NEXT: 'system.media.next',
  SYSTEM_MEDIA_PREVIOUS: 'system.media.previous',
  SYSTEM_MEDIA_STOP: 'system.media.stop',
  SYSTEM_CONNECTIONS: 'system.connections',
  SYSTEM_CONNECTIONS_RESPONSE: 'system.connections.response',

  // Clipboard
  CLIPBOARD_SET: 'clipboard.set',
  CLIPBOARD_GET: 'clipboard.get',
  CLIPBOARD_DATA: 'clipboard.data',
  CLIPBOARD_CHANGED: 'clipboard.changed',
  CLIPBOARD_SET_RESPONSE: 'clipboard.set.response',

  // Telemetry
  TELEMETRY_START: 'system.telemetry.start',
  TELEMETRY_STOP: 'system.telemetry.stop',
  TELEMETRY_DATA: 'system.telemetry.data',

  // Screen
  SCREEN_START: 'screen.start',
  SCREEN_STOP: 'screen.stop',
  SCREEN_STARTED: 'screen.started',
  SCREEN_STOPPED: 'screen.stopped',
  SCREEN_FRAME: 'screen.frame',
  SCREEN_INFO: 'screen.info',
  SCREEN_INFO_RESPONSE: 'screen.info.response',

  // Windows & Apps
  WINDOWS_LIST: 'system.windows.list',
  WINDOWS_LIST_RESPONSE: 'system.windows.list.response',
  WINDOWS_FOCUS: 'system.windows.focus',
  WINDOWS_MINIMIZE: 'system.windows.minimize',
  WINDOWS_MAXIMIZE: 'system.windows.maximize',
  WINDOWS_CLOSE: 'system.windows.close',
  APPS_LIST: 'system.apps.list',
  APPS_LIST_RESPONSE: 'system.apps.list.response',
  APPS_LAUNCH: 'system.apps.launch',
  APPS_LAUNCH_RESPONSE: 'system.apps.launch.response',
  APP_LAUNCH: 'system.app.launch',
  APP_LAUNCH_RESPONSE: 'system.app.launch.response',

  // Shell
  SHELL_GET_ALLOWED: 'system.shell.get_allowed',
  SHELL_ALLOWED_COMMANDS: 'system.shell.allowed_commands',
  SHELL_EXEC: 'system.shell.exec',
  SHELL_OUTPUT: 'system.shell.output',
  SHELL_EXIT: 'system.shell.exit',
  SHELL_KILL: 'system.shell.kill',
} as const;

// ─── Payload contracts ──────────────────────────────────────────────────────

export interface ServerHello {
  v: number;
  hostname: string;
  platform: string;
  ip: string;
  mac?: string;
  addresses?: Array<{ iface: string; address: string; mac: string; family: string }>;
  ports: { tls: number; https: number };
  daemonVersion: string;
  capabilities: string[];
  limits: { inputRatePerSecond: number; screenFps: number };
  serverTime: number;
}

export interface ScreenFrameMeta {
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  format: 'jpeg' | 'png';
  displayId: number | string | null;
  seq: number;
  ts: number;
  captureMs: number;
}

export interface InstalledApp {
  appId: string;
  name: string;
}

export interface ProtocolError {
  code: string;
  message: string;
  retryAfterMs?: number;
}
