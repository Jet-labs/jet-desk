import { spawn, execFile, ChildProcessWithoutNullStreams } from 'child_process';
import os from 'os';
import { ConnectionContext } from '../security/auth.js';
import { makeMessage } from '../types/protocol.js';
import { config } from '../config/index.js';
import { send } from '../protocol/router.js';

interface RunningProcess {
  child: ChildProcessWithoutNullStreams;
  ctxId: string;
  startedAt: number;
  bytes: number;
}

const activeProcesses = new Map<string, RunningProcess>();
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

function quoteWinArg(arg: string): string {
  if (!/[\s"&|<>^]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

function buildCommandLine(cmd: string, args: string[]): string {
  return [cmd, ...args].map(quoteWinArg).join(' ');
}

function extractExecutable(commandLine: string): string {
  const trimmed = commandLine.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/^"([^"]+)"|^(\S+)/);
  return (match?.[1] || match?.[2] || '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
}

export function handleShellExec(
  ctx: ConnectionContext,
  cmd: string,
  args: string[],
  processId: string,
  options: { command?: string; cwd?: string } = {},
): void {
  const allowed = config.get('allowedShellCommands').map(c =>
    c.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase(),
  );
  const allowCustom = config.get('allowCustomShellCommands');
  const commandLine = options.command?.trim() || buildCommandLine(cmd, args);
  const executable = extractExecutable(commandLine);

  if (!allowCustom && !allowed.includes(executable) && !allowed.includes(cmd.toLowerCase())) {
    send(ctx, makeMessage('system.shell.output', {
      processId,
      stream: 'stderr',
      data: `[Error] Command not allowed: ${executable || cmd}\nAdd it to allowedShellCommands or enable custom commands.\n`,
    }));
    send(ctx, makeMessage('system.shell.exit', { processId, code: -1 }));
    return;
  }

  if (!commandLine) {
    send(ctx, makeMessage('system.shell.exit', { processId, code: -1 }));
    return;
  }

  try {
    const isWin = os.platform() === 'win32';
    const child = isWin
      ? spawn('cmd.exe', ['/d', '/s', '/c', commandLine], {
        cwd: options.cwd,
        windowsHide: true,
        env: { ...process.env, JETDESK_REMOTE: '1' },
      })
      : spawn('/bin/sh', ['-c', commandLine], {
        cwd: options.cwd,
        env: { ...process.env, JETDESK_REMOTE: '1' },
      });

    const entry: RunningProcess = { child, ctxId: ctx.id, startedAt: Date.now(), bytes: 0 };
    activeProcesses.set(processId, entry);

    const emit = (stream: 'stdout' | 'stderr', data: Buffer) => {
      entry.bytes += data.length;
      if (entry.bytes > MAX_OUTPUT_BYTES) {
        send(ctx, makeMessage('system.shell.output', {
          processId,
          stream,
          data: '\n[Output limit reached; process terminated]\n',
        }));
        handleShellKill(processId);
        return;
      }
      send(ctx, makeMessage('system.shell.output', { processId, stream, data: data.toString() }));
    };

    child.stdout.on('data', data => emit('stdout', data));
    child.stderr.on('data', data => emit('stderr', data));

    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      activeProcesses.delete(processId);
      send(ctx, makeMessage('system.shell.exit', { processId, code: code ?? -1, signal: signal ?? null }));
    });

    child.on('error', (error: Error) => {
      activeProcesses.delete(processId);
      send(ctx, makeMessage('system.shell.output', {
        processId,
        stream: 'stderr',
        data: `[Spawn Error] ${error.message}\n`,
      }));
      send(ctx, makeMessage('system.shell.exit', { processId, code: -1 }));
    });
  } catch (error: any) {
    send(ctx, makeMessage('system.shell.output', {
      processId,
      stream: 'stderr',
      data: `[Init Error] ${error?.message || String(error)}\n`,
    }));
    send(ctx, makeMessage('system.shell.exit', { processId, code: -1 }));
  }
}

export function handleShellKill(processId: string): void {
  const entry = activeProcesses.get(processId);
  if (!entry) return;
  const pid = entry.child.pid;
  activeProcesses.delete(processId);

  try {
    if (os.platform() === 'win32' && pid) {
      // Kill the entire tree (cmd.exe → child process).
      execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => { /* ignore */ });
    } else {
      entry.child.kill('SIGTERM');
      setTimeout(() => { try { entry.child.kill('SIGKILL'); } catch { /* ignore */ } }, 1500).unref?.();
    }
  } catch (error) {
    console.warn('[Shell] Kill failed:', error);
  }
}

export function killProcessesForConnection(ctxId: string): void {
  for (const [processId, entry] of activeProcesses) {
    if (entry.ctxId === ctxId) handleShellKill(processId);
  }
}

export function killAllProcesses(): void {
  for (const processId of Array.from(activeProcesses.keys())) handleShellKill(processId);
}

export function getAllowedCommands(): string[] {
  return config.get('allowedShellCommands');
}
