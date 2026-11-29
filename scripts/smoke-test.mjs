#!/usr/bin/env node
/**
 * JetDesk end-to-end smoke test.
 *
 * Prerequisite: the daemon is running locally (`cd daemon && npm start`).
 *
 * Exercises the real pairing handshake, token re-auth, token revocation,
 * clipboard round-trip (restoring the original text), screen frame metadata,
 * telemetry, windows, apps and the loopback-only console.
 *
 * Usage:
 *   node scripts/smoke-test.mjs
 *   JETDESK_HOST=192.168.1.20 node scripts/smoke-test.mjs
 */

import https from 'node:https';
import tls from 'node:tls';
import assert from 'node:assert/strict';

const HOST = process.env.JETDESK_HOST || '127.0.0.1';
const HTTP_PORT = Number(process.env.JETDESK_HTTP_PORT || 57424);
const TLS_PORT = Number(process.env.JETDESK_TLS_PORT || 57423);
const TIMEOUT = Number(process.env.JETDESK_SMOKE_TIMEOUT || 20_000);

function api(path, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = https.request({
      host: HOST,
      port: HTTP_PORT,
      path,
      method,
      rejectUnauthorized: false,
      timeout: TIMEOUT,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
    }, res => {
      let out = '';
      res.on('data', chunk => out += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(out || '{}') }); }
        catch { resolve({ status: res.statusCode, body: out }); }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`HTTP timeout: ${path}`)));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

function openSession() {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: HOST, port: TLS_PORT, rejectUnauthorized: false }, () => {
      let buffer = '';
      const listeners = [];

      socket.on('data', data => {
        buffer += data.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          for (const listener of listeners.slice()) listener(msg);
        }
      });

      const waitFor = (type, timeout = TIMEOUT) => new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error(`Timed out waiting for ${type}`)), timeout);
        const handler = msg => {
          if (msg.type !== type) return;
          clearTimeout(timer);
          const index = listeners.indexOf(handler);
          if (index >= 0) listeners.splice(index, 1);
          res(msg);
        };
        listeners.push(handler);
      });

      const send = (type, payload = {}) => {
        socket.write(JSON.stringify({ v: 1, type, seq: 0, payload }) + '\n');
      };

      resolve({ socket, waitFor, send });
    });
    socket.on('error', reject);
  });
}

function ok(label, detail = '') {
  console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`);
}

function section(label) {
  console.log(`\n${label}`);
}

async function pair() {
  const generated = await api('/api/pair/generate');
  assert.equal(generated.status, 200, 'pairing endpoint must be reachable on loopback');
  assert.ok(generated.body.pin, 'pairing PIN is missing');
  assert.ok(generated.body.payload?.pairingId, 'pairingId is missing');

  const session = await openSession();
  const challenge = await session.waitFor('pairing.challenge');
  const deviceId = `smoke-${Date.now()}`;
  const fingerprint = challenge.payload.certFingerprint;

  session.send('pairing.verify', {
    deviceId,
    deviceName: 'Smoke test',
    pin: generated.body.pin,
    nonce: challenge.payload.nonce,
    pairingId: generated.body.payload.pairingId,
    fingerprint,
  });

  const accepted = await session.waitFor('pairing.accept');
  assert.ok(accepted.payload.sessionToken, 'session token missing');
  await session.waitFor('server.hello');
  ok('pairing', `device ${deviceId} · token ${accepted.payload.sessionToken.length} chars`);

  return { session, deviceId, token: accepted.payload.sessionToken, fingerprint };
}

async function main() {
  console.log(`JetDesk smoke test → ${HOST}:${TLS_PORT}/${HTTP_PORT}`);

  section('Console');
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  const status = await api('/api/status');
  assert.equal(status.status, 200);
  assert.equal(status.body.ok, true);
  ok('health + status', `${status.body.hostname} · v${status.body.daemonVersion}`);

  section('Pairing');
  const { session, deviceId, token, fingerprint } = await pair();
  assert.match(fingerprint, /^[0-9A-F:]{95}$/i);

  section('Commands');
  session.send('system.info');
  const info = await session.waitFor('system.info.response');
  assert.ok(info.payload.hostname);
  ok('system.info', `${info.payload.cpu.cores} cores · ${info.payload.addresses.length} addresses`);

  const pingAt = Date.now();
  session.send('ping', { t: pingAt });
  const pong = await session.waitFor('pong');
  assert.equal(pong.payload.t, pingAt);
  ok('heartbeat', `${Date.now() - pingAt} ms`);

  session.send('system.windows.list');
  const windows = await session.waitFor('system.windows.list.response');
  assert.ok(Array.isArray(windows.payload.windows));
  ok('windows', `${windows.payload.windows.length} open`);

  session.send('system.apps.list', { refresh: false });
  const apps = await session.waitFor('system.apps.list.response');
  assert.ok(Array.isArray(apps.payload.apps));
  ok('app launcher', `${apps.payload.apps.length} Start-menu apps`);

  section('Clipboard');
  session.send('clipboard.get');
  const original = await session.waitFor('clipboard.data');
  const marker = `JetDesk smoke ${Date.now()}`;
  session.send('clipboard.set', { text: marker });
  const set = await session.waitFor('clipboard.set.response');
  assert.equal(set.payload.ok, true);
  session.send('clipboard.get');
  const readback = await session.waitFor('clipboard.data');
  assert.equal(readback.payload.text, marker);
  session.send('clipboard.set', { text: original.payload.text || '' });
  await session.waitFor('clipboard.set.response');
  ok('round-trip', `restored ${(original.payload.text || '').length} chars`);

  section('Telemetry');
  session.send('system.telemetry.start');
  const telemetry = await session.waitFor('system.telemetry.data');
  assert.ok(Number.isFinite(telemetry.payload.cpu));
  assert.ok(telemetry.payload.ram.percent >= 0);
  session.send('system.telemetry.stop');
  ok('telemetry', `CPU ${telemetry.payload.cpu}% · RAM ${telemetry.payload.ram.percent}%`);

  section('Screen');
  session.send('screen.info');
  const screenInfo = await session.waitFor('screen.info.response');
  assert.ok(Array.isArray(screenInfo.payload.displays));
  session.send('screen.start', { fps: 1, quality: 35, scale: 0.2 });
  await session.waitFor('screen.started');
  const frame = await session.waitFor('screen.frame', 30_000);
  assert.ok(frame.payload.data.length > 1000);
  assert.ok(frame.payload.sourceWidth > 0);
  session.send('screen.stop');
  await session.waitFor('screen.stopped');
  ok('frame', `${frame.payload.width}×${frame.payload.height} ${frame.payload.format} · ${frame.payload.captureMs} ms`);

  section('Terminal');
  const shellId = `smoke-shell-${Date.now()}`;
  const shellOutputPromise = session.waitFor('system.shell.output');
  const shellExitPromise = session.waitFor('system.shell.exit');
  session.send('system.shell.exec', { command: 'echo jetdesk-smoke', processId: shellId });
  const shellOutput = await shellOutputPromise;
  const shellExit = await shellExitPromise;
  assert.ok(String(shellOutput.payload.data).includes('jetdesk-smoke'));
  assert.equal(shellExit.payload.processId, shellId);
  ok('shell exec', `exit ${shellExit.payload.code}`);

  section('Custom remotes');
  const remoteId = `smoke-remote-${Date.now()}`;
  session.send('remote.config.push', {
    id: remoteId,
    name: 'Smoke remote',
    icon: 'LayoutGrid',
    columns: 3,
    enabled: true,
    buttons: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  const pushed = await session.waitFor('remote.config.push.response');
  assert.equal(pushed.payload.ok, true);
  session.send('remote.config.pull');
  const pulled = await session.waitFor('remote.config.pull.response');
  assert.ok(pulled.payload.remotes.some(remote => remote.id === remoteId));
  session.send('remote.actions.list');
  const actions = await session.waitFor('remote.actions.list.response');
  assert.ok(actions.payload.actions.some(action => action.id === 'input.key.tap'));
  session.send('remote.config.delete', { id: remoteId });
  await session.waitFor('remote.config.delete.response');
  ok('create / pull / delete', `${actions.payload.actions.length} registered actions`);

  section('Token re-auth');
  const second = await openSession();
  await second.waitFor('pairing.challenge');
  second.send('auth.token', { token });
  const reauth = await second.waitFor('pairing.accept');
  assert.equal(reauth.payload.deviceId, deviceId);
  ok('re-auth', 'same device accepted on a new socket');
  second.socket.end();

  section('Revocation');
  const removed = await api(`/api/devices/${encodeURIComponent(deviceId)}`, 'DELETE');
  assert.equal(removed.body.ok, true);
  const third = await openSession();
  await third.waitFor('pairing.challenge');
  third.send('auth.token', { token });
  const rejected = await third.waitFor('pairing.reject');
  assert.equal(rejected.payload.code, 'TOKEN_INVALID');
  ok('revoked token rejected');
  third.socket.end();

  session.send('input.release_all');
  session.socket.end();
  console.log('\nAll smoke checks passed.\n');
}

main().catch(error => {
  console.error('\nSmoke test failed:', error);
  process.exit(1);
});
