import { initLogger } from './server/logger.js';

// Capture all subsequent output before any service module starts.
initLogger({ file: true });

async function main(): Promise<void> {
  if (process.argv.includes('--watchdog')) {
    const { runWatchdog } = await import('./core/watchdog.js');
    runWatchdog();
    return;
  }

  const { installCrashHandlers, startDaemon } = await import('./core/lifecycle.js');
  installCrashHandlers();
  await startDaemon();
}

main().catch(error => {
  console.error('[Daemon] Unhandled startup error:', error);
  process.exit(1);
});
