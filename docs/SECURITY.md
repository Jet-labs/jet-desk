---
layout: default
title: "Security model"
---

# JetDesk Security Model

JetDesk grants full interactive control of a Windows workstation. Treat pairing exactly like handing someone the keyboard. This document describes what is protected, how, and what is deliberately out of scope.

---

## 1. Assets

| Asset | Why it matters |
|---|---|
| Mouse/keyboard control | Can operate any logged-in application |
| Screen stream | Reveals everything visible on the desktop |
| Clipboard | Passwords, tokens, personal data |
| Shell | Arbitrary command execution when enabled |
| Power controls | Availability / data loss |
| Paired-device list and session tokens | Persistent access |
| TLS private key | Proves the host identity to pinned clients |
| Console token | Administrative access to the daemon |

---

## 2. Threat model

### In scope

* A device on the same Wi-Fi/LAN trying to discover, pair with, or control the PC.
* A malicious or compromised browser page attempting to reach the local console.
* A phone that was paired once but should be revoked.
* A network attacker attempting a TLS man-in-the-middle.
* A stolen phone with a stored session token.
* Accidental lockout / stuck input / runaway shell commands.

### Out of scope

* An attacker with administrative access to the Windows account (they can read `~/.jetdesk` and the certificate key).
* A compromised phone OS with root access (it can read app storage).
* Physical access to an unlocked PC.
* Denial of service by flooding the LAN or the TLS port.
* Cloud/remote-internet access: JetDesk is LAN-only by design.

---

## 3. Transport

* **Control channel:** raw TLS 1.2+ on `57423`, self-signed certificate, `setNoDelay(true)` for input latency.
* **Console/API:** HTTPS on `57424`, same certificate.
* **mDNS:** advertises hostname, IP, ports and the certificate fingerprint. This is discovery metadata, not a secret.

The certificate is generated once with RSA-2048 via `node-forge` and stored at `~/.jetdesk/server.crt` / `server.key` with mode `0600`. Regenerating the certificate changes the fingerprint and forces every phone to re-pair. This is intentional.

---

## 4. Certificate pinning

The old client used `rejectUnauthorized: false` and never verified the peer. The new client:

1. Connects with TLS but treats the self-signed certificate as untrusted by default.
2. After the handshake, calls `getPeerCertificate()` and reads `fingerprint256`.
3. Normalizes both the peer fingerprint and the saved device pin (uppercase/lowercase, colons removed).
4. Rejects the connection if the peer certificate, the pairing challenge and the saved pin disagree.
5. On first manual pairing, trusts the fingerprint from the TLS challenge and stores it on the device.

Consequences:

* A MITM cannot simply present a different self-signed certificate: the challenge and peer certificate must match the pin.
* Reinstalling the daemon or deleting `server.key` requires re-pairing.
* If `getPeerCertificate()` is unavailable on an old native build, the challenge fingerprint is still used; upgrade the app for full peer verification.

---

## 5. Pairing

### Invite flow

1. The desktop console (loopback-only) calls `/api/pair/generate`.
2. The daemon creates a pairing session with a random nonce and a 6-digit PIN, valid for 5 minutes.
3. The console displays the QR (deep link containing the invite) and PIN.
4. The phone scans the QR or types the PIN.
5. The daemon verifies the TLS connection nonce, the invite nonce, the PIN hash and the certificate fingerprint.
6. On success it issues a **random 32-byte session token**.

### Protections

* PINs are compared as SHA-256 hashes, not plaintext.
* An invite is invalid after 5 failed PIN attempts.
* Twelve failed attempts per IP in five minutes trigger a temporary lockout.
* A failed manual PIN does not clear an existing valid token.
* The old global PIN path remains only for manual entry and is invalidated after use.
* Pairing is refused unless the TLS connection owns the challenge nonce; a random LAN client cannot pair without a current invite.

### Residual risk

A 6-digit PIN is guessable in isolation. The attempt limits and 5-minute window are the mitigation. Do not generate pairing codes when you are not physically present.

---

## 6. Session tokens

* 32 random bytes (`crypto.randomBytes(32)`), hex encoded.
* Only `sha256(token)` is stored in `config.json` (`PairedDevice.tokenHash`).
* Tokens are rotated on every pairing.
* Deleting a paired device in the console deletes the only stored hash, so the token is immediately invalid.
* Legacy deterministic HMAC tokens are accepted only for devices without a `tokenHash`, until the next pairing. This is documented for migration and should be removed in a future major version.
* The Android app stores tokens in MMKV. This is app-private storage but not hardware-backed encryption. A rooted/compromised phone can read it; revoke the device from the console if a phone is lost.

---

## 7. Web console

The console can create pairing codes, delete devices, change shell policy and stop the daemon. It is therefore **local-only by default**:

* Requests from `127.0.0.1`, `::1`, or `::ffff:127.0.0.1` are allowed.
* All other requests get `403 Local access required`.
* `allowLanConsole` can be enabled in Settings. LAN access still requires the per-install `consoleToken`.
* The tray opens `https://127.0.0.1:57424/?token=...`; the token is exchanged for an HttpOnly, SameSite=Strict cookie.
* The console is a static asset. The old React/Babel CDN dependency was removed, eliminating both an offline failure and a third-party script supply-chain risk.
* CSP restricts scripts/styles to self, images to self + data (QR), and connections to self. `X-Frame-Options: DENY` prevents clickjacking.
* The MJPEG `/screen` endpoint is exempt from console auth because it has its own session-token check.

### Important

If you enable `allowLanConsole`, treat the tokenized URL like a password. Anyone who obtains it can manage the daemon. Turn it off when not needed.

---

## 8. Shell policy

Shell access is full command execution in the logged-in user's context. The daemon provides two modes:

* **Allow custom commands = true** (default): any command is executable. The allow-list is exposed as quick commands.
* **Allow custom commands = false**: only the executable names in `allowedShellCommands` may run.

Commands are sent as a full line and executed through `cmd.exe /d /s /c` on Windows (or `/bin/sh -c` elsewhere). The process tree is killed on `system.shell.kill` or when the connection closes. Output is capped at 8 MiB per process.

If you do not need remote command execution, disable custom commands and keep the allow-list empty. There is no privilege separation between the daemon and the logged-in user; do not run the daemon as an administrator unless you need to.

---

## 9. Input safety

* Held keys and mouse buttons are tracked per daemon.
* On disconnect, the daemon releases all held inputs only when no other authenticated session remains.
* The phone also releases held buttons and Ctrl on screen blur.
* The old “mouse down forever after a dropped socket” failure mode is fixed.

---

## 10. Network hardening checklist

1. Keep the daemon on a trusted LAN/VLAN. Do not port-forward `57423` or `57424` to the internet.
2. Leave `allowLanConsole` off unless you need it.
3. Use the Start-menu app launcher instead of arbitrary paths where possible.
4. Disable `allowCustomShellCommands` if you do not need a terminal.
5. Review paired devices after using a shared/public network.
6. If a phone is lost, open the console and remove it immediately.
7. If `server.key` is exposed, delete the certificate files and re-pair all devices.
8. Windows Firewall: allow the two ports only on private networks. The daemon does not automatically add firewall rules.

---

## 11. Known residual risks

| Risk | Mitigation | Status |
|---|---|---|
| 6-digit PIN brute force | 5 attempts per invite, 12 per IP / 5 min | Implemented |
| Stolen phone token | Revoke device in console | Implemented |
| Token stored in MMKV | App sandbox + revoke workflow | Accepted |
| LAN console token leakage | Loopback default, HttpOnly cookie | Implemented |
| Shell = full user access | Policy toggle + allow-list | Documented |
| Self-signed cert warning | Pin by fingerprint; browser warning remains | Accepted |
| TCP flood / DoS | Per-connection rate budget, frame caps | Partial |
| No device scopes | Every paired device has full control | Future |
| No audit trail of actions | Logs record message types, not input values | Future |
