/**
 * Daemon logger — ring buffer for the web console + optional rotating file sink.
 *
 * The daemon spends most of its life in a hidden console window. File logs are
 * therefore the only durable diagnostic trail after a crash or an unattended
 * restart. Keep the in-memory buffer small; it is for the UI, not archiving.
 */

import fs from 'fs';
import path from 'path';
import { LOG_DIR, config } from '../config/index.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  ts: number;
  level: LogLevel;
  message: string;
}

const MAX_ENTRIES = 800;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_BACKUPS = 3;

const entries: LogEntry[] = [];
let startTime = Date.now();
let fileStream: fs.WriteStream | null = null;
let filePath = '';
let fileBytes = 0;
let initialized = false;

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export function getLogEntries(level?: LogLevel): LogEntry[] {
  if (!level) return entries;
  const min = LEVEL_WEIGHT[level];
  return entries.filter(e => LEVEL_WEIGHT[e.level] >= min);
}

export function getUptime(): number {
  return Date.now() - startTime;
}

export function getLogFilePath(): string {
  return filePath;
}

function formatArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.stack || arg.message;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function push(level: LogLevel, args: unknown[]): void {
  const message = args.map(formatArg).join(' ');
  entries.push({ ts: Date.now(), level, message });
  if (entries.length > MAX_ENTRIES) entries.shift();

  if (!fileStream) return;
  const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${message}\n`;
  fileBytes += Buffer.byteLength(line);
  fileStream.write(line);
  if (fileBytes > MAX_FILE_BYTES) rotateFiles();
}

function rotateFiles(): void {
  try {
    fileStream?.end();
    fileStream = null;
    for (let i = MAX_FILE_BACKUPS - 1; i >= 1; i--) {
      const from = `${filePath}.${i}`;
      const to = `${filePath}.${i + 1}`;
      if (fs.existsSync(from)) fs.renameSync(from, to);
    }
    if (fs.existsSync(filePath)) fs.renameSync(filePath, `${filePath}.1`);
    openFileStream();
  } catch (error) {
    // Logging must never take down the daemon.
    console.error('[Logger] Rotation failed:', error);
  }
}

function openFileStream(): void {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    filePath = path.join(LOG_DIR, 'daemon.log');
    fileBytes = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
    fileStream = fs.createWriteStream(filePath, { flags: 'a', mode: 0o600 });
    fileStream.on('error', () => { fileStream = null; });
  } catch (error) {
    fileStream = null;
    console.warn('[Logger] File logging unavailable:', error);
  }
}

export function initLogger(options: { file?: boolean } = {}): void {
  if (initialized) return;
  initialized = true;
  startTime = Date.now();

  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);
  const origDebug = console.debug.bind(console);

  const threshold = (): LogLevel => {
    const configured = config.get('logLevel') as LogLevel;
    return configured || 'info';
  };

  const shouldLog = (level: LogLevel) => LEVEL_WEIGHT[level] >= LEVEL_WEIGHT[threshold()];

  if (options.file !== false) openFileStream();

  console.log = (...args: unknown[]) => {
    if (shouldLog('info')) push('info', args);
    try { origLog(...args); } catch { /* stdout pipe closed */ }
  };

  console.warn = (...args: unknown[]) => {
    if (shouldLog('warn')) push('warn', args);
    try { origWarn(...args); } catch { /* ignore */ }
  };

  console.error = (...args: unknown[]) => {
    if (shouldLog('error')) push('error', args);
    try { origError(...args); } catch { /* ignore */ }
  };

  console.debug = (...args: unknown[]) => {
    if (shouldLog('debug')) push('debug', args);
    try { origDebug(...args); } catch { /* ignore */ }
  };
}

export function flushLogs(): void {
  try { fileStream?.end(); } catch { /* ignore */ }
  fileStream = null;
}
