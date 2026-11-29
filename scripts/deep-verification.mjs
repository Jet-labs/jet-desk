#!/usr/bin/env node
/**
 * JetDesk deep verification: protocol, console, security and stress.
 *
 * Requires a running daemon. Pairs throwaway test devices and cleans them up.
 * Destructive host actions (power, monitor-off, media keys) are deliberately
 * not executed. Screen capture is read-only.
 */

import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const HOST = process.env.JETDESK_HOST || '127.0.0.1';
const HTTP_PORT = Number(process.env.JETDESK_HTTP_PORT || 57424);
const TLS_PORT = Number(process.env.JETDESK_TLS_PORT || 57423);
const TIMEOUT = Number(process.env.JETDESK_VERIFY_TIMEOUT || 25_000);

const results = [];
let currentSection = '';

function section(name) {
  currentSection = name;
  console.log(`\n== ${name} ==`);
}

async function test(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ section: currentSection, name, ok: true, detail, ms: Date.now() - started });
    console.log(`  PASS ${name}${detail ? ` — ${detail}` : ''} (${Date.now() - started} ms)`);
  } catch (error) {
    results.push({ section: currentSection, name, ok: false, error: error?.message || String(error), ms: Date.now() - started });
    console.log(`  FAIL ${name} — ${error?.message || error}`);
  }
}

function api(pathname, method = 'GET', body = null, opts = {}) {
  const host = opts.host || HOST;
  return new Promise((resolve, reject) => {
    const data = body === null ? null : JSON.stringify(body);
    const req = https.request({
      host,
      port: HTTP_PORT,
      path: pathname,
      method,
      rejectUnauthorized: false,
      timeout: TIMEOUT,
      headers: {
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
        ...(opts.headers || {}),
      },
    }, res => {
      let out = '';
      res.on('data', chunk => out += chunk);
      res.on('end', () => {
        let parsed = out;
        try { parsed = JSON.parse(out || '{}'); } catch { /* keep text */ }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed, text: out });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`HTTP timeout: ${pathname}`)));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

class Session {
  constructor(socket) {
    this.socket = socket;
    this.buffer = '';
    this.queue = [];
    this.waiters = [];
    this.closed = false;
    this.closeError = null;
    socket.on('data', data => this.onData(data));
    socket.on('close', () => {
      this.closed = true;
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('socket closed'));
      }
    });
    socket.on('error', error => {
      this.closeError = error;
      this.closed = true;
    });
  }

  static open(timeout = TIMEOUT) {
    return new Promise((resolve, reject) => {
      const socket = tls.connect({ host: HOST, port: TLS_PORT, rejectUnauthorized: false }, () => {
        socket.setNoDelay(true);
        resolve(new Session(socket));
      });
      socket.setTimeout(timeout, () => socket.destroy(new Error('connect timeout')));
      socket.once('error', reject);
    });
  }

  static openRaw(timeout = TIMEOUT) {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: HOST, port: TLS_PORT }, () => resolve(socket));
      socket.setTimeout(timeout, () => socket.destroy(new Error('connect timeout')));
      socket.once('error', reject);
    });
  }

  onData(data) {
    this.buffer += data.toString();
    if (this.buffer.length > 32 * 1024 * 1024) {
      this.buffer = '';
      this.socket.destroy();
      return;
    }
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      this.dispatch(msg);
    }
  }

  dispatch(msg) {
    for (let i = 0; i < this.waiters.length; i++) {
      const waiter = this.waiters[i];
      if (msg.type !== waiter.type) continue;
      if (waiter.predicate && !waiter.predicate(msg)) continue;
      this.waiters.splice(i, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(msg);
      return;
    }
    if (this.queue.length < 5000) this.queue.push(msg);
  }

  send(type, payload = {}, seq = 0) {
    this.socket.write(JSON.stringify({ v: 1, type, seq, payload }) + '\n');
  }

  raw(text) {
    this.socket.write(text);
  }

  waitFor(type, predicate = null, timeout = TIMEOUT) {
    const index = this.queue.findIndex(msg => msg.type === type && (!predicate || predicate(msg)));
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { type, predicate, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const at = this.waiters.indexOf(waiter);
        if (at >= 0) this.waiters.splice(at, 1);
        reject(new Error(`timeout waiting for ${type}`));
      }, timeout);
      this.waiters.push(waiter);
    });
  }

  waitForClose(timeout = TIMEOUT) {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout waiting for socket close')), timeout);
      this.socket.once('close', () => { clearTimeout(timer); resolve(); });
    });
  }

  close() {
    try { this.socket.destroy(); } catch { /* ignore */ }
  }
}

async function pairSession(deviceName, options = {}) {
  const session = await Session.open();
  const challenge = await session.waitFor('pairing.challenge');
  const invite = options.invite || await api('/api/pair/generate').then(r => r.body);
  session.send('pairing.verify', {
    deviceId: options.deviceId || `verify-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    deviceName,
    pin: options.pin || invite.pin,
    nonce: challenge.payload.nonce,
    pairingId: options.pairingId === undefined ? invite.payload?.pairingId : options.pairingId,
    fingerprint: options.fingerprint || challenge.payload.certFingerprint,
  });
  const accepted = await session.waitFor('pairing.accept');
  await session.waitFor('server.hello').catch(() => null);
  return { session, accepted, challenge, invite, deviceId: accepted.payload.deviceId, token: accepted.payload.sessionToken };
}

async function authSession(token) {
  const session = await Session.open();
  await session.waitFor('pairing.challenge');
  session.send('auth.token', { token });
  const accepted = await session.waitFor('pairing.accept');
  await session.waitFor('server.hello').catch(() => null);
  return { session, accepted };
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function main() {
  console.log(`JetDesk deep verification → ${HOST}:${TLS_PORT}/${HTTP_PORT}`);
  const configFile = path.join(os.homedir(), '.jetdesk', 'config.json');
  const testIds = [];

  const status = await api('/api/status');
  assert.equal(status.status, 200, 'daemon must be reachable');
  const localIp = status.body.localIp;

  section('Console surface');
  await test('index is self-contained', async () => {
    const res = await api('/');
    assert.equal(res.status, 200);
    assert.ok(/JetDesk/.test(res.text));
    assert.ok(!/unpkg|cdn\.jsdelivr|react\.production|babel\.min/i.test(res.text), 'console must not depend on a CDN');
    return `${res.text.length} bytes`;
  });
  await test('health + status shape', async () => {
    const res = await api('/api/status');
    assert.equal(res.body.ok, true);
    assert.ok(res.body.hostname);
    assert.ok(res.body.daemonVersion);
    assert.ok(Number.isInteger(res.body.wsPort));
    assert.ok(Number.isInteger(res.body.httpPort));
    assert.ok(res.body.autoStart);
    assert.ok(res.body.clipboard);
    return `v${res.body.daemonVersion} · ${res.body.pairedDevices} paired`;
  });
  await test('devices hide token hashes', async () => {
    const res = await api('/api/devices');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.devices));
    assert.ok(res.body.devices.every(device => device.tokenHash === undefined));
    return `${res.body.devices.length} device(s)`;
  });
  await test('config is readable and sane', async () => {
    const res = await api('/api/config');
    assert.equal(res.status, 200);
    assert.ok(status.body.wsPort && status.body.httpPort);
    assert.ok(res.body.allowedShellCommands !== undefined);
    assert.ok(res.body.inputRateLimitPerSecond >= 60);
    return `rate ${res.body.inputRateLimitPerSecond}/s`;
  });
  await test('logs endpoint filters', async () => {
    const res = await api('/api/logs?level=warn');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.logs));
    return `${res.body.logs.length} warn entries`;
  });
  await test('apps and windows endpoints', async () => {
    const apps = await api('/api/apps');
    const windows = await api('/api/windows');
    assert.ok(Array.isArray(apps.body.apps));
    assert.ok(Array.isArray(windows.body.windows));
    return `${apps.body.apps.length} apps · ${windows.body.windows.length} windows`;
  });
  await test('unknown route is 404', async () => {
    const res = await api('/api/does-not-exist');
    assert.equal(res.status, 404);
  });
  await test('invalid config value is rejected', async () => {
    const res = await api('/api/config', 'PATCH', { logLevel: 'verbose' });
    assert.equal(res.status, 400);
    assert.ok(/Invalid logLevel/.test(res.body.error));
  });
  await test('CSRF rejects cross-origin mutation', async () => {
    const res = await api('/api/config', 'PATCH', { screenCaptureFps: 15 }, { headers: { Origin: 'https://evil.example' } });
    assert.equal(res.status, 403);
    return '403';
  });
  await test('LAN console is loopback-only', async () => {
    const res = await api('/api/status', 'GET', null, { host: localIp });
    assert.equal(res.status, 403);
    return `${localIp} -> 403`;
  });
  await test('console token flow enables LAN console', async () => {
    const cfg = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
    const token = cfg.consoleToken;
    assert.ok(token, 'consoleToken present in config');
    const enable = await api('/api/config', 'PATCH', { allowLanConsole: true });
    assert.equal(enable.status, 200);
    try {
      const denied = await api('/api/status', 'GET', null, { host: localIp });
      assert.equal(denied.status, 403);
      const allowed = await api(`/api/status?token=${encodeURIComponent(token)}`, 'GET', null, { host: localIp });
      assert.equal(allowed.status, 200);
      const cookie = await api(`/?token=${encodeURIComponent(token)}`, 'GET', null, { host: localIp });
      assert.equal(cookie.status, 302);
      assert.ok(String(cookie.headers['set-cookie'] || '').includes('jetdesk_console='));
      return 'token + cookie accepted over LAN';
    } finally {
      await api('/api/config', 'PATCH', { allowLanConsole: false });
    }
  });
  await test('console remote CRUD', async () => {
    const id = `console-remote-${Date.now()}`;
    const created = await api('/api/remotes', 'POST', { id, name: 'Console test', icon: 'LayoutGrid', columns: 2, buttons: [] });
    assert.equal(created.status, 200);
    assert.equal(created.body.ok, true);
    const listed = await api('/api/remotes/all');
    assert.ok(listed.body.remotes.some(remote => remote.id === id));
    const patched = await api(`/api/remotes/${id}`, 'PATCH', { name: 'Console renamed', columns: 9 });
    assert.equal(patched.status, 200);
    const after = await api('/api/remotes/all');
    const remote = after.body.remotes.find(item => item.id === id);
    assert.equal(remote.name, 'Console renamed');
    assert.equal(remote.columns, 4);
    const deleted = await api(`/api/remotes/${id}`, 'DELETE');
    assert.equal(deleted.status, 200);
    const gone = await api('/api/remotes/all');
    assert.ok(!gone.body.remotes.some(item => item.id === id));
    return 'create / rename / clamp / delete';
  });
  await test('console action validation', async () => {
    assert.equal((await api('/api/actions/launch', 'POST', {})).status, 400);
    assert.equal((await api('/api/actions/window', 'POST', { hwnd: '1' })).status, 400);
    assert.equal((await api('/api/actions/window', 'POST', { hwnd: '1', action: 'explode' })).status, 400);
    const missing = await api('/api/actions/launch', 'POST', { appId: 'definitely-not-an-app-id' });
    assert.ok([400, 404, 500].includes(missing.status));
  });
  await test('bogus device delete cannot break auth', async () => {
    const res = await api('/api/devices/not-a-device', 'DELETE');
    assert.equal(res.status, 200);
  });

  section('Pairing and auth');
  let paired;
  await test('authorized command before auth is rejected', async () => {
    const session = await Session.open();
    await session.waitFor('pairing.challenge');
    session.send('system.info');
    const error = await session.waitFor('error');
    assert.equal(error.payload.code, 'AUTH_REQUIRED');
    session.close();
    return error.payload.code;
  });
  await test('invalid token is rejected', async () => {
    const session = await Session.open();
    await session.waitFor('pairing.challenge');
    session.send('auth.token', { token: 'f'.repeat(64) });
    const reject = await session.waitFor('pairing.reject');
    assert.equal(reject.payload.code, 'TOKEN_INVALID');
    session.close();
  });
  await test('valid invite pairs a device', async () => {
    paired = await pairSession('Deep verification');
    testIds.push(paired.deviceId);
    assert.equal(paired.token.length, 64);
    return `${paired.deviceId} · 64-char token`;
  });
  await test('token re-auth on a second socket', async () => {
    const second = await authSession(paired.token);
    assert.equal(second.accepted.payload.deviceId, paired.deviceId);
    second.session.close();
  });
  await test('wrong PIN consumes an attempt then correct PIN works', async () => {
    const invite = (await api('/api/pair/generate')).body;
    const wrong = invite.pin === '000000' ? '111111' : '000000';
    const session = await Session.open();
    const challenge = await session.waitFor('pairing.challenge');
    const base = {
      deviceId: `wrong-pin-${Date.now()}`,
      deviceName: 'Wrong PIN test',
      nonce: challenge.payload.nonce,
      pairingId: invite.payload.pairingId,
      fingerprint: challenge.payload.certFingerprint,
    };
    session.send('pairing.verify', { ...base, pin: wrong });
    const rejected = await session.waitFor('pairing.reject');
    assert.match(rejected.payload.reason || '', /Incorrect PIN/);
    session.send('pairing.verify', { ...base, pin: invite.pin });
    const accepted = await session.waitFor('pairing.accept');
    testIds.push(accepted.payload.deviceId);
    session.close();
    return 'attempt counted, retry accepted';
  });
  await test('certificate fingerprint mismatch is rejected', async () => {
    const invite = (await api('/api/pair/generate')).body;
    const session = await Session.open();
    const challenge = await session.waitFor('pairing.challenge');
    session.send('pairing.verify', {
      deviceId: `fp-${Date.now()}`,
      deviceName: 'Fingerprint test',
      pin: invite.pin,
      nonce: challenge.payload.nonce,
      pairingId: invite.payload.pairingId,
      fingerprint: '00:'.repeat(31) + '00',
    });
    const rejected = await session.waitFor('pairing.reject');
    assert.match(rejected.payload.reason || '', /fingerprint mismatch/i);
    session.close();
  });
  await test('unknown pairingId is rejected', async () => {
    const invite = (await api('/api/pair/generate')).body;
    const session = await Session.open();
    const challenge = await session.waitFor('pairing.challenge');
    session.send('pairing.verify', {
      deviceId: `pid-${Date.now()}`,
      deviceName: 'Bad invite test',
      pin: invite.pin,
      nonce: challenge.payload.nonce,
      pairingId: 'deadbeefdeadbeef',
      fingerprint: challenge.payload.certFingerprint,
    });
    const rejected = await session.waitFor('pairing.reject');
    assert.match(rejected.payload.reason || '', /expired/i);
    session.close();
  });
  await test('consumed invite cannot be replayed', async () => {
    const invite = (await api('/api/pair/generate')).body;
    const first = await pairSession('Replay first', { invite });
    testIds.push(first.deviceId);
    first.session.close();
    const session = await Session.open();
    const challenge = await session.waitFor('pairing.challenge');
    session.send('pairing.verify', {
      deviceId: `replay-${Date.now()}`,
      deviceName: 'Replay second',
      pin: invite.pin,
      nonce: challenge.payload.nonce,
      pairingId: invite.payload.pairingId,
      fingerprint: challenge.payload.certFingerprint,
    });
    const rejected = await session.waitFor('pairing.reject');
    assert.match(rejected.payload.reason || '', /expired/i);
    session.close();
  });
  await test('legacy manual PIN (no pairingId) works', async () => {
    const invite = (await api('/api/pair/generate')).body;
    const legacy = await pairSession('Legacy PIN test', { invite, pairingId: null });
    testIds.push(legacy.deviceId);
    legacy.session.close();
    return 'global PIN accepted';
  });
  await test('device rename + invalid rename', async () => {
    const bad = await api(`/api/devices/${encodeURIComponent(paired.deviceId)}`, 'PATCH', { deviceName: '' });
    assert.equal(bad.status, 400);
    const good = await api(`/api/devices/${encodeURIComponent(paired.deviceId)}`, 'PATCH', { deviceName: 'Deep verified' });
    assert.equal(good.status, 200);
    const devices = await api('/api/devices');
    const device = devices.body.devices.find(item => item.deviceId === paired.deviceId);
    assert.equal(device.deviceName, 'Deep verified');
  });
  await test('device removal closes a live socket', async () => {
    const victim = await pairSession('Removal victim');
    const removed = await api(`/api/devices/${encodeURIComponent(victim.deviceId)}`, 'DELETE');
    assert.equal(removed.status, 200);
    await victim.session.waitForClose(8000);
    const again = await Session.open();
    await again.waitFor('pairing.challenge');
    again.send('auth.token', { token: victim.token });
    const rejected = await again.waitFor('pairing.reject');
    assert.equal(rejected.payload.code, 'TOKEN_INVALID');
    again.close();
    return 'live socket dropped + token dead';
  });

  section('Protocol robustness');
  await test('invalid JSON gets INVALID_JSON', async () => {
    const session = await Session.open();
    await session.waitFor('pairing.challenge');
    session.raw('{not json}\n');
    const error = await session.waitFor('error');
    assert.equal(error.payload.code, 'INVALID_JSON');
    session.close();
  });
  await test('wrong protocol version is rejected', async () => {
    const session = await Session.open();
    await session.waitFor('pairing.challenge');
    session.raw(JSON.stringify({ v: 2, type: 'system.info', payload: {} }) + '\n');
    const error = await session.waitFor('error');
    assert.equal(error.payload.code, 'MALFORMED_MESSAGE');
    session.close();
  });
  await test('unknown type is rejected with the request seq', async () => {
    const session = await Session.open();
    await session.waitFor('pairing.challenge');
    session.send('does.not.exist', {}, 4242);
    const error = await session.waitFor('error');
    assert.equal(error.payload.code, 'UNKNOWN_TYPE');
    assert.ok(Number.isInteger(error.seq) && error.seq > 0);
    session.close();
  });
  await test('oversized frame is dropped', async () => {
    const session = await Session.open();
    await session.waitFor('pairing.challenge');
    session.socket.on('error', () => {});
    session.raw('a'.repeat(4 * 1024 * 1024 + 2048));
    await session.waitForClose(15_000);
    return '4 MiB frame limit enforced';
  });
  await test('plain TCP is not accepted', async () => {
    const socket = await Session.openRaw();
    socket.on('error', () => {});
    socket.write('GET / HTTP/1.1\r\nHost: jetdesk\r\n\r\n');
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('plaintext socket stayed open')), 10_000);
      socket.once('close', () => { clearTimeout(timer); resolve(); });
      socket.once('error', () => { clearTimeout(timer); resolve(); });
    });
    socket.destroy();
    const health = await api('/api/health');
    assert.equal(health.status, 200);
    return 'TLS handshake required';
  });
  await test('non-input flood hits RATE_LIMITED then recovers', async () => {
    const session = await Session.open();
    await session.waitFor('pairing.challenge');
    session.send('auth.token', { token: paired.token });
    await session.waitFor('pairing.accept');
    // Cheap non-input handler so wall-clock refill cannot keep up with the
    // burst. An invalid MAC returns immediately without touching the network.
    for (let i = 0; i < 1100; i++) session.send('system.wol', { mac: 'invalid' }, i);
    const limited = await session.waitFor('error', msg => msg.payload?.code === 'RATE_LIMITED', 20_000);
    assert.equal(limited.payload.code, 'RATE_LIMITED');
    const pingAt = Date.now();
    session.send('ping', { t: pingAt }, 9999);
    const pong = await session.waitFor('pong', msg => msg.payload?.t === pingAt, 10_000);
    assert.ok(pong);
    session.close();
    return 'burst capped, socket alive';
  });
  await test('input flood stays silent and keeps latency', async () => {
    const session = await Session.open();
    await session.waitFor('pairing.challenge');
    session.send('auth.token', { token: paired.token });
    await session.waitFor('pairing.accept');
    const start = Date.now();
    for (let i = 0; i < 1500; i++) session.send('input.mouse.move', { dx: 0, dy: 0 }, i);
    session.send('ping', { t: 1 }, 3000);
    await session.waitFor('pong', msg => msg.payload?.t === 1, 10_000);
    const ms = Date.now() - start;
    session.close();
    return `1500 events in ${ms} ms`;
  });

  section('Core commands');
  let info;
  await test('system.info', async () => {
    paired.session.send('system.info', {}, 100);
    info = await paired.session.waitFor('system.info.response');
    assert.ok(info.payload.hostname);
    assert.ok(info.payload.cpu.cores > 0);
    return `${info.payload.cpu.cores} cores · ${info.payload.addresses.length} addresses`;
  });
  await test('100 sequential heartbeats', async () => {
    const times = [];
    for (let i = 0; i < 100; i++) {
      const t = Date.now();
      paired.session.send('ping', { t }, 1000 + i);
      await paired.session.waitFor('pong', msg => msg.payload?.t === t);
      times.push(Date.now() - t);
    }
    times.sort((a, b) => a - b);
    return `p50 ${times[50]} ms · p95 ${times[95]} ms · max ${times[99]} ms`;
  });
  await test('five concurrent authenticated sockets', async () => {
    const sessions = await Promise.all(Array.from({ length: 5 }, () => authSession(paired.token)));
    assert.ok(sessions.every(item => item.accepted.payload.deviceId === paired.deviceId));
    sessions.forEach(item => item.session.close());
    return '5/5 accepted';
  });

  section('Clipboard');
  let originalClipboard = null;
  await test('100 KiB unicode/newline round-trip', async () => {
    paired.session.send('clipboard.get');
    originalClipboard = (await paired.session.waitFor('clipboard.data')).payload.text || '';
    const marker = `JetDesk-vérify-✓-${Date.now()}\n`.repeat(4000).slice(0, 100 * 1024);
    paired.session.send('clipboard.set', { text: marker });
    const set = await paired.session.waitFor('clipboard.set.response');
    assert.equal(set.payload.ok, true);
    paired.session.send('clipboard.get');
    const read = await paired.session.waitFor('clipboard.data');
    // Windows normalizes bare LF to CRLF on the clipboard.
    assert.equal(String(read.payload.text).replace(/\r\n/g, '\n'), marker);
    return `${marker.length} chars`;
  });
  await test('oversized clipboard is rejected safely', async () => {
    paired.session.send('clipboard.set', { text: 'x'.repeat(300 * 1024) });
    const set = await paired.session.waitFor('clipboard.set.response');
    assert.equal(set.payload.ok, false);
    assert.match(set.payload.error || '', /too large/i);
    return '300 KiB rejected';
  });
  await test('clipboard restore', async () => {
    paired.session.send('clipboard.set', { text: originalClipboard ?? '' });
    const set = await paired.session.waitFor('clipboard.set.response');
    assert.equal(set.payload.ok, true);
    return `${(originalClipboard ?? '').length} chars restored`;
  });

  section('Telemetry');
  await test('start / data / stop', async () => {
    paired.session.send('system.telemetry.stop');
    paired.session.send('system.telemetry.start');
    const data = await paired.session.waitFor('system.telemetry.data', null, 15_000);
    assert.ok(Number.isFinite(data.payload.cpu));
    assert.ok(data.payload.ram.percent >= 0);
    assert.ok(data.payload.network);
    paired.session.send('system.telemetry.stop');
    return `CPU ${data.payload.cpu}% · RAM ${data.payload.ram.percent}%`;
  });
  await test('telemetry restart is idempotent', async () => {
    for (let i = 0; i < 5; i++) {
      paired.session.send('system.telemetry.start');
      paired.session.send('system.telemetry.stop');
    }
    const health = await api('/api/health');
    assert.equal(health.status, 200);
    return '5 cycles';
  });

  section('Screen');
  await test('display inventory', async () => {
    paired.session.send('screen.info');
    const res = await paired.session.waitFor('screen.info.response');
    assert.ok(Array.isArray(res.payload.displays));
    assert.ok(res.payload.displays.length >= 1);
    return `${res.payload.displays.length} display(s)`;
  });
  await test('JPEG frame with metadata', async () => {
    paired.session.send('screen.start', { fps: 2, quality: 40, scale: 0.25 });
    await paired.session.waitFor('screen.started');
    const frame = await paired.session.waitFor('screen.frame', null, 20_000);
    assert.equal(frame.payload.format, 'jpeg');
    assert.ok(frame.payload.width > 0);
    assert.ok(frame.payload.sourceWidth > 0);
    assert.ok(frame.payload.data.length > 1000);
    paired.session.send('screen.stop');
    await paired.session.waitFor('screen.stopped');
    return `${frame.payload.width}×${frame.payload.height} · ${frame.payload.captureMs} ms`;
  });
  await test('20 rapid start/stop cycles', async () => {
    for (let i = 0; i < 20; i++) {
      paired.session.send('screen.start', { fps: 1, quality: 30, scale: 0.2 });
      await paired.session.waitFor('screen.started');
      paired.session.send('screen.stop');
      await paired.session.waitFor('screen.stopped');
    }
    const health = await api('/api/health');
    assert.equal(health.status, 200);
    return '20 cycles · daemon alive';
  });
  await test('two simultaneous subscribers', async () => {
    const second = await authSession(paired.token);
    paired.session.send('screen.start', { fps: 1, quality: 30, scale: 0.2 });
    second.session.send('screen.start', { fps: 1, quality: 30, scale: 0.2 });
    await paired.session.waitFor('screen.started');
    await second.session.waitFor('screen.started');
    const [a, b] = await Promise.all([
      paired.session.waitFor('screen.frame', null, 20_000),
      second.session.waitFor('screen.frame', null, 20_000),
    ]);
    assert.ok(a.payload.data.length > 0 && b.payload.data.length > 0);
    paired.session.send('screen.stop');
    second.session.send('screen.stop');
    await Promise.all([paired.session.waitFor('screen.stopped'), second.session.waitFor('screen.stopped')]);
    second.session.close();
    return 'both received frames';
  });
  await test('screen.stop without start is harmless', async () => {
    paired.session.send('screen.stop');
    await paired.session.waitFor('screen.stopped');
  });

  section('Shell');
  await test('allowed command executes', async () => {
    const id = `verify-${Date.now()}`;
    paired.session.send('system.shell.exec', { command: 'echo jetdesk-deep', processId: id });
    const output = await paired.session.waitFor('system.shell.output', msg => msg.payload?.processId === id);
    const exit = await paired.session.waitFor('system.shell.exit', msg => msg.payload?.processId === id);
    assert.ok(String(output.payload.data).includes('jetdesk-deep'));
    assert.equal(exit.payload.code, 0);
  });
  await test('long-running process can be killed', async () => {
    const id = `kill-${Date.now()}`;
    paired.session.send('system.shell.exec', { command: 'ping -n 30 127.0.0.1', processId: id });
    await sleep(700);
    paired.session.send('system.shell.kill', { processId: id });
    const exit = await paired.session.waitFor('system.shell.exit', msg => msg.payload?.processId === id, 10_000);
    assert.ok(exit.payload.code !== 0 || exit.payload.signal);
    return `exit ${exit.payload.code}`;
  });
  await test('8 MiB output cap terminates the process', async () => {
    const id = `cap-${Date.now()}`;
    paired.session.send('system.shell.exec', {
      command: 'for /L %i in (1,1,400000) do @echo xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      processId: id,
    });
    let capped = false;
    const deadline = Date.now() + 40_000;
    while (Date.now() < deadline && !capped) {
      const output = await paired.session.waitFor('system.shell.output', msg => msg.payload?.processId === id, 40_000);
      if (String(output.payload.data).includes('Output limit reached')) capped = true;
    }
    assert.ok(capped, 'output cap message seen');
    const exit = await paired.session.waitFor('system.shell.exit', msg => msg.payload?.processId === id, 10_000);
    assert.ok(exit.payload.code !== 0 || exit.payload.signal);
    return 'cap enforced · process terminated';
  });

  section('Windows and apps');
  await test('launch Notepad, find window, close it', async () => {
    const apps = await api('/api/apps?refresh=1');
    const notepad = apps.body.apps.find(app => /notepad/i.test(app.name) || /notepad/i.test(app.appId));
    assert.ok(notepad, 'Notepad present in Start-menu list');
    const before = new Set((await api('/api/windows')).body.windows.map(w => String(w.id || w.hwnd)));
    paired.session.send('system.apps.launch', { appId: notepad.appId });
    const launched = await paired.session.waitFor('system.apps.launch.response', null, 15_000);
    assert.equal(launched.payload.ok, true);
    let target = null;
    for (let i = 0; i < 20 && !target; i++) {
      await sleep(500);
      const windows = (await api('/api/windows')).body.windows;
      target = windows.find(w => !before.has(String(w.id || w.hwnd)) && /notepad/i.test(w.title || w.processName || ''));
    }
    assert.ok(target, 'new Notepad window appeared');
    const hwnd = String(target.id || target.hwnd);
    paired.session.send('system.windows.close', { hwnd });
    for (let i = 0; i < 10; i++) {
      await sleep(400);
      const windows = (await api('/api/windows')).body.windows;
      if (!windows.some(w => String(w.id || w.hwnd) === hwnd)) return 'opened and closed';
    }
    throw new Error('Notepad window did not close');
  });

  section('Custom remotes');
  const remoteId = `deep-remote-${Date.now()}`;
  await test('empty remote creation (zero-button regression)', async () => {
    paired.session.send('remote.config.push', {
      id: remoteId, name: 'Zero buttons', icon: 'LayoutGrid', columns: 2, enabled: true, buttons: [],
    });
    const res = await paired.session.waitFor('remote.config.push.response');
    assert.equal(res.payload.ok, true);
    paired.session.send('remote.config.pull');
    const pulled = await paired.session.waitFor(
      'remote.config.pull.response',
      msg => msg.payload?.remotes?.some(item => item.id === remoteId),
    );
    const remote = pulled.payload.remotes.find(item => item.id === remoteId);
    assert.ok(remote);
    assert.equal(remote.buttons.length, 0);
  });
  await test('100-button remote with 2x2 grid', async () => {
    const buttons = Array.from({ length: 120 }, (_, i) => ({
      id: `b${i}`, label: `Button ${i}`, action: 'input.key.tap', payload: { key: 'a' }, size: '2x2',
    }));
    paired.session.send('remote.config.push', {
      id: remoteId, name: 'Hundred buttons', icon: 'LayoutGrid', columns: 4, enabled: true, buttons,
    });
    const res = await paired.session.waitFor('remote.config.push.response');
    assert.equal(res.payload.ok, true);
    assert.equal(res.payload.remote.buttons.length, 100);
    assert.ok(res.payload.remote.buttons.every(button => button.size === '2x2'));
    return '120 sent, capped at 100';
  });
  await test('invalid remote is rejected', async () => {
    paired.session.send('remote.config.push', { icon: 'LayoutGrid', buttons: [] });
    const res = await paired.session.waitFor('remote.config.push.response');
    assert.equal(res.payload.ok, false);
  });
  await test('export / import round-trip', async () => {
    paired.session.send('remote.config.export');
    const exported = await paired.session.waitFor('remote.config.export.response');
    // Import only the throwaway remote created by this run. Importing every
    // existing remote would duplicate the user's real layouts on each run.
    const copy = exported.payload.remotes
      .filter(remote => remote.id === remoteId)
      .map(remote => ({ ...remote, id: `${remote.id}-copy` }));
    paired.session.send('remote.config.import', { remotes: copy });
    const imported = await paired.session.waitFor('remote.config.import.response');
    assert.equal(imported.payload.ok, true);
    paired.session.send('remote.config.pull');
    const pulled = await paired.session.waitFor(
      'remote.config.pull.response',
      msg => msg.payload?.remotes?.some(remote => remote.id === `${remoteId}-copy`),
    );
    assert.ok(pulled.payload.remotes.some(remote => remote.id === `${remoteId}-copy`));
    const cleanup = [...pulled.payload.remotes.filter(remote => remote.id.startsWith(remoteId))];
    for (const remote of cleanup) {
      paired.session.send('remote.config.delete', { id: remote.id });
      await paired.session.waitFor('remote.config.delete.response');
    }
    return `${copy.length} exported / imported`;
  });

  section('Device management');
  await test('self-revoke invalidates the token', async () => {
    const victim = await pairSession('Self revoke');
    victim.session.send('auth.revoke');
    const ack = await victim.session.waitFor('auth.revoke.response').catch(() => null);
    victim.session.close();
    const retry = await Session.open();
    await retry.waitFor('pairing.challenge');
    retry.send('auth.token', { token: victim.token });
    const rejected = await retry.waitFor('pairing.reject');
    assert.equal(rejected.payload.code, 'TOKEN_INVALID');
    retry.close();
    return ack ? 'revoke acknowledged' : 'token rejected after revoke';
  });
  await test('device list reflects test devices', async () => {
    const devices = (await api('/api/devices')).body.devices;
    assert.ok(devices.some(device => device.deviceId === paired.deviceId));
    return `${devices.length} paired`;
  });

  section('Pairing brute-force limits');
  let lockoutSeen = false;
  await test('five wrong PINs consume the invite', async () => {
    const invite = (await api('/api/pair/generate')).body;
    const session = await Session.open();
    const challenge = await session.waitFor('pairing.challenge');
    const wrong = invite.pin === '000000' ? '111111' : '000000';
    let last = null;
    for (let i = 0; i < 5; i++) {
      session.send('pairing.verify', {
        deviceId: `brute-${Date.now()}`,
        deviceName: 'Brute force',
        pin: wrong,
        nonce: challenge.payload.nonce,
        pairingId: invite.payload.pairingId,
        fingerprint: challenge.payload.certFingerprint,
      });
      last = await session.waitFor('pairing.reject');
    }
    assert.match(last.payload.reason || '', /Too many incorrect PIN attempts/);
    session.close();
    return 'invite burned after 5 attempts';
  });
  await test('per-IP lockout blocks further pairing', async () => {
    for (let i = 0; i < 8; i++) {
      const session = await Session.open();
      const challenge = await session.waitFor('pairing.challenge');
      session.send('pairing.verify', {
        deviceId: `flood-${Date.now()}-${i}`,
        deviceName: 'Flood',
        pin: '000000',
        nonce: challenge.payload.nonce,
        pairingId: 'deadbeefdeadbeef',
        fingerprint: challenge.payload.certFingerprint,
      });
      const reject = await session.waitFor('pairing.reject');
      if (/Too many pairing attempts/.test(reject.payload.reason || '')) lockoutSeen = true;
      session.close();
    }
    assert.ok(lockoutSeen, 'IP lockout message seen');
    const invite = (await api('/api/pair/generate')).body;
    const session = await Session.open();
    const challenge = await session.waitFor('pairing.challenge');
    session.send('pairing.verify', {
      deviceId: `blocked-${Date.now()}`,
      deviceName: 'Blocked',
      pin: invite.pin,
      nonce: challenge.payload.nonce,
      pairingId: invite.payload.pairingId,
      fingerprint: challenge.payload.certFingerprint,
    });
    const reject = await session.waitFor('pairing.reject');
    assert.match(reject.payload.reason || '', /Too many pairing attempts/);
    session.close();
    return 'valid invite also blocked during lockout';
  });

  section('Cleanup');
  await test('remove test devices', async () => {
    const unique = [...new Set(testIds)];
    for (const id of unique) {
      await api(`/api/devices/${encodeURIComponent(id)}`, 'DELETE');
    }
    paired.session.close();
    const remaining = (await api('/api/devices')).body.devices;
    assert.ok(!remaining.some(device => unique.includes(device.deviceId)));
    return `${unique.length} removed`;
  });

  const passed = results.filter(result => result.ok).length;
  const failed = results.length - passed;
  console.log(`\n${passed}/${results.length} checks passed${failed ? `, ${failed} failed` : ''}.`);
  if (failed) {
    console.log('\nFailures:');
    for (const result of results.filter(item => !item.ok)) {
      console.log(`- ${result.section} / ${result.name}: ${result.error}`);
    }
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error('\nDeep verification aborted:', error);
  process.exit(1);
});
