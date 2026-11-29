/**
 * Backwards-compatible autostart helpers.
 * The implementation moved to `core/supervisor.ts` (scheduled task + watchdog).
 */

export {
  installAutoStart,
  uninstallAutoStart,
  syncAutoStart,
  getAutoStartStatus,
  isTaskInstalled,
  isRegistryRunInstalled,
} from '../core/supervisor.js';

export async function isAutoStartEnabled(): Promise<boolean> {
  const { getAutoStartStatus } = await import('../core/supervisor.js');
  return getAutoStartStatus().installed;
}

export async function setAutoStart(enable: boolean): Promise<void> {
  const { syncAutoStart } = await import('../core/supervisor.js');
  await syncAutoStart(enable);
}
