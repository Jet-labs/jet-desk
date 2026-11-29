import { config } from '../config/index.js';
import { ensureTlsCertificate, getLocalIp } from '../security/tls.js';
import { startMdns, stopMdns } from '../discovery/mdns.js';
import { startHttpServer } from '../server/http-server.js';
import { startTlsServer } from '../server/tls-server.js';
import { initInput, inputReleaseAll } from '../input/index.js';
import { initTray, stopTray, openConsole } from '../tray/index.js';
import { startClipboardWatcher, stopClipboardWatcher } from '../system/clipboard.js';
import { hideConsoleWindow, shouldAutoHideConsole } from '../system/console-window.js';
import { stopAllTelemetry } from '../system/telemetry.js';
import { killAllProcesses } from '../system/shell.js';
import { screenStreams } from '../features/screen.handlers.js';
import { flushLogs } from '../server/logger.js';
import {
  acquireInstanceLock, releaseInstanceLock, markGracefulExit,
  clearGracefulExit, resolveStartCommand, isTaskInstalled,
  installAutoStart, syncAutoStart,
} from './supervisor.js';
import type { Server as HttpServer } from 'https';
import type { Server as TlsServer } from 'tls';
import net from 'net';

let httpServer: HttpServer | null = null;
let tlsServer: TlsServer | null = null;
let stopping = false;

function isBackgroundLaunch(): boolean {
  return process.argv.includes('--background') || process.env.JETDESK_WATCHDOG === '1';
}

function portIsOpen(port: number, timeoutMs = 350): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const finish = (open: boolean) => {
      try { socket.destroy(); } catch { /* ignore */ }
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function ensurePortsAvailable(): Promise<boolean> {
  const ports = [config.get('wsPort'), config.get('httpPort')];
  const states = await Promise.all(ports.map(port => portIsOpen(port)));
  if (!states.some(Boolean)) return true;
  const busy = ports.filter((_, index) => states[index]);
  console.error(`[Lifecycle] Port(s) already in use: ${busy.join(', ')}. Another daemon or service is running.`);
  return false;
}

async function ensureStartupRegistration(): Promise<void> {
  if (process.platform !== 'win32') return;

  const command = resolveStartCommand();
  if (!command.standalone) {
    console.log('[Lifecycle] Development mode: auto-start not installed');
    return;
  }

  if (!config.get('autoRestartOnCrash')) {
    console.log('[Lifecycle] Crash supervision disabled in config');
  }

  if (config.get('autoStartOnBoot')) {
    if (!isTaskInstalled()) {
      console.log('[Lifecycle] Installing logon task...');
      const result = await installAutoStart();
      if (!result.ok) console.warn('[Lifecycle] Auto-start install failed:', result.reason);
    } else {
      console.log('[Lifecycle] Auto-start task already installed');
    }
  } else {
    await syncAutoStart(false);
  }
}

export async function startDaemon(): Promise<void> {
  const lock = acquireInstanceLock();
  if (!lock.ok) {
    console.warn(`[Lifecycle] Another JetDesk instance is already running (pid ${lock.existingPid}). Opening console.`);
    openConsole();
    // Exit code 2 tells the watchdog not to restart this instance.
    setTimeout(() => process.exit(2), 250);
    return;
  }

  clearGracefulExit();

  // A stale lock file must not hide another service that owns the ports.
  if (!(await ensurePortsAvailable())) {
    openConsole();
    setTimeout(() => process.exit(2), 250);
    return;
  }

  console.log('[Daemon] Starting JetDesk Daemon...');

  // 1. Windows input abstraction (SendInput via koffi).
  initInput();

  // Warm the message router so the first pairing message does not pay the
  // module-loading cost and registration errors surface at startup.
  try {
    const { initRouter } = await import('../protocol/router.js');
    await initRouter();
  } catch (error) {
    console.error('[Lifecycle] Router initialization failed:', error);
  }

  // 2. TLS certificate (self-signed, stable across restarts).
  const creds = ensureTlsCertificate();

  // 3. mDNS advertisement for zero-config discovery.
  startMdns(creds.fingerprint);

  // 4. HTTPS web console + pairing + MJPEG screen.
  httpServer = startHttpServer(creds);

  // 5. Raw TLS control channel.
  tlsServer = startTlsServer(creds);

  // 6. Tray icon and startup registration. These are auxiliary; a tray failure
  // must not take down the control channel.
  try { await initTray(); } catch (error) { console.error('[Lifecycle] Tray init failed:', error); }
  try { await ensureStartupRegistration(); } catch (error) { console.error('[Lifecycle] Startup registration failed:', error); }

  // 7. Clipboard watcher (native Win32 with automatic fallback).
  try { await startClipboardWatcher(); } catch (error) { console.error('[Lifecycle] Clipboard watcher failed:', error); }

  // 8. Optionally open the console when the user launched the app manually.
  const shouldOpenConsole =
    !isBackgroundLaunch() &&
    (config.get('openConsoleOnStart') || process.argv.includes('--open-console'));
  if (shouldOpenConsole) openConsole();

  const ip = getLocalIp();
  config.persistRuntimeMetadata(ip);
  console.log('[Daemon] Startup complete');
  console.log(`[Daemon] Console: https://${ip}:${config.get('httpPort')}/`);
  console.log(`[Daemon] TLS:     tls://${ip}:${config.get('wsPort')}`);

  if (shouldAutoHideConsole()) hideConsoleWindow();
}

export async function stopDaemon(reason = 'shutdown', exitCode = 0, graceful = true): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`[Lifecycle] Stopping daemon (${reason})...`);

  // A graceful exit must not be restarted by the watchdog. A restart request
  // deliberately skips this flag so supervision brings the daemon back.
  if (graceful) markGracefulExit();
  else clearGracefulExit();

  try { stopClipboardWatcher(); } catch { /* ignore */ }
  try { stopAllTelemetry(); } catch { /* ignore */ }
  try { screenStreams.stopAll(); } catch { /* ignore */ }
  try { killAllProcesses(); } catch { /* ignore */ }
  try { inputReleaseAll(); } catch { /* ignore */ }
  try { stopMdns(); } catch { /* ignore */ }
  try { stopTray(); } catch { /* ignore */ }

  await Promise.allSettled([
    new Promise<void>(resolve => {
      if (!httpServer) return resolve();
      httpServer.close(() => resolve());
      setTimeout(resolve, 1500);
    }),
    new Promise<void>(resolve => {
      if (!tlsServer) return resolve();
      tlsServer.close(() => resolve());
      setTimeout(resolve, 1500);
    }),
  ]);

  releaseInstanceLock();
  flushLogs();
  console.log('[Lifecycle] Shutdown complete');
  setTimeout(() => process.exit(exitCode), 150);
}

export async function restartDaemon(reason = 'manual restart'): Promise<void> {
  const command = resolveStartCommand();

  // When running under the watchdog, exit with a failure code and let the
  // supervisor relaunch us. This preserves the crash-restart chain.
  if (process.env.JETDESK_WATCHDOG === '1') {
    await stopDaemon(reason, 1, false);
    return;
  }

  // Launched directly: let a detached helper wait for our ports/lock to be
  // released, then start a fresh process.
  try {
    const { spawn } = await import('child_process');
    const exe = command.exe.replace(/'/g, "''");
    const args = [...command.args, '--background'].join(' ');
    const script =
      `Start-Sleep -Milliseconds 1500; ` +
      `Start-Process -FilePath '${exe}' -ArgumentList '${args.replace(/'/g, "''")}' -WindowStyle Hidden`;
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script,
    ], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch (error) {
    console.warn('[Lifecycle] Could not spawn replacement process:', error);
  }

  await stopDaemon(reason, 0, true);
}

export function installCrashHandlers(): void {
  process.on('uncaughtException', (error) => {
    console.error('[Lifecycle] Uncaught exception:', error);
    try {
      // Do not release the lock or mark a graceful exit: the watchdog should
      // restart the daemon from a clean process.
      flushLogs();
    } catch { /* ignore */ }
    setTimeout(() => process.exit(1), 100);
  });

  process.on('unhandledRejection', (reason) => {
    // Rejections are logged but not fatal; a single failed shell/PowerShell
    // operation must not take down an active remote session.
    console.error('[Lifecycle] Unhandled rejection:', reason);
  });

  const shutdown = (signal: string) => {
    void stopDaemon(signal, 0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGBREAK', () => shutdown('SIGBREAK'));

  process.on('exit', () => {
    try { releaseInstanceLock(); } catch { /* ignore */ }
  });
}
