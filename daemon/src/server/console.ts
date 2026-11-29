/**
 * Web console renderer.
 *
 * The dashboard is a static, dependency-free HTML asset. This removes the old
 * three-CDN React/Babel dependency (which failed on offline LANs and created a
 * supply-chain risk) and lets the console render in milliseconds.
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { config } from '../config/index.js';
import { getLocalIp } from '../security/tls.js';

let cachedTemplate: string | null = null;

function loadTemplate(): string {
  if (cachedTemplate) return cachedTemplate;
  const candidates = [
    path.resolve(__dirname, '../../assets/console.html'),
    path.resolve(process.cwd(), 'assets/console.html'),
    path.resolve(__dirname, '../../../daemon/assets/console.html'),
  ];
  for (const candidate of candidates) {
    try {
      cachedTemplate = fs.readFileSync(candidate, 'utf-8');
      return cachedTemplate;
    } catch { /* try next */ }
  }

  console.error('[Console] assets/console.html not found; serving fallback page');
  cachedTemplate = `<!doctype html><html><head><meta charset="utf-8"><title>JetDesk</title></head>
<body style="background:#171717;color:#fafafa;font-family:system-ui;padding:40px">
<h1>JetDesk Console</h1><p>The console asset is missing from this build.</p>
<p>API: <a style="color:#3ecf8e" href="/api/status">/api/status</a></p></body></html>`;
  return cachedTemplate;
}

export function renderConsole(): string {
  const runtimeConfig = {
    hostname: os.hostname(),
    ip: getLocalIp(),
    httpPort: config.get('httpPort'),
    wsPort: config.get('wsPort'),
    version: config.get('daemonVersion'),
    allowLanConsole: config.get('allowLanConsole'),
  };

  // Escape `<` so a hostname containing `</script>` cannot break out of the
  // inline configuration script.
  const json = JSON.stringify(runtimeConfig).replace(/</g, '\\u003c');
  return loadTemplate().replace('__JD_CONFIG__', json);
}
