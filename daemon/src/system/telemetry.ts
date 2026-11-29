import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { ConnectionContext } from '../security/auth.js';
import { makeMessage } from '../types/protocol.js';
import { config } from '../config/index.js';
import { send } from '../protocol/router.js';

const execFileAsync = promisify(execFile);

// ─── CPU ─────────────────────────────────────────────────────────────────────

let lastCpus = os.cpus();

function getCpuUsage(): number {
  const cpus = os.cpus();
  let idleDiff = 0;
  let totalDiff = 0;

  for (let i = 0; i < cpus.length; i++) {
    const cpu = cpus[i];
    const lastCpu = lastCpus[i];
    const idle = cpu.times.idle - (lastCpu ? lastCpu.times.idle : 0);
    let total = 0;
    for (const type in cpu.times) {
      total += cpu.times[type as keyof typeof cpu.times] - (lastCpu ? lastCpu.times[type as keyof typeof cpu.times] : 0);
    }
    idleDiff += idle;
    totalDiff += total;
  }

  lastCpus = cpus;
  if (totalDiff === 0) return 0;
  return Math.max(0, Math.min(100, Math.round(100 - (100 * idleDiff) / totalDiff)));
}

// ─── Network ─────────────────────────────────────────────────────────────────

function getNetworkInfo() {
  const nets = os.networkInterfaces();
  for (const [name, iface] of Object.entries(nets)) {
    if (!iface) continue;
    const ipv4 = iface.find(i => i.family === 'IPv4' && !i.internal);
    if (ipv4) return { name, ip: ipv4.address, mac: ipv4.mac };
  }
  return { name: 'Offline', ip: '127.0.0.1', mac: '' };
}

// ─── GPU (cached; PowerShell is expensive) ───────────────────────────────────

let gpuInfo = { name: 'Unknown GPU', usage: 0 };
let fetchingGpu = false;
let gpuUpdatedAt = 0;

async function updateGpuInfo(): Promise<void> {
  if (fetchingGpu || os.platform() !== 'win32') return;
  if (Date.now() - gpuUpdatedAt < 30_000) return;
  fetchingGpu = true;
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_VideoController | Select-Object -First 1 -ExpandProperty Name'],
      { timeout: 5000, windowsHide: true },
    );
    const name = stdout.trim().split(/\r?\n/)[0];
    if (name) gpuInfo = { ...gpuInfo, name };
    gpuUpdatedAt = Date.now();
  } catch {
    // Graceful degrade on headless/VM systems.
  } finally {
    fetchingGpu = false;
  }
}

void updateGpuInfo();

// ─── Snapshot ────────────────────────────────────────────────────────────────

export function getTelemetrySnapshot() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const net = getNetworkInfo();

  return {
    cpu: getCpuUsage(),
    cores: os.cpus().length,
    ram: {
      used: usedMem,
      total: totalMem,
      percent: totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0,
    },
    gpu: gpuInfo,
    network: net,
    hostname: os.hostname(),
    platform: `${os.type()} ${os.release()}`,
    uptime: os.uptime(),
    daemonUptime: process.uptime(),
    load: os.loadavg(),
  };
}

// ─── Subscription loop ───────────────────────────────────────────────────────

const telemetrySubscribers = new Map<string, { ctx: ConnectionContext; interval: NodeJS.Timeout }>();

export function startTelemetry(ctx: ConnectionContext, intervalMs?: number): void {
  if (telemetrySubscribers.has(ctx.id)) return;

  const interval = Math.max(500, intervalMs ?? config.get('telemetryIntervalMs'));
  const tick = () => {
    if (ctx.socket.destroyed) {
      stopTelemetry(ctx);
      return;
    }
    // Fire-and-forget; the snapshot is synchronous apart from the cached GPU.
    send(ctx, makeMessage('system.telemetry.data', getTelemetrySnapshot()));
    void updateGpuInfo();
  };

  const timer = setInterval(tick, interval);
  telemetrySubscribers.set(ctx.id, { ctx, interval: timer });
  tick();
  console.log(`[Telemetry] Started for ${ctx.id} (${interval}ms)`);
}

export function stopTelemetry(ctx: ConnectionContext): void {
  const sub = telemetrySubscribers.get(ctx.id);
  if (!sub) return;
  clearInterval(sub.interval);
  telemetrySubscribers.delete(ctx.id);
  console.log(`[Telemetry] Stopped for ${ctx.id}`);
}

export function stopAllTelemetry(): void {
  for (const sub of telemetrySubscribers.values()) clearInterval(sub.interval);
  telemetrySubscribers.clear();
}
