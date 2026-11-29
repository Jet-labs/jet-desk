import express, { Request, Response, NextFunction } from 'express';
import https from 'https';
import os from 'os';
import { TlsCredentials, getLocalIp } from '../security/tls.js';
import { generateQrCode, validateSessionToken, getPairingStats } from '../security/pairing.js';
import { getConnectionsSummary, disconnectDevice } from '../security/auth.js';
import { config, CustomRemoteConfig } from '../config/index.js';
import { captureFrame } from '../capture/screen.js';
import { renderConsole } from './console.js';
import { getLogEntries, getUptime } from './logger.js';
import { getAutoStartStatus, syncAutoStart } from '../core/supervisor.js';
import { getClipboardStatus, setClipboardSyncEnabled } from '../system/clipboard.js';
import { screenStreams } from '../features/screen.handlers.js';
import { listInstalledApps, listWindows } from '../system/windows.js';
import { getTelemetrySnapshot } from '../system/telemetry.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isLoopback(req: Request): boolean {
  const ip = req.socket.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function tokenFromRequest(req: Request): string {
  const fromQuery = typeof req.query.token === 'string' ? req.query.token : '';
  if (fromQuery) return fromQuery;
  const header = req.headers['x-jetdesk-console-token'];
  if (typeof header === 'string') return header;
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\s*)jetdesk_console=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

function consoleAllowed(req: Request): boolean {
  if (isLoopback(req)) return true;
  if (!config.get('allowLanConsole')) return false;
  return tokenFromRequest(req) === config.get('consoleToken');
}

function requireApiAuth(req: Request, res: Response): string | null {
  const token = (req.headers['x-session-token'] as string) || '';
  if (!token) {
    res.status(401).json({ error: 'Missing session token' });
    return null;
  }
  const deviceId = validateSessionToken(token);
  if (!deviceId) {
    res.status(403).json({ error: 'Invalid or expired session token' });
    return null;
  }
  return deviceId;
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ─── HTTP server ─────────────────────────────────────────────────────────────

export function startHttpServer(creds: TlsCredentials): https.Server {
  const app = express();
  const port = config.get('httpPort');

  app.disable('x-powered-by');

  // Security headers for the management console.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // ── Console authentication ────────────────────────────────────────────────
  // The console is local-only by default. A LAN console requires an explicit
  // opt-in and the per-install token. This closes the old hole where any LAN
  // visitor could generate a pairing PIN and take over the PC.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/health') return next();
    // The MJPEG endpoint authenticates with its own session token and is used
    // by LAN clients; it is not part of the console UI.
    if (req.path === '/screen') return next();
    if (consoleAllowed(req)) return next();

    res.status(403);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><head><meta charset="utf-8"><title>JetDesk — Local access required</title>
      <style>body{font-family:system-ui,sans-serif;background:#171717;color:#fafafa;display:grid;place-items:center;min-height:100vh;margin:0}
      .card{max-width:520px;padding:32px;border:1px solid #2e2e2e;border-radius:16px;background:#1c1c1c}
      h1{font-size:20px;font-weight:500;margin:0 0 8px}p{color:#b4b4b4;line-height:1.6;margin:8px 0}
      code{color:#3ecf8e;font-family:Consolas,monospace}</style></head>
      <body><div class="card"><h1>Local access required</h1>
      <p>The JetDesk management console can only be opened on the PC itself.</p>
      <p>Open the tray menu on the desktop and choose <strong>Open Console</strong>, or enable
      <code>Allow LAN console</code> in Settings and use the tokenized link.</p></div></body></html>`);
  });

  // Parse bodies only after the caller has passed the console guard.
  app.use(express.json({ limit: '1mb' }));

  // CSRF guard for local state-changing calls. Browsers always send Origin for
  // cross-origin POST/PATCH/DELETE; reject anything that is not same-origin.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (!origin) return next(); // curl / tray / same-origin navigations
    try {
      const parsed = new URL(origin);
      if (parsed.host !== req.headers.host) {
        res.status(403).json({ error: 'Cross-origin console request rejected' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'Invalid Origin header' });
      return;
    }
    next();
  });

  // Drop the console token into a cookie for loopback access.
  app.get('/', (req: Request, res: Response) => {
    if (typeof req.query.token === 'string' && req.query.token === config.get('consoleToken')) {
      res.setHeader('Set-Cookie', `jetdesk_console=${encodeURIComponent(req.query.token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`);
      res.redirect('/');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderConsole());
  });

  app.get('/console', (_req, res) => res.redirect('/'));

  // ── API: status ───────────────────────────────────────────────────────────
  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.get('/api/status', (_req, res) => {
    res.json({
      ok: true,
      hostname: os.hostname(),
      daemonVersion: config.get('daemonVersion'),
      pairedDevices: config.get('pairedDevices').length,
      activeConnections: getConnectionsSummary().length,
      localIp: getLocalIp(),
      wsPort: config.get('wsPort'),
      httpPort: config.get('httpPort'),
      uptime: getUptime(),
      autoStart: getAutoStartStatus(),
      clipboard: getClipboardStatus(),
      screen: screenStreams.stats(),
      pairing: getPairingStats(),
      telemetry: getTelemetrySnapshot(),
    });
  });

  app.get('/api/connections', (_req, res) => {
    res.json({ connections: getConnectionsSummary() });
  });

  // ── API: paired devices ───────────────────────────────────────────────────
  app.get('/api/devices', (_req, res) => {
    res.json({
      devices: config.get('pairedDevices').map(device => ({
        ...device,
        tokenHash: undefined,
      })),
    });
  });

  app.patch('/api/devices/:id', (req: Request<{ id: string }>, res: Response) => {
    const name = req.body?.deviceName;
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'deviceName is required' });
      return;
    }
    config.updatePairedDevice(req.params.id, { deviceName: name.trim().slice(0, 80) });
    res.json({ ok: true });
  });

  app.delete('/api/devices/:id', (req: Request<{ id: string }>, res: Response) => {
    // Removing the device removes the only copy of its token hash, so the
    // token becomes invalid immediately. Also drop any live socket.
    config.removePairedDevice(req.params.id);
    disconnectDevice(req.params.id);
    res.json({ ok: true });
  });

  // ── API: pairing ──────────────────────────────────────────────────────────
  app.get('/api/pair/generate', async (_req, res) => {
    try {
      const { qr, pin, payload } = await generateQrCode(creds.fingerprint);
      console.log(`[Pairing] PIN generated (expires in 5 minutes)`);
      res.json({ qr, pin, payload });
    } catch (error) {
      console.error('[HTTP] /api/pair/generate error:', error);
      res.status(500).json({ error: 'Failed to generate QR code' });
    }
  });

  // Legacy pairing page redirects to the console pairing view.
  app.get('/pair', (req, res) => {
    const token = typeof req.query.token === 'string' ? `&token=${encodeURIComponent(req.query.token)}` : '';
    res.redirect(`/?page=pairing${token}`);
  });

  // ── API: config ───────────────────────────────────────────────────────────
  app.get('/api/config', (_req, res) => {
    res.json(config.getPublicSettings());
  });

  app.patch('/api/config', async (req, res) => {
    const body = req.body || {};

    const numberFields: Array<[string, number, number, string]> = [
      ['screenCaptureFps', 1, 30, 'screenCaptureFps'],
      ['screenCaptureQuality', 10, 95, 'screenCaptureQuality'],
      ['screenCaptureScale', 0.2, 1, 'screenCaptureScale'],
      ['clipboardPollMs', 250, 10_000, 'clipboardPollMs'],
      ['telemetryIntervalMs', 500, 30_000, 'telemetryIntervalMs'],
      ['inputRateLimitPerSecond', 60, 2000, 'inputRateLimitPerSecond'],
    ];
    for (const [key, min, max, configKey] of numberFields) {
      if (body[key] === undefined) continue;
      const value = Number(body[key]);
      if (!Number.isFinite(value)) {
        res.status(400).json({ error: `${key} must be a number` });
        return;
      }
      config.set(configKey as any, Math.min(max, Math.max(min, value)));
    }

    if (body.logLevel !== undefined) {
      if (!['debug', 'info', 'warn', 'error'].includes(body.logLevel)) {
        res.status(400).json({ error: 'Invalid logLevel' });
        return;
      }
      config.set('logLevel', body.logLevel);
    }

    if (body.allowCustomShellCommands !== undefined) {
      config.set('allowCustomShellCommands', !!body.allowCustomShellCommands);
    }

    if (body.allowedShellCommands !== undefined) {
      if (!Array.isArray(body.allowedShellCommands)) {
        res.status(400).json({ error: 'allowedShellCommands must be an array' });
        return;
      }
      const commands = body.allowedShellCommands
        .filter((value: unknown) => typeof value === 'string' && value.trim())
        .map((value: string) => value.trim().slice(0, 120))
        .slice(0, 200);
      config.set('allowedShellCommands', commands);
    }

    if (body.openConsoleOnStart !== undefined) config.set('openConsoleOnStart', !!body.openConsoleOnStart);
    if (body.allowLanConsole !== undefined) config.set('allowLanConsole', !!body.allowLanConsole);
    const previousCrashSupervision = config.get('autoRestartOnCrash');
    if (body.autoRestartOnCrash !== undefined) config.set('autoRestartOnCrash', !!body.autoRestartOnCrash);
    if (body.clipboardSync !== undefined) setClipboardSyncEnabled(!!body.clipboardSync);
    if (body.autoStartOnBoot !== undefined) await syncAutoStart(!!body.autoStartOnBoot);
    if (
      body.autoRestartOnCrash !== undefined &&
      !!body.autoRestartOnCrash !== previousCrashSupervision &&
      config.get('autoStartOnBoot')
    ) {
      // Rewrite the logon command so it runs (or stops running) the watchdog.
      await syncAutoStart(true, true);
    }

    res.json({ ok: true, config: config.getPublicSettings() });
  });

  // ── API: diagnostics ──────────────────────────────────────────────────────
  app.get('/api/logs', (req, res) => {
    const level = req.query.level;
    const allowed = ['debug', 'info', 'warn', 'error'] as const;
    const filter = allowed.includes(level as any) ? level as typeof allowed[number] : undefined;
    res.json({ logs: getLogEntries(filter) });
  });

  app.get('/api/apps', async (req, res) => {
    const apps = await listInstalledApps(req.query.refresh === '1');
    res.json({ apps });
  });

  app.get('/api/windows', async (_req, res) => {
    const windows = await listWindows(true);
    res.json({ windows });
  });

  // ── API: actions ──────────────────────────────────────────────────────────
  app.post('/api/actions/launch', async (req, res) => {
    const appId = req.body?.appId;
    if (typeof appId !== 'string' || !appId) {
      res.status(400).json({ error: 'appId is required' });
      return;
    }
    const { launchAppById } = await import('../system/windows.js');
    const result = await launchAppById(appId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/actions/window', async (req, res) => {
    const { action, hwnd } = req.body || {};
    if (typeof hwnd !== 'string' || !hwnd) {
      res.status(400).json({ error: 'hwnd is required' });
      return;
    }
    const windows = await import('../system/windows.js');
    if (action === 'focus') windows.focusWindow(hwnd);
    else if (action === 'minimize') windows.minimizeWindow(hwnd);
    else if (action === 'maximize') windows.maximizeWindow(hwnd);
    else if (action === 'close') windows.closeWindow(hwnd);
    else {
      res.status(400).json({ error: 'Unknown window action' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/actions/restart', async (_req, res) => {
    res.json({ ok: true });
    const { restartDaemon } = await import('../core/lifecycle.js');
    setTimeout(() => { void restartDaemon('console'); }, 200);
  });

  app.post('/api/actions/shutdown', async (_req, res) => {
    res.json({ ok: true });
    const { stopDaemon } = await import('../core/lifecycle.js');
    setTimeout(() => { void stopDaemon('console'); }, 200);
  });

  // ── Legacy endpoints (kept for mobile compatibility) ─────────────────────
  app.get('/status', (_req, res) => {
    res.json({
      ok: true,
      hostname: os.hostname(),
      daemonVersion: config.get('daemonVersion'),
      pairedDevices: config.get('pairedDevices').length,
      localIp: getLocalIp(),
      wsPort: config.get('wsPort'),
    });
  });

  app.get('/devices', (_req, res) => {
    res.json({ devices: config.get('pairedDevices').map(d => ({ ...d, tokenHash: undefined })) });
  });

  app.delete('/devices/:id', (req, res) => {
    config.removePairedDevice(req.params.id);
    disconnectDevice(req.params.id);
    res.json({ ok: true });
  });

  // ── Screen capture stream (MJPEG) ─────────────────────────────────────────
  app.get('/screen', async (req, res) => {
    const token = (req.headers['x-session-token'] as string) || (typeof req.query.token === 'string' ? req.query.token : '');
    if (!token) {
      res.status(401).json({ error: 'Missing session token' });
      return;
    }
    const deviceId = validateSessionToken(token);
    if (!deviceId) {
      res.status(403).json({ error: 'Invalid or expired session token' });
      return;
    }

    const fps = Math.min(Number(req.query.fps) || config.get('screenCaptureFps'), 30);
    const quality = Math.min(Number(req.query.quality) || config.get('screenCaptureQuality'), 95);
    const scale = Math.min(Number(req.query.scale) || config.get('screenCaptureScale'), 1.0);

    res.setHeader('Content-Type', 'multipart/x-mixed-replace; boundary=jetdesk_frame');
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    console.log(`[HTTP] Screen stream started — ${fps}fps q=${quality} scale=${scale}`);
    let running = true;
    req.on('close', () => { running = false; });

    while (running) {
      const start = Date.now();
      try {
        const frame = await captureFrame({ quality, scale });
        if (!running) break;
        res.write(`--jetdesk_frame\r\nContent-Type: image/${frame.format}\r\nContent-Length: ${frame.buffer.length}\r\n\r\n`);
        res.write(frame.buffer);
        res.write('\r\n');
        const delay = Math.max(0, 1000 / fps - (Date.now() - start));
        if (delay > 0) await sleep(delay);
      } catch (error) {
        if (running) console.error('[HTTP] Screen capture error:', error);
        break;
      }
    }
    res.end();
    console.log('[HTTP] Screen stream ended');
  });

  // ── Custom remotes CRUD (legacy HTTP API) ────────────────────────────────
  app.get('/api/remotes/all', (_req, res) => {
    res.json({ remotes: config.listCustomRemotes() });
  });

  app.post('/api/remotes', (req, res) => {
    const body = req.body as Partial<CustomRemoteConfig>;
    if (!body.name || !body.icon || !Array.isArray(body.buttons)) {
      res.status(400).json({ error: 'Missing required fields: name, icon, buttons' });
      return;
    }
    const remote: CustomRemoteConfig = {
      id: body.id || `remote-${Date.now()}`,
      name: body.name.slice(0, 80),
      icon: body.icon.slice(0, 40),
      columns: Math.max(2, Math.min(4, body.columns ?? 3)),
      enabled: body.enabled !== false,
      buttons: body.buttons,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    config.addCustomRemote(remote);
    res.json({ ok: true, remote });
  });

  app.patch('/api/remotes/:id', (req, res) => {
    const existing = config.getCustomRemote(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Remote not found' });
      return;
    }
    const body = req.body as Partial<CustomRemoteConfig>;
    const updates: Partial<CustomRemoteConfig> = { updatedAt: Date.now() };
    if (body.name !== undefined) updates.name = String(body.name).slice(0, 80);
    if (body.icon !== undefined) updates.icon = String(body.icon).slice(0, 40);
    if (body.columns !== undefined) updates.columns = Math.max(2, Math.min(4, Number(body.columns) || 3));
    if (body.enabled !== undefined) updates.enabled = !!body.enabled;
    if (body.buttons !== undefined) updates.buttons = body.buttons;
    config.updateCustomRemote(req.params.id, updates);
    res.json({ ok: true });
  });

  app.delete('/api/remotes/:id', (req, res) => {
    config.removeCustomRemote(req.params.id);
    res.json({ ok: true });
  });

  // ── JSON error handler ────────────────────────────────────────────────────
  app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[HTTP] Unhandled request error:', error);
    if (res.headersSent) return;
    res.status(500).json({ error: 'Internal server error' });
  });

  // ── Start ─────────────────────────────────────────────────────────────────
  const server = https.createServer({ cert: creds.cert, key: creds.key, minVersion: 'TLSv1.2' }, app);

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`[HTTP] Port ${port} is already in use. Another JetDesk instance may be running.`);
      // Exit code 2 tells the watchdog not to restart this losing instance.
      setTimeout(() => process.exit(2), 150);
      return;
    }
    console.error('[HTTP] Server error:', error);
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`[HTTP] Server listening on https://0.0.0.0:${port}`);
    console.log(`[HTTP] Console: https://127.0.0.1:${port}/ (local only)`);
  });

  return server;
}
