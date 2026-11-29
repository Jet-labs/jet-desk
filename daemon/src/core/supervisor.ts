/**
 * Windows startup + crash supervision.
 *
 * The daemon is meant to behave like a background service. Two mechanisms are
 * installed:
 *
 * 1. A scheduled task at logon, so the PC is reachable after a reboot.
 * 2. A watchdog mode (`--watchdog`) supervised by that task. The watchdog
 *    relaunches the daemon after a crash and exits when the user explicitly
 *    chooses "Exit JetDesk".
 *
 * The old registry Run key is kept as a fallback for systems where the task
 * scheduler refuses user-level task creation.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { CONFIG_DIR, config } from '../config/index.js';

const TASK_NAME = process.env.JETDESK_TASK_NAME || 'JetDeskDaemon';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_VALUE = process.env.JETDESK_RUN_VALUE || 'JetDeskDaemon';
const STARTUP_DIR = process.env.APPDATA
  ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
  : path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const STARTUP_LINK = path.join(STARTUP_DIR, 'JetDeskDaemon.lnk');
export const STOP_FLAG = path.join(CONFIG_DIR, 'stop.flag');
export const PID_FILE = path.join(CONFIG_DIR, 'daemon.pid');

export interface StartCommand {
  exe: string;
  args: string[];
  standalone: boolean;
}

function execHidden(file: string, args: string[], timeout = 10_000): { ok: boolean; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(file, args, {
      windowsHide: true,
      timeout,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stdout: stdout || '', stderr: '' };
  } catch (error: any) {
    return { ok: false, stdout: error?.stdout || '', stderr: error?.stderr || error?.message || String(error) };
  }
}

/**
 * Resolve the command that should be scheduled.
 * In development we deliberately return `standalone: false`; developers should
 * not end up with a nodemon process in their Windows startup list.
 */
export function resolveStartCommand(): StartCommand {
  const envExe = process.env.JETDESK_EXE;
  if (envExe && fs.existsSync(envExe)) {
    return { exe: envExe, args: [], standalone: true };
  }

  if (process.execPath.toLowerCase().endsWith('jetdeskdaemon.exe')) {
    return { exe: process.execPath, args: [], standalone: true };
  }

  // caxa: the JS process runs inside an extracted node binary. The outer
  // executable is the parent process and is what must be scheduled.
  const looksBundled = __dirname.includes('caxa') || process.argv.some(a => a.includes('caxa'));
  if (looksBundled) {
    const result = execHidden('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `(Get-Process -Id ${process.ppid} -ErrorAction Stop).Path`,
    ]);
    const parent = result.stdout.trim();
    if (parent && parent.toLowerCase().endsWith('.exe')) {
      return { exe: parent, args: [], standalone: true };
    }

    // Last-resort bundled lookup: the wrapper is usually beside the snapshot.
    const candidates = [
      path.join(path.dirname(process.execPath), 'JetDeskDaemon.exe'),
      path.resolve(process.cwd(), 'JetDeskDaemon.exe'),
      path.resolve(process.cwd(), '..', 'JetDeskDaemon.exe'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return { exe: candidate, args: [], standalone: true };
      }
    }
  }

  // A plain `node.exe` process is a development run. Never install auto-start
  // for nodemon/tsx; doing so once created a registry entry pointing at the
  // wrong executable.
  const entry = path.resolve(__dirname, '..', 'index.js');
  return { exe: process.execPath, args: [entry], standalone: false };
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildTaskXml(command: StartCommand, withWatchdog: boolean): string {
  const args = [...command.args, ...(withWatchdog ? ['--watchdog'] : []), '--background'].join(' ');
  const restartPolicy = withWatchdog
    ? `<RestartOnFailure>\n      <Interval>PT1M</Interval>\n      <Count>999</Count>\n    </RestartOnFailure>`
    : '';
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>JetDesk remote workstation service (auto-start and crash restart)</Description>
    <URI>\\${TASK_NAME}</URI>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    ${restartPolicy}
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlEscape(command.exe)}</Command>
      <Arguments>${xmlEscape(args)}</Arguments>
      <WorkingDirectory>${xmlEscape(path.dirname(command.exe))}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>`;
}

let taskCache: { at: number; value: boolean } | null = null;
let registryCache: { at: number; value: boolean } | null = null;

export function isTaskInstalled(force = false): boolean {
  if (os.platform() !== 'win32') return false;
  const now = Date.now();
  if (!force && taskCache && now - taskCache.at < 5000) return taskCache.value;
  const value = execHidden('schtasks.exe', ['/Query', '/TN', TASK_NAME]).ok;
  taskCache = { at: now, value };
  return value;
}

export function isRegistryRunInstalled(force = false): boolean {
  if (os.platform() !== 'win32') return false;
  const now = Date.now();
  if (!force && registryCache && now - registryCache.at < 5000) return registryCache.value;
  const result = execHidden('reg.exe', ['query', RUN_KEY, '/v', RUN_VALUE]);
  const value = result.ok && result.stdout.includes(RUN_VALUE);
  registryCache = { at: now, value };
  return value;
}

export function isStartupShortcutInstalled(): boolean {
  if (os.platform() !== 'win32') return false;
  try { return fs.existsSync(STARTUP_LINK); } catch { return false; }
}

/**
 * Startup-folder shortcut fallback. Some managed machines disable Run-key
 * entries (or the Task Scheduler denies task creation); the Startup folder is
 * still processed at every interactive logon.
 */
function installStartupShortcut(command: StartCommand, withWatchdog: boolean): boolean {
  if (os.platform() !== 'win32') return false;
  try {
    fs.mkdirSync(STARTUP_DIR, { recursive: true });
    const args = [...command.args, ...(withWatchdog ? ['--watchdog'] : []), '--background'].join(' ');
    const quote = (value: string) => value.replace(/'/g, "''");
    const script = `
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut('${quote(STARTUP_LINK)}')
$sc.TargetPath = '${quote(command.exe)}'
$sc.Arguments = '${quote(args)}'
$sc.WorkingDirectory = '${quote(path.dirname(command.exe))}'
$sc.WindowStyle = 7
$sc.Description = 'JetDesk remote workstation daemon'
$sc.Save()
`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const result = execHidden('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded,
    ], 15_000);
    if (!result.ok) console.warn('[Supervisor] Startup shortcut failed:', result.stderr.trim());
    return result.ok && fs.existsSync(STARTUP_LINK);
  } catch (error) {
    console.warn('[Supervisor] Startup shortcut failed:', error);
    return false;
  }
}

export async function installAutoStart(force = false): Promise<{ ok: boolean; method: 'task' | 'registry' | 'startup' | 'none'; reason?: string }> {
  if (os.platform() !== 'win32') return { ok: false, method: 'none', reason: 'Windows only' };

  const command = resolveStartCommand();
  if (!command.standalone) {
    return { ok: false, method: 'none', reason: 'Auto-start is only installed for the packaged executable' };
  }

  const withWatchdog = config.get('autoRestartOnCrash');
  const xmlPath = path.join(os.tmpdir(), `jetdesk-task-${process.pid}.xml`);
  try {
    // schtasks expects UTF-16 with a BOM for /XML files. Writing UTF-16LE
    // without the BOM makes schtasks interpret the file as ANSI and report
    // "one root element".
    const xml = buildTaskXml(command, withWatchdog);
    fs.writeFileSync(xmlPath, Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(xml, 'utf16le'),
    ]));
    const created = execHidden('schtasks.exe', ['/Create', '/TN', TASK_NAME, '/XML', xmlPath, '/F'], 20_000);
    if (created.ok) {
      // Remove the legacy registry entry so task + Run key cannot both launch.
      execHidden('reg.exe', ['delete', RUN_KEY, '/v', RUN_VALUE, '/f']);
      config.set('autoStartOnBoot', true);
      taskCache = null;
      registryCache = null;
      console.log(`[Supervisor] Installed scheduled task "${TASK_NAME}" → ${command.exe}`);
      return { ok: true, method: 'task' };
    }
    console.warn('[Supervisor] Task creation failed, falling back to registry:', created.stderr);
  } finally {
    try { fs.unlinkSync(xmlPath); } catch { /* ignore */ }
  }

  // Fallback: registry Run key pointing at the watchdog (or directly at the
  // daemon when crash supervision is disabled).
  try {
    const psExe = command.exe.replace(/'/g, "''");
    const extra = withWatchdog ? '--watchdog --background' : '--background';
    const watchdogCommand =
      `powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass ` +
      `-Command "& '${psExe}' ${extra}"`;
    const result = execHidden('reg.exe', [
      'add', RUN_KEY, '/v', RUN_VALUE, '/t', 'REG_SZ', '/d', watchdogCommand, '/f',
    ]);
    // Install both user-level mechanisms. If a managed machine ignores the
    // Run key (StartupApproved policy, disabled entry), the Startup folder
    // shortcut still launches the watchdog at logon. If both fire, the
    // single-instance lock prevents a duplicate daemon.
    const shortcut = installStartupShortcut(command, withWatchdog);
    if (result.ok || shortcut) {
      config.set('autoStartOnBoot', true);
      taskCache = null;
      registryCache = null;
      const method = result.ok ? 'registry' : 'startup';
      console.log(`[Supervisor] Installed ${method === 'registry' ? 'registry Run' : 'Startup folder'} fallback`);
      return { ok: true, method };
    }
    return { ok: false, method: 'none', reason: result.stderr };
  } catch (error: any) {
    return { ok: false, method: 'none', reason: error?.message || String(error) };
  }
}

export async function uninstallAutoStart(): Promise<void> {
  if (os.platform() !== 'win32') return;
  if (isTaskInstalled(true)) {
    execHidden('schtasks.exe', ['/Delete', '/TN', TASK_NAME, '/F']);
  }
  execHidden('reg.exe', ['delete', RUN_KEY, '/v', RUN_VALUE, '/f']);
  try { fs.unlinkSync(STARTUP_LINK); } catch { /* ignore */ }
  taskCache = null;
  registryCache = null;
  config.set('autoStartOnBoot', false);
  console.log('[Supervisor] Auto-start removed');
}

export async function syncAutoStart(enabled: boolean, force = false): Promise<void> {
  if (enabled) {
    if (force || (!isTaskInstalled() && !isRegistryRunInstalled() && !isStartupShortcutInstalled())) {
      await installAutoStart(force);
    } else {
      config.set('autoStartOnBoot', true);
    }
  } else {
    await uninstallAutoStart();
  }
}

export function getAutoStartStatus(): {
  installed: boolean;
  method: 'task' | 'registry' | 'startup' | 'none';
  enabled: boolean;
  registry: boolean;
  startupShortcut: boolean;
} {
  const task = isTaskInstalled();
  const registry = isRegistryRunInstalled();
  const startupShortcut = isStartupShortcutInstalled();
  return {
    installed: task || registry || startupShortcut,
    method: task ? 'task' : registry ? 'registry' : startupShortcut ? 'startup' : 'none',
    enabled: config.get('autoStartOnBoot'),
    registry,
    startupShortcut,
  };
}

export function markGracefulExit(): void {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(STOP_FLAG, new Date().toISOString(), { mode: 0o600 });
  } catch { /* ignore */ }
}

export function clearGracefulExit(): void {
  try { fs.unlinkSync(STOP_FLAG); } catch { /* ignore */ }
}

export function gracefulExitRequested(): boolean {
  return fs.existsSync(STOP_FLAG);
}

// ─── Single instance ────────────────────────────────────────────────────────

function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function bootEpochMs(): number {
  return Math.round(Date.now() - os.uptime() * 1000);
}

function readLockFile(): { pid: number; boot: number } | null {
  try {
    if (!fs.existsSync(PID_FILE)) return null;
    const raw = fs.readFileSync(PID_FILE, 'utf-8').trim();
    const parsed = JSON.parse(raw);
    if (parsed && Number.isInteger(parsed.pid) && parsed.pid > 0) {
      return { pid: parsed.pid, boot: Number(parsed.boot) || 0 };
    }
  } catch { /* legacy numeric PID or corrupt file */ }
  try {
    const pid = Number(fs.readFileSync(PID_FILE, 'utf-8').trim());
    return Number.isInteger(pid) && pid > 0 ? { pid, boot: 0 } : null;
  } catch {
    return null;
  }
}

function lockBelongsToThisBoot(lock: { pid: number; boot: number }): boolean {
  if (!lock.boot) {
    // Legacy numeric lock: a file older than this boot cannot be ours.
    try { return fs.statSync(PID_FILE).mtimeMs >= bootEpochMs() - 120_000; } catch { return false; }
  }
  return Math.abs(lock.boot - bootEpochMs()) < 120_000;
}

function createLockAtomically(): boolean {
  const temp = `${PID_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ pid: process.pid, boot: bootEpochMs() }), { mode: 0o600 });
  try {
    // Hard-link creation is atomic: exactly one process can create PID_FILE.
    fs.linkSync(temp, PID_FILE);
    return true;
  } catch (error: any) {
    if (error?.code === 'EEXIST') return false;
    // Some filesystems do not support hard links. COPYFILE_EXCL uses
    // CREATE_NEW on Windows and is also an atomic existence check.
    try {
      fs.copyFileSync(temp, PID_FILE, fs.constants.COPYFILE_EXCL);
      return true;
    } catch (copyError: any) {
      if (copyError?.code === 'EEXIST') return false;
      throw copyError;
    }
  } finally {
    try { fs.unlinkSync(temp); } catch { /* ignore */ }
  }
}

export function acquireInstanceLock(): { ok: boolean; existingPid?: number } {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    for (let attempt = 0; attempt < 4; attempt++) {
      if (createLockAtomically()) return { ok: true };

      const existing = readLockFile();
      if (
        existing &&
        existing.pid !== process.pid &&
        lockBelongsToThisBoot(existing) &&
        pidIsAlive(existing.pid)
      ) {
        return { ok: false, existingPid: existing.pid };
      }
      // Stale or rebooted lock: remove and retry the atomic create.
      try { fs.unlinkSync(PID_FILE); } catch { /* another process won */ }
    }
    const existing = readLockFile();
    return { ok: false, existingPid: existing?.pid };
  } catch (error) {
    console.warn('[Supervisor] Could not acquire instance lock:', error);
    // Fail closed: starting a duplicate daemon is worse than showing the
    // console and asking the user to retry.
    return { ok: false };
  }
}

export function releaseInstanceLock(): void {
  try {
    const existing = readLockFile();
    if (existing?.pid === process.pid) fs.unlinkSync(PID_FILE);
  } catch { /* ignore */ }
}

export function getLockedDaemonPid(): number | null {
  try {
    const existing = readLockFile();
    if (!existing || !lockBelongsToThisBoot(existing) || !pidIsAlive(existing.pid)) return null;
    return existing.pid;
  } catch {
    return null;
  }
}
