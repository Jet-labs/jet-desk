---
layout: default
title: "Protocol v1"
---

# JetDesk Protocol v1

The control protocol is **newline-delimited JSON over raw TLS** on port `57423`. It is intentionally small and boring: no HTTP upgrade, no WebSocket framing, no JSON-RPC envelope. Every message is one line and one object.

```
{ "v": 1, "type": "input.mouse.move", "seq": 42, "payload": { "dx": 12, "dy": -4 } }\n
```

* `v` must be `1`.
* `type` is a dotted namespaced string.
* `seq` is an unsigned integer. The daemon increments its own outgoing counter; clients may use any value. `ping` echoes the client's `seq`.
* `payload` is a JSON object. Unknown fields are ignored.
* Frames larger than **4 MiB** are rejected and the socket is closed.
* Text input is capped at 20,000 characters; clipboard text at 256 KiB.

The phone must finish TLS and pairing/token authentication before any command except `ping`, `client.hello`, `pairing.verify`, `auth.token` and the legacy `pairing.challenge` auth alias.

---

## 1. Handshake

### 1.1 Server challenge

Immediately after the TLS handshake:

```json
{
  "v": 1,
  "type": "pairing.challenge",
  "seq": 1,
  "payload": {
    "nonce": "32 hex chars",
    "certFingerprint": "AA:BB:... (SHA-256, uppercase, colon separated)",
    "fingerprint": "aabb... (same digest, compact lowercase)",
    "server": { "hostname": "DESKTOP-1", "daemonVersion": "1.1.0", "protocolVersion": 1 },
    "expiresAt": 1790000000000
  }
}
```

The client **must** compare `certFingerprint` against the peer certificate (`getPeerCertificate().fingerprint256`) and against the saved device pin. A mismatch is fatal and must not fall back to PIN entry.

### 1.2 Pairing

```json
{
  "v": 1,
  "type": "pairing.verify",
  "seq": 2,
  "payload": {
    "deviceId": "AA:BB:...",
    "deviceName": "Pixel 8",
    "pin": "123456",
    "nonce": "connection challenge nonce",
    "pairingId": "invite nonce from the QR code (optional for manual PIN)",
    "fingerprint": "AA:BB:..."
  }
}
```

The daemon responds with `pairing.accept` and `server.hello`, or `pairing.reject`:

```json
{ "v": 1, "type": "pairing.reject", "seq": 3,
  "payload": { "reason": "Incorrect PIN. 4 attempts remaining.", "code": "PAIRING_REJECTED" } }
```

Rules:

* Invite PINs are bound to a pairing session and expire after 5 minutes.
* Five wrong PINs invalidate the invite.
* Twelve failed attempts per IP in five minutes trigger a temporary lockout.
* A failed manual PIN never clears an existing valid session token.
* On success the daemon returns a **random 64-hex-character session token**; only its SHA-256 hash is stored in `config.json`.

### 1.3 Token re-auth

```json
{ "v": 1, "type": "auth.token", "seq": 3, "payload": { "token": "64 hex chars" } }
```

Accepted for backward compatibility:

```json
{ "v": 1, "type": "pairing.challenge", "seq": 3, "payload": { "nonce": "<session token>" } }
```

On success: `pairing.accept` + `server.hello`. On failure: `pairing.reject` with `code: "TOKEN_INVALID"`. The client must clear the token and re-pair.

### 1.5 Self-revocation

An authenticated phone can remove itself from the host:

```json
{ "v": 1, "type": "auth.revoke", "payload": {} }
```

The daemon removes the paired-device entry, replies `auth.revoke.response { ok: true }`, then closes the socket. The console also exposes device removal and drops live sockets immediately.

### 1.4 Client hello

May be sent before authentication for diagnostics:

```json
{ "v": 1, "type": "client.hello", "payload": {
  "platform": "android", "version": "1.1.0", "name": "JetDesk Mobile"
} }
```

The daemon replies with `server.hello`:

```json
{
  "v": 1, "type": "server.hello", "seq": 9,
  "payload": {
    "v": 1,
    "hostname": "DESKTOP-1",
    "platform": "win32",
    "ip": "192.168.1.20",
    "mac": "5C:62:8B:76:59:74",
    "addresses": [{ "iface": "Wi-Fi", "address": "192.168.1.20", "mac": "...", "family": "IPv4" }],
    "ports": { "tls": 57423, "https": 57424 },
    "daemonVersion": "1.1.0",
    "capabilities": ["input.mouse", "system.power", "..."],
    "limits": { "inputRatePerSecond": 400, "screenFps": 15 },
    "serverTime": 1790000000000
  }
}
```

Clients should use capabilities for feature detection instead of version-string comparisons.

---

## 2. Errors

All non-pairing failures use a single envelope:

```json
{ "v": 1, "type": "error", "seq": 10,
  "payload": { "code": "RATE_LIMITED", "message": "Too many messages.", "retryAfterMs": 1000 } }
```

| Code | Meaning | Client action |
|---|---|---|
| `INVALID_JSON` | Not JSON | Log, drop |
| `MALFORMED_MESSAGE` | Missing `v`/`type` | Log, drop |
| `AUTH_REQUIRED` | Command before auth | Clear token, re-pair |
| `TOKEN_INVALID` | Token revoked/unknown | Clear token, re-pair |
| `UNKNOWN_TYPE` | No handler | Update app |
| `INVALID_PAYLOAD` | Validation failed | Fix payload |
| `RATE_LIMITED` | Token bucket empty | Back off |
| `HANDLER_FAILED` | Handler threw | Show command error |
| `PAIRING_REJECTED` | Bad PIN / expired session | Show reason, retry |
| `CERT_MISMATCH` | Pin mismatch | Fatal; require re-pair |

`pairing.reject` is used only for the pairing/auth handshake so existing clients keep their flow. Command errors use `error`.

---

## 3. Heartbeat

Client → daemon:

```json
{ "v": 1, "type": "ping", "payload": { "t": 1790000000000 } }
```

Daemon → client:

```json
{ "v": 1, "type": "pong", "payload": { "t": 1790000000000, "serverTime": 1790000000012 } }
```

The client computes RTT from `t`. The phone sends every 8 s; if no pong arrives for 24 s while active, it treats the socket as half-open and reconnects.

---

## 4. Input

### Mouse

| Type | Payload |
|---|---|
| `input.mouse.move` | `{ dx, dy }` relative, rounded, ±4000 |
| `input.mouse.move.absolute` | `{ x, y }` virtual-desktop coordinates |
| `input.mouse.click` | `{ button?: "left" \| "right" \| "middle", double?: boolean }` |
| `input.mouse.down` | `{ button? }` |
| `input.mouse.up` | `{ button? }` |
| `input.mouse.scroll` | `{ dx?, dy? }` wheel ticks, ±50 |
| `input.mouse.drag` | `{ fromX, fromY, toX, toY }` |

Relative moves are accumulated and flushed at 60 Hz. Absolute moves use `MOUSEEVENTF_VIRTUALDESK`, so multi-monitor coordinates map correctly.

### Keyboard

| Type | Payload |
|---|---|
| `input.key.tap` | `{ key, modifiers?: string[] }` |
| `input.key.down` | `{ key }` |
| `input.key.up` | `{ key }` |
| `input.type` | `{ text }` Unicode text, 20k chars |
| `input.shortcut` | `{ keys: string[] }` pressed together, max 8 |
| `input.macro` | `{ steps: MacroStep[] }`, max 50 |
| `input.release_all` | `{}` releases every held key/button |

Key names include `a`–`z`, `0`–`9`, `enter`, `escape`, `tab`, `backspace`, `space`, `delete`, `insert`, `pageup`, `home`, `end`, arrows, `f1`–`f24`, `volume_up`, `media_play_pause`, `browser_back`, `lctrl`, `rshift`, `lwin`, etc. See `daemon/src/input/vk-codes.ts`.

`MacroStep`:

```json
{ "type": "key.tap", "key": "s", "modifiers": ["ctrl"] }
{ "type": "sleep", "ms": 200 }
```

Allowed step types: `key.tap`, `key.down`, `key.up`, `shortcut`, `type`, `mouse.click`, `mouse.scroll`, `sleep`.

---

## 5. System

### Info

`system.info` → `system.info.response`

```json
{
  "hostname": "DESKTOP-1", "platform": "win32", "os": "Windows_NT 10.0.26200",
  "arch": "x64", "mac": "5C:62:...", "localIp": "192.168.1.20",
  "addresses": [{ "iface": "Wi-Fi", "address": "192.168.1.20", "mac": "...", "family": "IPv4" }],
  "cpu": { "model": "...", "cores": 12 },
  "memory": { "total": 16504602624, "free": 2572073360 },
  "uptime": 31817, "daemonVersion": "1.1.0",
  "ports": { "tls": 57423, "https": 57424 }
}
```

### Power

| Type | Effect |
|---|---|
| `system.lock` | Lock workstation |
| `system.sleep` | Suspend |
| `system.shutdown` | `shutdown /s /t 10`; emits `system.power.pending` |
| `system.restart` | `shutdown /r /t 10`; emits `system.power.pending` |
| `system.power.cancel` | `shutdown /a`; emits `system.power.cancelled` |
| `system.signout` | `shutdown /l` |
| `system.monitor.off` | Display power off; emits `system.monitor.response { ok }` |
| `system.wol` | Send a magic packet to **another** host `{ mac, broadcast?, port? }` |

`system.power.pending` payload: `{ action: "shutdown"|"restart", at: epochMs, cancelable: true }`.

### Clipboard

| Direction | Message |
|---|---|
| Client → daemon | `clipboard.get {}` / `system.clipboard.get {}` |
| Daemon → client | `clipboard.data { text, ts?, status }` |
| Client → daemon | `clipboard.set { text }` / `system.clipboard.set` |
| Daemon → client | `clipboard.set.response { ok, error? }` |
| Daemon → clients | `clipboard.changed { text, ts, source }` |

Native Win32 sequence-number polling; text only. 256 KiB cap.

### Telemetry

`system.telemetry.start {}` → repeated `system.telemetry.data`:

```json
{
  "cpu": 17, "cores": 12,
  "ram": { "used": 13922529280, "total": 16504602624, "percent": 84 },
  "gpu": { "name": "AMD Radeon(TM) Graphics", "usage": 0 },
  "network": { "name": "Wi-Fi", "ip": "192.168.1.20", "mac": "..." },
  "hostname": "DESKTOP-1", "platform": "Windows_NT 10.0.26200",
  "uptime": 31848, "daemonUptime": 5.09, "load": [0, 0, 0]
}
```

`system.telemetry.stop {}` stops it. The daemon only samples while subscribed.

### Windows

`system.windows.list {}` → `system.windows.list.response`

```json
{ "windows": [
  { "id": "132456", "title": "Untitled - Notepad", "name": "notepad", "pid": 1234 }
] }
```

Actions: `system.windows.focus`, `.minimize`, `.maximize`, `.close` with `{ hwnd }`. The `hwnd` is a decimal string; the daemon validates it before calling Win32.

### Apps

`system.apps.list { refresh?: boolean }` → `system.apps.list.response`

```json
{ "apps": [{ "appId": "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify", "name": "Spotify" }] }
```

`system.apps.launch { appId }` → `system.apps.launch.response { ok, error?, appId }`. The app ID must match the cached Start Menu list; arbitrary command lines are not accepted here. `system.app.launch { path }` remains for legacy custom remotes and trusted callers.

### Shell

| Type | Payload |
|---|---|
| `system.shell.get_allowed` | `{}` → `system.shell.allowed_commands { commands, allowCustom }` |
| `system.shell.exec` | `{ command }` (full line) or `{ cmd, args }`; `processId` optional |
| `system.shell.output` | `{ processId, stream: "stdout"\|"stderr", data }` |
| `system.shell.exit` | `{ processId, code, signal? }` |
| `system.shell.kill` | `{ processId }`; kills the process tree |

If `allowCustomShellCommands` is false, the executable must be in `allowedShellCommands`. Output is capped at 8 MiB per process, then the tree is terminated.

### Connections

`system.connections {}` → `system.connections.response { connections: [...] }` (for diagnostics).

---

## 6. Screen

### Start

```json
{ "type": "screen.start", "payload": { "fps": 12, "quality": 60, "scale": 0.5, "display": 1 } }
```

Daemon replies `screen.started { fps, quality, scale, display }`.

### Frame

```json
{
  "type": "screen.frame",
  "payload": {
    "data": "<base64 JPEG|PNG>",
    "width": 960, "height": 540,
    "sourceWidth": 1920, "sourceHeight": 1080,
    "format": "jpeg", "displayId": 1,
    "seq": 14, "ts": 1790000000000, "captureMs": 48
  }
}
```

The client maps taps using `sourceWidth`/`sourceHeight` adjusted for `contentFit: contain`.

### Stop / info

* `screen.stop {}` → `screen.stopped`
* `screen.info {}` → `screen.info.response { displays, defaults }`

The daemon serves all subscribers from one capture loop and drops frames for any subscriber whose socket queue exceeds 2 MiB.

---

## 7. Custom remotes

| Type | Direction | Notes |
|---|---|---|
| `remote.action` | C→D | `{ remoteId, actionId, value }`; `value` is a JSON string or object |
| `remote.action.response` | D→C | `{ ok, remoteId, actionId, error? }` |
| `remote.config.pull` | C→D | Request all remotes |
| `remote.config.pull.response` | D→C | `{ remotes, at }`; broadcast on change |
| `remote.config.push` | C→D | Create/update a remote; sanitized |
| `remote.config.push.response` | D→C | `{ ok, remote?, error? }` |
| `remote.config.delete` | C→D | `{ id }` |
| `remote.config.delete.response` | D→C | `{ ok }` |
| `remote.config.export` | C→D | `{}` |
| `remote.config.export.response` | D→C | `{ remotes, exportedAt, version }` |
| `remote.config.import` | C→D | `{ remotes: [...] }` |
| `remote.config.import.response` | D→C | `{ ok, imported }` |
| `remote.actions.list` | C→D | `{}` |
| `remote.actions.list.response` | D→C | `{ actions: [{ id }] }` |

Remote shape:

```json
{
  "id": "remote-1790000000000",
  "name": "Photoshop",
  "icon": "LayoutGrid",
  "columns": 3,
  "enabled": true,
  "buttons": [
    { "id": "btn-1", "label": "Save", "icon": "Star", "action": "input.shortcut",
      "payload": { "keys": ["ctrl", "s"] }, "size": "1x1" }
  ],
  "createdAt": 1790000000000,
  "updatedAt": 1790000000000
}
```

Limits: 100 buttons per remote, 100 remotes per import, names 80 chars, labels 80 chars. Unknown action IDs fail closed and return `remote.action.response { ok: false }`.

---

## 8. Rate limiting

A per-connection token bucket protects the daemon:

* capacity: `2 × inputRateLimitPerSecond`
* refill: `inputRateLimitPerSecond` per second (default 400)
* excess input is dropped silently; excess non-input gets `error RATE_LIMITED`
* `ping`, `screen.stop`, `system.telemetry.stop`, `input.release_all` and pairing/auth skip the budget

The old limiter destroyed the socket at 200 messages/second, which broke gyro pointing. Do not reintroduce that behavior.

---

## 9. Versioning

* Protocol version is `v: 1` on every frame.
* Additive fields are allowed without a version bump.
* New message types are capability-gated via `server.hello.capabilities`.
* Removing or changing a field requires protocol `v: 2` and a documented migration.
* Legacy `pairing.challenge` token auth and the HTTP `/status` + `/devices` endpoints are deprecated; see `docs/DEPRECATIONS.md`.
