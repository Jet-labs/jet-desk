import tls from 'tls';
import os from 'os';
import { StringDecoder } from 'node:string_decoder';
import { TlsCredentials } from '../security/tls.js';
import {
  createConnection, removeConnection, getAuthenticatedConnections,
} from '../security/auth.js';
import { createConnectionSession } from '../security/pairing.js';
import { handleMessage, send } from '../protocol/router.js';
import { makeMessage } from '../types/protocol.js';
import { config } from '../config/index.js';
import { screenStreams } from '../features/screen.handlers.js';
import { inputReleaseAll } from '../input/index.js';
import { killProcessesForConnection } from '../system/shell.js';
import { stopTelemetry } from '../system/telemetry.js';

export { broadcastToAuthenticated } from '../security/auth.js';

// ─── TLS server ──────────────────────────────────────────────────────────────

export function startTlsServer(creds: TlsCredentials): tls.Server {
  const port = config.get('wsPort');

  const server = tls.createServer({
    cert: creds.cert,
    key: creds.key,
    minVersion: 'TLSv1.2',
  });

  server.on('secureConnection', (socket: tls.TLSSocket) => {
    const remoteIp = socket.remoteAddress || 'unknown';
    const ctx = createConnection(socket, remoteIp);

    // Disable Nagle — send packets immediately for low-latency input.
    socket.setNoDelay(true);

    console.log(`[TLS] Connection from ${remoteIp} (${ctx.id})`);

    const session = createConnectionSession(creds.fingerprint);
    send(ctx, makeMessage('pairing.challenge', {
      nonce: session.nonce,
      certFingerprint: creds.fingerprint,
      fingerprint: creds.fingerprint.replace(/:/g, '').toLowerCase(),
      server: {
        hostname: os.hostname(),
        daemonVersion: config.get('daemonVersion'),
        protocolVersion: 1,
      },
      expiresAt: session.expiresAt,
    }));

    // A UTF-8 code point may be split across TCP chunks. Decode incrementally
    // instead of calling toString() per chunk, which would insert U+FFFD in
    // the middle of non-ASCII clipboard/typing payloads.
    const decoder = new StringDecoder('utf8');
    let buffer = '';

    socket.on('data', (data) => {
      buffer += decoder.write(data);

      // Defensive framing limit: a client must never be able to grow the
      // receive buffer without bound by omitting a newline.
      if (buffer.length > 4 * 1024 * 1024) {
        console.warn(`[TLS] Dropping ${ctx.id}: message frame exceeded 4 MiB`);
        socket.destroy();
        return;
      }

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim()) continue;
        // handleMessage is intentionally awaited sequentially per connection so
        // input ordering is preserved.
        void handleMessage(ctx, line, creds.fingerprint).catch(error => {
          console.error(`[TLS] Error handling message from ${ctx.id}:`, error);
        });
      }
    });

    socket.on('close', () => {
      console.log(`[TLS] Connection closed: ${ctx.id}`);
      removeConnection(ctx.id);
      screenStreams.delete(ctx.id);
      stopTelemetry(ctx);
      killProcessesForConnection(ctx.id);
      if (getAuthenticatedConnections().length === 0) inputReleaseAll();
    });

    socket.on('error', (error) => {
      // ECONNRESET is normal when a phone is killed or loses Wi-Fi.
      if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') {
        console.warn(`[TLS] Socket error on ${ctx.id}:`, error.message);
      }
    });

    socket.setKeepAlive(true, 30_000);

    // Drop abandoned pre-auth sockets. Authenticated sessions reset this
    // timeout with every 8-second heartbeat.
    socket.setTimeout(5 * 60_000, () => {
      if (ctx.authState !== 'authenticated') {
        console.warn(`[TLS] Closing idle unauthenticated socket ${ctx.id}`);
        socket.destroy();
      }
    });
  });

  server.on('tlsClientError', (error, socket) => {
    console.warn(`[TLS] Handshake failed from ${socket.remoteAddress}:`, error.message);
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`[TLS] Port ${port} is already in use. Another JetDesk instance may be running.`);
      // Exit code 2 tells the watchdog not to restart this losing instance.
      setTimeout(() => process.exit(2), 150);
      return;
    }
    console.error('[TLS] Server error:', error);
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`[TLS] Secure Raw TLS server listening on tls://0.0.0.0:${port}`);
  });

  return server;
}
