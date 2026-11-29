---
layout: default
title: "Architecture"
---

# JetDesk Architecture

**Status:** v1.1.0 — implemented and verified on Windows 10/11 + Android.

JetDesk is a **local-first remote workstation system**. A Windows daemon exposes a low-latency control plane to a paired Android phone, while a local-only HTTPS console handles administration and pairing. It is intentionally not a cloud product: every control message stays on the LAN and is protected by TLS plus certificate pinning.

---

## 1. System context

```mermaid
flowchart LR
  Phone["Android app\n(Expo / React Native)"]
  Console["Web console\n(local browser)"]
  Daemon["JetDesk Daemon\n(Windows background process)"]
  OS["Win32 / Windows services"]

  Phone <-->|"Raw TLS :57423\nNDJSON protocol v1"| Daemon
  Console <-->|"HTTPS :57424\nloopback-only"| Daemon
  Daemon -->|"SendInput / FFI"| OS
  Daemon -->|"PowerShell / Win32"| OS
  Daemon -->|"mDNS _jetdesk._tcp"| Phone
```

There are three trust boundaries:

1. **Phone ↔ daemon** — TLS with a self-signed certificate, pinned by SHA-256 fingerprint, then a per-device random session token.
2. **Browser ↔ daemon** — HTTPS console, loopback-only by default. LAN access requires an explicit opt-in and the per-install console token.
3. **Daemon ↔ Windows** — the daemon runs in the user's interactive session and uses Win32 `SendInput`, registered clipboard APIs and process control. Shell execution is allow-listed and audited by policy.

---

## 2. Component map

### 2.1 Daemon (`daemon/src`)

```
core/
  lifecycle.ts       start/stop/restart, crash handlers, startup registration
  supervisor.ts      Windows logon task / Run-key / Startup shortcut, atomic single-instance lock
  watchdog.ts        `--watchdog` mode: relaunch after crashes, clean exit flag
config/
  index.ts           typed config, atomic persistence, migrations, secrets
protocol/
  router.ts          one inbound pipeline: parse → auth → rate → validate → handler
features/
  register.ts        registers every feature handler
  pairing.handlers   pairing + token re-auth
  input.handlers     mouse, keyboard, macros, stuck-input release
  system.handlers    power, clipboard, telemetry, windows, apps, shell
  screen.handlers    frame loop, subscriber backpressure, display metadata
  remotes.handlers   custom remote CRUD, import/export, action dispatch
security/
  tls.ts             certificate generation, fingerprint, interface selection
  pairing.ts         pairing sessions, PINs, attempt limits, random token hashes
  auth.ts            per-connection state, token bucket, broadcasts
input/               Win32 SendInput via koffi (mouse, keyboard, VK codes)
system/              clipboard-native, clipboard watcher, telemetry, windows/apps,
                     shell, monitor, console window
capture/             screenshot-desktop + sharp JPEG pipeline
server/
  tls-server.ts      control transport
  http-server.ts     console, MJPEG screen, local actions
  console.ts         static console renderer (no CDN)
  logger.ts          ring buffer + rotating file logs
  plugins.ts         action registry for data-driven custom remotes
discovery/mdns.ts    Bonjour advertisement
tray/                Windows tray menu
```

### 2.2 Mobile app (`app`)

```
app/                     Expo Router routes
  index.tsx              discovery / saved devices / pairing entry
  pair.tsx               manual + QR pairing, certificate pinning handshake
  scanner.tsx            QR scanner (jetdesk://, https, raw JSON)
  remote/
    _layout.tsx          persistent dock + drawer + recovery overlay
    home.tsx             Command Center: quick access, favorites, remotes, recent
    mouse.tsx            low-latency trackpad, gestures, gyro laser
    keyboard.tsx         type-to-PC, modifiers, shortcuts, arrows, F-keys
    media.tsx            volume/transport with hold-to-repeat
    apps.tsx             running windows + Start-menu app launcher
    screen.tsx           live view, tap-to-click, long-press right-click
    clipboard.tsx        two-way text clipboard
    power.tsx            lock/sleep/display/sign-out/restart/shutdown + WOL info
    terminal.tsx         allow-listed commands, full command lines
    telemetry.tsx        live CPU/RAM/GPU/network/uptime
    custom/              remotes library, editor, builder
    settings.tsx         session, device, stream, haptics, diagnostics
src/
  network/ConnectionManager.ts   TLS lifecycle, pinning, heartbeat, backoff
  network/protocol.ts            message constants and payload contracts
  contexts/ConnectivityContext   React facade for discovery/session/stream
  store/deviceStore.ts           persisted devices + tokens (MMKV)
  store/connectionStore.ts       runtime status/latency/capabilities
  store/settingsStore.ts         preferences, favorites, recents, quick apps
  components/                    shared UI, Command Center, remotes
  constants/                     theme, icon map, built-in remotes
  hooks/useCustomRemotes.ts      one shared custom-remote subscription
  utils/haptics.ts               respects the haptics setting
```

---

## 3. Runtime lifecycle

```mermaid
stateDiagram-v2
  [*] --> Starting
  Starting --> Running: lock acquired, cert loaded, servers listening
  Starting --> AlreadyRunning: instance lock held
  AlreadyRunning --> [*]: open console, exit code 2
  Running --> Stopping: tray Exit / console Stop / SIGTERM
  Stopping --> [*]: graceful flag + cleanup + exit 0
  Running --> Crashed: uncaught exception
  Crashed --> [*]: exit code 1
```

* **Single instance** — atomic `~/.jetdesk/daemon.pid` creation (hard link/`COPYFILE_EXCL`) with a boot epoch; a recycled PID from an earlier boot is ignored.
* **Graceful exit** — writes `~/.jetdesk/stop.flag`; the watchdog sees it and exits instead of relaunching.
* **Crash** — the watchdog waits 1 s, 2 s, 4 s … up to 30 s and relaunches.
* **Logon** — scheduled task preferred; registry Run key and Startup-folder shortcut fallbacks launch the watchdog with `--watchdog --background`. If both fire, the atomic lock lets one instance win and the loser exits with code 2.
* **Watchdog crash** — the scheduled task (when available) restarts it. The user-level fallbacks are intentionally simple and have no second-level supervisor; the OS logon trigger is the recovery point.

### Startup sequence

1. `initLogger` (file + ring buffer).
2. Watchdog mode short-circuit (`--watchdog`).
3. Acquire single-instance lock.
4. Initialize Win32 input.
5. Load/generate TLS certificate.
6. Advertise mDNS.
7. Start HTTPS console/API + MJPEG.
8. Start raw TLS control server.
9. Initialize tray, logon registration.
10. Start native clipboard watcher.
11. Optionally open console (manual launch only), hide the console window.

### Shutdown sequence

Stop clipboard → telemetry → screen streams → shell children → release held keys/buttons → mDNS → tray → HTTP/TLS servers → remove lock → flush logs.

---

## 4. Data flows

### Pairing

```mermaid
sequenceDiagram
  participant C as Phone
  participant D as Daemon
  C->>D: TCP + TLS (self-signed)
  D-->>C: pairing.challenge {nonce, certFingerprint, server}
  C->>C: verify peer fingerprint (SHA-256, pinned)
  alt QR invite
    C->>D: pairing.verify {pin, pairingId, nonce, fingerprint}
  else manual PIN
    C->>D: pairing.verify {pin, nonce, fingerprint}
  end
  D-->>C: pairing.accept {sessionToken}
  D-->>C: server.hello {capabilities, ports, limits}
```

* The phone rejects a certificate that does not match the saved pin or the pairing challenge.
* The console generates a one-time invite with a 5-minute PIN. Five wrong PINs invalidate the invite.
* Pairing failures are rate-limited per IP and never clear a previously valid token.

### Reconnect

```mermaid
sequenceDiagram
  participant C as Phone
  participant D as Daemon
  C->>D: TLS + pairing.challenge
  C->>D: auth.token {token}
  D-->>C: pairing.accept
  D-->>C: server.hello
```

Tokens are random 32-byte secrets. Only a SHA-256 hash is stored in `config.json`, so deleting a paired device in the console revokes the token immediately.

### Input

`input.mouse.move` accumulates deltas on the daemon and flushes at 60 Hz, decoupling network jitter from cursor motion. Keyboard and mouse-down state is tracked so a dropped socket releases held keys/buttons.

### Screen

`screen.start` adds a subscriber. One shared capture loop serves all subscribers at the highest requested FPS/quality/scale. Frames include source dimensions for tap mapping. A socket with more than 2 MiB queued is skipped rather than growing daemon memory without bound.

### Clipboard

The native Win32 clipboard is polled with `GetClipboardSequenceNumber`; text is read only when the sequence changes. PowerShell is a fallback, not the normal path. No authenticated clients means no clipboard reads at all.

---

## 5. Design principles

1. **One inbound pipeline** — every message goes through authentication, rate budgeting, payload validation and error envelopes in `protocol/router.ts`. Features register handlers; they do not parse raw sockets.
2. **Contracts live with the transport** — `app/src/network/protocol.ts` mirrors the daemon's message names and payloads. `docs/PROTOCOL.md` is the human-readable source of truth.
3. **Data over code for remotes** — custom remotes are JSON button layouts resolved through a daemon action registry. Import/export is safe because unknown actions fail closed.
4. **Never leave the host in a held state** — release keys/buttons on disconnect, screen blur and shutdown.
5. **Local-first administration** — pairing and destructive actions originate on the PC, not from an unauthenticated LAN page.
6. **Fail visible** — errors use a structured `error` envelope; the UI keeps context with a recovery overlay instead of silently navigating away.
7. **Supervise the process, not the UI** — the daemon is a background service that survives crashes; the phone can reconnect.

---

## 6. Failure modes and recovery

| Failure | Detection | Recovery |
|---|---|---|
| PC offline / wrong IP | 10 s connect timeout | Error banner, retry |
| TLS fingerprint changed | peer cert vs pin | Hard stop, explicit re-pair |
| Token expired/revoked | `TOKEN_INVALID` | Clear token, show recovery/re-pair |
| Wi-Fi blip | socket close / pong > 24 s | Exponential backoff, 8 attempts |
| App backgrounded | AppState | Pause heartbeat, defer reconnect |
| Phone dies mid-drag | socket close | Daemon releases all held input |
| Slow phone / screen backlog | socket queue > 2 MiB | Drop frames for that subscriber |
| Daemon crash | watchdog observes non-zero exit | Relaunch with backoff |
| User exit | stop flag | Watchdog exits; no restart until next logon |
| Port in use | server `EADDRINUSE` | Error log; losing instance exits with code 2, watchdog does not restart it |
| Console accessed from LAN | remote address check | 403 unless opt-in + token |
| Clipboard locked | OpenClipboard retry | Skip poll cycle; no crash |
| PowerShell missing | native clipboard still works | Clipboard fallback fails gracefully |

---

## 7. Extension points

### Add a daemon message

1. Add the name to `app/src/network/protocol.ts`.
2. Register a handler in `daemon/src/features/*.handlers.ts`.
3. Add payload validation in the handler or router option.
4. Document it in `docs/PROTOCOL.md`.
5. Add a client listener via `connectionManager.on(...)`.

### Add a remote action

1. Register it in `daemon/src/server/plugins.ts` (`actionRegistry`).
2. Add it to `ACTION_TYPES` in `app/src/constants/remotes.ts` if the editor should expose it.
3. Add the payload field to `ButtonConfigModal` if needed.
4. Unknown actions fail closed and are reported to the phone.

### Add a built-in remote

Add a `RemoteConfig` to `app/src/constants/remotes.ts` and include it in `BUILTIN_REMOTES`. The remotes library and Command Center pick it up automatically.

### Add a new screen

1. Create `app/remote/<name>.tsx`.
2. Add a `Tabs.Screen` in `app/remote/_layout.tsx`.
3. Add a `MODULES` entry in `NavigationDrawer.tsx`.
4. Add it to the dock only if it is a top-four destination.

---

## 8. Scale and limits

* Control transport: one TLS socket per phone, NDJSON, `setNoDelay(true)`.
* Input budget: 400 messages/s per connection, 2× burst, silent drop above budget.
* Frame size: 4 MiB inbound frame limit; 8 MiB client buffer limit.
* Clipboard: 256 KiB text limit.
* Screen: 30 FPS ceiling, 95 quality ceiling, 1.0 scale ceiling.
* Custom remotes: 100 buttons per remote, 100 remotes per import batch.
* Logs: 800 in-memory entries, 5 MiB × 3 rotating files.

---

## 9. Explicitly retired

See `docs/DEPRECATIONS.md`. The short version:

* React/Babel CDN console → static asset, zero network dependency.
* LAN-open pairing/QR generation → loopback-only console.
* Deterministic HMAC session tokens → random tokens hashed at rest.
* PowerShell clipboard polling → native Win32 sequence-number polling.
* Per-frame screen logging → one backend log line.
* `suppressCloseHandling` → socket generation tokens.
* Split-space shell execution → full command line.
* Hidden nine-tab navigation → persistent dock + drawer + Command Center.
* `remote-editor` route stub → `remote/custom/[id]/edit`.
* Stored PINs → never persisted.

---

## 10. Known gaps / next

* Wake-on-LAN from the phone requires UDP; the daemon cannot wake itself. The UI reports this honestly instead of faking it.
* Now-playing metadata (SMTC) is not yet surfaced; media controls use Windows media keys.
* File transfer and a browser-based remote are not implemented.
* Multi-monitor selection exists in the capture API but the phone UI currently streams the active display set; a display picker is planned.
* The scheduled-task path may require elevation on some systems; the registry + watchdog fallback is used automatically.
