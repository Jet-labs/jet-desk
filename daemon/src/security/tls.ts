import forge from 'node-forge';
import fs from 'fs';
import os from 'os';
import { CERT_FILE, KEY_FILE } from '../config/index.js';

export interface TlsCredentials {
  cert: string;
  key: string;
  fingerprint: string;
}

// ─── Generate or load self-signed TLS certificate ────────────────────────────

export function ensureTlsCertificate(): TlsCredentials {
  if (fs.existsSync(CERT_FILE) && fs.existsSync(KEY_FILE)) {
    try {
      const cert = fs.readFileSync(CERT_FILE, 'utf-8');
      const key  = fs.readFileSync(KEY_FILE, 'utf-8');
      const fingerprint = computeFingerprint(cert);
      console.log('[TLS] Loaded existing certificate, fingerprint:', fingerprint);
      return { cert, key, fingerprint };
    } catch {
      console.warn('[TLS] Failed to load existing cert, regenerating...');
    }
  }
  return generateCertificate();
}

function generateCertificate(): TlsCredentials {
  console.log('[TLS] Generating self-signed certificate...');

  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert  = forge.pki.createCertificate();

  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01' + Date.now().toString(16);
  cert.validity.notBefore = new Date();
  cert.validity.notAfter  = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 10);

  const hostname = os.hostname();
  const attrs = [
    { name: 'commonName',         value: `JetDesk-${hostname}` },
    { name: 'organizationName',   value: 'JetDesk' },
    { name: 'organizationalUnitName', value: 'Daemon' },
    { name: 'countryName',        value: 'US' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);

  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    {
      name: 'subjectAltName',
      altNames: [
        { type: 2, value: 'localhost' },
        { type: 2, value: hostname },
        { type: 7, ip: '127.0.0.1' },
        { type: 7, ip: getLocalIp() },
      ],
    },
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  const certPem = forge.pki.certificateToPem(cert);
  const keyPem  = forge.pki.privateKeyToPem(keys.privateKey);

  fs.writeFileSync(CERT_FILE, certPem, { mode: 0o600 });
  fs.writeFileSync(KEY_FILE,  keyPem,  { mode: 0o600 });

  const fingerprint = computeFingerprint(certPem);
  console.log('[TLS] Certificate generated, fingerprint:', fingerprint);
  return { cert: certPem, key: keyPem, fingerprint };
}

// ─── Fingerprint ──────────────────────────────────────────────────────────────

export function computeFingerprint(certPem: string): string {
  const cert = forge.pki.certificateFromPem(certPem);
  const der  = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const md   = forge.md.sha256.create();
  md.update(der);
  return md.digest().toHex().match(/.{2}/g)!.join(':').toUpperCase();
}

// ─── Local IP ─────────────────────────────────────────────────────────────────

/**
 * Pick the most likely LAN address.
 *
 * `os.networkInterfaces()` ordering is not stable and frequently puts Hyper-V,
 * WSL, Docker or VPN adapters first. Choosing those addresses makes the QR code
 * and mDNS advertisement unreachable from a phone on Wi-Fi.
 */
export function getLocalIp(): string {
  const candidates: Array<{ name: string; address: string; score: number }> = [];
  const nets = os.networkInterfaces();

  for (const [name, iface] of Object.entries(nets)) {
    if (!iface) continue;
    for (const addr of iface) {
      const isV4 = addr.family === 'IPv4' || (addr.family as unknown as number) === 4;
      if (!isV4 || addr.internal) continue;
      const lower = name.toLowerCase();
      let score = 0;

      if (/(wi-?fi|wlan|wireless)/.test(lower)) score += 40;
      else if (/ethernet|eth\d|en\d/.test(lower)) score += 30;

      if (/vEthernet|hyper-v|vmware|virtualbox|docker|wsl|loopback|bluetooth/i.test(name)) score -= 60;
      if (/vpn|tailscale|zerotier|tap|tun|wireguard|nordlynx/i.test(lower)) score -= 50;

      if (/^192\.168\./.test(addr.address)) score += 10;
      else if (/^10\./.test(addr.address)) score += 8;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr.address)) score += 6;
      else if (/^169\.254\./.test(addr.address)) score -= 80;

      candidates.push({ name, address: addr.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address || '127.0.0.1';
}

export function getLocalAddresses(): Array<{ iface: string; address: string; mac: string; family: string }> {
  const result: Array<{ iface: string; address: string; mac: string; family: string }> = [];
  for (const [iface, list] of Object.entries(os.networkInterfaces())) {
    if (!list) continue;
    for (const addr of list) {
      if (addr.internal) continue;
      result.push({ iface, address: addr.address, mac: addr.mac, family: addr.family });
    }
  }
  return result;
}