import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import {
  resolveStartCommand,
  clearGracefulExit,
  gracefulExitRequested,
  getLockedDaemonPid,
} from './supervisor.js';
import { LOG_DIR, config } from '../config/index.js';

function log(message: string): void {
  const line = `${new Date().toISOString()} [watchdog] ${message}\n`;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, 'watchdog.log'), line, { mode: 0o600 });
  } catch { /* ignore */ }
}

/**
 * Runs in a separate process under the scheduled task. It keeps the daemon
 * alive after a crash but exits cleanly when the tray menu asks for a shutdown.
 */
export function runWatchdog(): void {
  if (!config.get('autoRestartOnCrash')) {
    log('Crash supervision disabled in config; watchdog exiting');
    process.exit(0);
  }

  const command = resolveStartCommand();
  if (!command.standalone) {
    log('Refusing to run watchdog in development mode');
    process.exit(0);
  }

  clearGracefulExit();
  log(`Watchdog started for ${command.exe} (pid ${process.pid})`);

  let child: ReturnType<typeof spawn> | null = null;
  let stopping = false;
  let delayMs = 1000;
  let childStartedAt = 0;

  const stop = () => {
    if (stopping) return;
    stopping = true;
    log('Watchdog stopping');
    try { child?.kill(); } catch { /* ignore */ }
    setTimeout(() => process.exit(0), 500);
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  const launch = () => {
    if (stopping) return;

    child = spawn(command.exe, [...command.args, '--background'], {
      detached: false,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, JETDESK_WATCHDOG: '1' },
    });
    childStartedAt = Date.now();
    log(`Spawned daemon pid ${child.pid}`);

    child.on('error', error => {
      log(`Spawn error: ${error.message}`);
    });

    child.once('close', (code, signal) => {
      const aliveFor = Date.now() - childStartedAt;
      child = null;

      if (stopping) {
        log('Daemon stopped during watchdog shutdown');
        process.exit(0);
      }
      if (gracefulExitRequested()) {
        log('Graceful exit flag set; watchdog exiting');
        process.exit(0);
      }
      // 0 = user-initiated exit; 2 = another instance already owns the lock.
      if (code === 0 || code === 2) {
        log(`Daemon exited with code ${code}; not restarting`);
        process.exit(0);
      }

      // If the caxa wrapper died but its inner node child is still serving,
      // the lock file will point at a live daemon. Do not start a duplicate.
      const livePid = getLockedDaemonPid();
      if (livePid) {
        log(`Another daemon is still alive (pid ${livePid}); watchdog exiting`);
        process.exit(0);
      }

      if (aliveFor > 60_000) delayMs = 1000;
      log(`Daemon exited (code=${code}, signal=${signal}) after ${aliveFor}ms; restart in ${delayMs}ms`);
      setTimeout(launch, delayMs);
      delayMs = Math.min(delayMs * 2, 30_000);
    });
  };

  launch();
}
