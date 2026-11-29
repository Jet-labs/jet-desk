# JetDesk

[![Latest release](https://img.shields.io/github/v/release/Jet-labs/jet-desk?style=flat-square&color=3ecf8e)](https://github.com/Jet-labs/jet-desk/releases/latest)
[![Docs](https://img.shields.io/badge/docs-jet--labs.github.io-3ecf8e?style=flat-square)](https://jet-labs.github.io/jet-desk/)
[![Windows](https://img.shields.io/badge/Windows-10%2F11-0078D6?style=flat-square)](#quick-start-end-user)
[![Android](https://img.shields.io/badge/Android-7.0%2B-3DDC84?style=flat-square)](#quick-start-end-user)
[![License](https://img.shields.io/badge/license-ISC-3ecf8e?style=flat-square)](LICENSE)

> **Local-first remote control for your Windows workstation.**
> Raw TLS, certificate pinning, native Win32 input, a supervised background daemon, and a phone UI built around the things you actually do at a desk.

**[Download](https://github.com/Jet-labs/jet-desk/releases/latest)** · **[Documentation](https://jet-labs.github.io/jet-desk/)** · **[Verification report](docs/VERIFICATION.md)**

JetDesk is a two-part system:

1. **Daemon** — a supervised Windows background process that owns input, screen capture, clipboard, power, apps, windows and shell policy.
2. **App** — an Expo/React Native Android client with a Command Center, trackpad, keyboard, media, app launcher, screen view, clipboard, power and custom remotes.

Everything stays on your LAN. There is no cloud account and no port-forwarding requirement.

---

## What changed in 1.1

This release is an overhaul, not a reskin:

- **New Command Center home** — quick access, favorites, recent actions, built-in remotes, custom remotes, quick-launch apps and a live latency pill.
- **Persistent bottom dock** — Home, Trackpad, Keyboard, Media, More. No more opening a drawer for every action.
- **Dedicated keyboard remote** — type-to-PC, paste, modifiers, arrows, function keys and 16 shortcuts.
- **Apps & windows** — launch Start-menu apps, pin favorites, focus/minimize/maximize/close windows.
- **Screen view with tap-to-click** — long-press for right-click, live resolution/capture stats, start/stop, settings.
- **Remotes library** — Media, Browser, Video, Presentation, Office, Desktop, System + custom layouts.
- **Hugely expanded built-in remotes** — browser, video, Office/PowerPoint, desktop/window controls.
- **Crash-restart supervision** — logon task, registry and Startup-folder watchdog fallbacks, atomic single-instance lock, graceful-exit flag.
- **Local-only console** — no CDN, no React/Babel, loopback-only by default, optional tokenized LAN access.
- **Certificate pinning** — the phone now verifies SHA-256 fingerprints; MITM is rejected.
- **Random, revocable session tokens** — hashed at rest, rotated on pairing.
- **Native clipboard** — Win32 sequence-number polling instead of spawning PowerShell twice a second.
- **Screen stream hardening** — shared capture loop, metadata for tap mapping, backpressure drops, packaged `sharp` JPEG backend, no per-frame logs.
- **Reliability fixes** — manual pairing works, multiple phones no longer unpair each other, UTF-8 chunk boundaries are preserved, stuck mouse/keys release on disconnect, full shell command lines, terminal input works, custom remote creation works, no stale socket events.

---

## Features

### Input

- Relative trackpad with 60 Hz daemon-side flush and configurable sensitivity.
- One-finger move, two-finger scroll, pinch-to-zoom, long-press drag.
- Gyroscope laser with complementary filter fusion and adaptive filtering.
- Left/right click toggles, double-click, middle-click via remotes.
- Unicode text injection (including emoji), modifier row, shortcuts, macros.
- Held-input tracking: disconnect/blur releases keys and buttons.

### System

- Lock, sleep, display-off, sign-out, restart, shutdown (10-second cancellable delay).
- CPU/RAM/GPU/network/uptime telemetry only while subscribed.
- Clipboard text bridge with native Win32 polling and 256 KiB cap.
- App launcher backed by `Get-StartApps`; running-window focus/minimize/maximize/close.
- Policy-controlled terminal with full command lines, output caps and process-tree kill.
- Custom remotes as JSON data with import/export and an action registry.

### Screen

- Low-latency JPEG stream over the same pinned TLS socket.
- One shared capture loop for all subscribers.
- Frame backpressure: slow clients are skipped, not buffered.
- Tap-to-click mapped to virtual-desktop coordinates, long-press right-click.
- Quality/FPS/scale controls with live capture timing.

### Operations

- Tray: console, pairing, restart, auto-start, console window, exit.
- Scheduled task at logon; registry Run key and Startup-folder shortcut fallbacks when Task Scheduler denies access.
- Rotating file logs, 800-entry console ring buffer, crash handlers.
- Config backed up atomically; secrets generated once and persisted.
- mDNS discovery with manual IP and QR fallbacks.
- Atomic single-instance lock with boot epoch; duplicate launch exits cleanly with code 2.

---

## Unified Remote parity

| Capability | JetDesk 1.1 |
|---|---|
| Trackpad / mouse / scroll / drag | ✅ |
| Keyboard / shortcuts / modifiers | ✅ |
| Media keys / volume / transport | ✅ |
| Screen viewing | ✅ (tap-to-click) |
| App launcher | ✅ |
| Window management | ✅ |
| Clipboard sync | ✅ (text) |
| Power controls | ✅ (cancellable delay) |
| Custom remotes | ✅ (builder, import/export) |
| Built-in remote library | ✅ (7 remotes) |
| Server console / pairing | ✅ (local-only) |
| Auto-start / crash restart | ✅ |
| mDNS discovery | ✅ |
| Remote terminal | ✅ (policy-controlled) |
| Wake-on-LAN | ⚠️ UI explains LAN sender requirement; daemon can wake *other* hosts |
| Now-playing metadata (SMTC) | ⚠️ Planned; media keys work today |
| File transfer | ⚠️ Planned |
| Browser-based remote | ⚠️ Planned |
| Widgets / Wear OS | ⚠️ Planned |
| Bluetooth / USB transport | ⚠️ Planned (LAN TLS today) |

---

## Architecture

```mermaid
flowchart LR
  Phone["Android app"] <-->|"TLS 57423 · NDJSON"| Daemon["JetDesk Daemon"]
  Browser["Local console"] <-->|"HTTPS 57424 · loopback"| Daemon
  Daemon --> Win32["Win32 / SendInput / clipboard / windows / power"]
  Daemon --> mDNS["_jetdesk._tcp"]
```

- **Transport:** raw TLS 1.2+ with newline-delimited JSON. No HTTP/WebSocket overhead on the input path.
- **Inbound pipeline:** `protocol/router.ts` owns parse → auth → rate budget → payload validation → handler → structured error envelope.
- **Feature handlers:** pairing, input, system, screen and custom remotes register into the router. One switch statement no longer owns the world.
- **Security:** self-signed certificate pinned by SHA-256; random per-device tokens hashed at rest; loopback console; per-IP pairing limits; per-connection input rate budget.
- **Supervision:** watchdog process, logon task with Run-key and Startup-shortcut fallbacks, atomic PID lock with boot epoch, graceful-exit flag, rotating logs.
- **Client:** one `ConnectionManager` singleton with generation-safe sockets, certificate pinning, pong deadline, background-aware reconnect and latency reporting.

Deep dives (also published at **https://jet-labs.github.io/jet-desk/**):

- [Release notes](https://github.com/Jet-labs/jet-desk/releases/latest)
- [Architecture](docs/ARCHITECTURE.md)
- [Protocol v1](docs/PROTOCOL.md)
- [Security model](docs/SECURITY.md)
- [Operations / troubleshooting](docs/OPERATIONS.md)
- [Deprecations and retired designs](docs/DEPRECATIONS.md)
- [Verification report](docs/VERIFICATION.md)
- [Roadmap / Unified Remote parity](docs/ROADMAP.md)

---

## Quick start (end user)

1. Download both files from the [latest GitHub release](https://github.com/Jet-labs/jet-desk/releases/latest).
2. Run `JetDeskDaemon.exe` on Windows.
3. Accept the Windows Firewall prompt on **Private** networks.
4. Open **JetDesk** from the tray → **Open Console**.
5. **Pairing → Generate QR Code**.
6. Install `JetDeskApp.apk`, open it and **Scan QR Code** (or type the PIN).
7. The app connects and opens the Command Center.

The APK is `arm64-v8a`, Android 7.0+ (API 24), signed with the project debug key for sideloading. Verify downloads against `SHA256SUMS.txt` in the release. The daemon is a standalone executable; Node.js is not required at runtime.

The daemon does **not** open a browser on every login. Use the tray, or enable **Open console on manual start**.

### If discovery does not work

Use **Manual IP** on the phone. The PC's address is shown in the console dashboard. mDNS is often blocked by VPNs, guest Wi-Fi and some routers.

---

## Development

### Requirements

- Node.js 20+
- Windows 10/11 for the daemon (Win32 FFI via `koffi`)
- Android Studio / Android SDK for the APK
- Python 3 + MSVC C++ build tools for native Node modules (`koffi`, `sharp`)

### Daemon

```powershell
cd daemon
npm install
npm run start        # nodemon + tsx
```

### App

```powershell
cd app
npm install
npm run android      # or: npx expo start
```

### Typecheck / smoke test

```powershell
cd daemon; npx tsc --noEmit
cd app;    npx tsc --noEmit
cd app;    npx expo export --platform android --output-dir "$env:TEMP\jetdesk-export"
```

### Production build

```powershell
.\scripts\build-release.ps1
```

Outputs:

- `downloadables/JetDeskDaemon.exe`
- `downloadables/JetDeskApp.apk`
- `downloadables/SHA256SUMS.txt`

Packaged artifacts are written to `downloadables/` (gitignored) and are the files uploaded to a GitHub release. Build from source if you need another ABI or a production keystore. The release process is documented in [Operations](docs/OPERATIONS.md).

---

## Configuration

`~/.jetdesk/config.json` is created on first run. Most fields are editable from the console:

| Field | Default | Notes |
|---|---|---|
| `wsPort` | 57423 | raw TLS control port |
| `httpPort` | 57424 | HTTPS console/API |
| `autoStartOnBoot` | true (packaged) | logon task / Run key / Startup shortcut |
| `autoRestartOnCrash` | true | watchdog supervision |
| `openConsoleOnStart` | false | manual launches only |
| `allowLanConsole` | false | requires console token |
| `clipboardSync` | true | native sequence polling |
| `clipboardPollMs` | 1000 | only reads on change |
| `screenCaptureFps` | 15 | 1–30 |
| `screenCaptureQuality` | 60 | 10–95 |
| `screenCaptureScale` | 0.5 | 0.2–1.0 |
| `inputRateLimitPerSecond` | 400 | per connection |
| `allowCustomShellCommands` | true | set false for allow-list-only |
| `allowedShellCommands` | [] | executable names |

Secrets and identities live beside it: `server.crt`, `server.key`, `daemon.pid`, `stop.flag`, `logs/`.

---

## Security notes

- Pairing codes are one-time, 5-minute, attempt-limited. Generate them only when you are at the PC.
- The console is loopback-only by default. Enabling LAN console access requires the per-install token.
- The phone pins the daemon certificate. If the certificate changes, re-pair; do not disable pinning.
- Session tokens are random and revocable; remove a lost phone from the console.
- Shell execution is full user-level access. Disable custom commands if you do not need a terminal.
- Do not expose 57423 or 57424 to the internet.

Read [docs/SECURITY.md](docs/SECURITY.md) before enabling shell or LAN console access.

---

## Project layout

```
app/            Expo / React Native Android client
daemon/         Windows background service (TypeScript + koffi + sharp)
docs/           architecture, protocol, security, operations, verification
scripts/        production build + end-to-end verification
downloadables/  local packaged artifacts (gitignored; uploaded to Releases)
```

---

## License

[ISC](LICENSE). JetDesk controls a real computer; use it only on machines you own or are authorized to control.
