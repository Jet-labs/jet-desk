---
layout: default
title: "Deprecations"
---

# Deprecations and Retired Designs

This project accumulated shortcuts while it was being prototyped. v1.1.0 retires the ones that caused real bugs, security holes or unnecessary support burden.

## Retired

| Old behavior | Why it was retired | Replacement |
|---|---|---|
| React 18 + Babel Standalone loaded from three CDNs | Console failed offline and trusted third-party scripts | `daemon/assets/console.html`, dependency-free static asset |
| LAN-open console/API and `/api/pair/generate` | Anyone on the LAN could mint a pairing PIN and take over the PC | Loopback-only console; optional LAN access requires a per-install token |
| `rejectUnauthorized: false` and no fingerprint check | MITM vulnerability | SHA-256 peer certificate pinning in `ConnectionManager` |
| Deterministic HMAC session tokens derived from the TLS key | No per-device revocation or rotation | Random 32-byte tokens; only SHA-256 hashes stored; rotation on every pairing |
| Global PIN used for every pairing session | Concurrent invites overwrote each other; harder to audit | Per-invite PIN hash + optional legacy manual PIN path |
| PowerShell `Get-Clipboard` / `Set-Clipboard` every 2 s | High CPU, process spam, quoting bugs | Native Win32 clipboard with `GetClipboardSequenceNumber`; PowerShell fallback only |
| Logging every input message | Console/log flood at 60–200 Hz | Input types are debug-level and not logged per event |
| Logging multiple lines per captured screen frame | Useless log volume and latency | One backend log line on first frame |
| Rate limiter destroyed the socket at 200 msg/s | Gyro and fast trackpad input disconnected users | Per-connection token bucket, 400/s default, silent drop |
| `suppressCloseHandling` boolean | Leaked across attempts; stale close events corrupted new sessions | Per-socket generation counter; stale events ignored |
| Splitting terminal commands on whitespace in the app | Quoted args and pipes broke | Send the full command line; daemon executes via shell |
| `remote-editor` navigation target | Route did not exist; creating a remote navigated nowhere | `remote/custom/[id]/edit` |
| `CustomRemoteConfig` with zero buttons rejected by daemon | “Create remote” always failed before the canvas step | Empty layouts are valid during creation |
| Hidden nine-tab navigation with no bottom bar | Every action required opening a drawer | Persistent dock + Home Command Center + drawer |
| Home redirect to discovery on any transient disconnect | Lost context during Wi-Fi blips | Recovery overlay keeps the session mounted |
| Stored Wi-Fi pairing PIN in device store | PINs are ephemeral; storing them is unnecessary | Removed from `SavedDevice`; old records sanitized on load |
| `activeDeviceId` only in memory | App forgot the last PC after restart | Persisted in MMKV |
| Duplicate protocol constants and ad-hoc string types in screens | Drift and typos | `app/src/network/protocol.ts` + `docs/PROTOCOL.md` |
| Fake “Cast phone to PC” | Opened Windows projection settings but did not cast | Renamed to **Projection settings**; no false promise |
| `system.wol` presented as “wake this PC” | The daemon cannot wake itself while asleep | WOL card explains the LAN sender requirement; daemon only wakes other hosts |
| Auto-open browser on every daemon start | Annoying at every login | `openConsoleOnStart` (default off); manual launches only |
| Multiple daemon instances | Port conflicts and two trays | PID lock + exit code 2; watchdog does not loop |
| No crash recovery | A crash left the PC unreachable until manual start | Watchdog + logon task, Run key and Startup-folder shortcut |
| In-memory-only logs | Hidden console meant no post-crash diagnostics | Rotating `~/.jetdesk/logs/daemon.log` |
| Per-chunk `data.toString()` UTF-8 decoding | A split multi-byte character corrupted clipboard/typing text | Incremental `StringDecoder`/UTF-8 boundary decoder |
| Pairing deduplicated devices by PC certificate fingerprint | Pairing a second phone unpaired the first; all devices share the PC certificate | Stable per-install client id; only temporary `ip:` records are pruned |
| Terminal command `<BottomSheet>` | Incompatible with Reanimated 4 / new architecture on device; input was not reachable | Fixed command panel with normal `TextInput` and preset chips |
| Check-then-write PID lock | Two login mechanisms could start two daemons simultaneously | Atomic hard-link/`COPYFILE_EXCL` lock with boot epoch; loser exits code 2 |
| Keeping a losing daemon alive after `EADDRINUSE` | Tray and mDNS duplicates with no working control ports | Port-bind failure exits code 2 so the watchdog does not restart it |

## Deprecated but still accepted

These remain for compatibility and should not be used by new clients.

| Item | Status | Migration |
|---|---|---|
| `pairing.challenge` with the token in `nonce` for re-auth | Accepted | Send `auth.token` |
| HTTP `/status` | Accepted, local-only | Use `/api/status` |
| HTTP `/devices` | Accepted, local-only | Use `/api/devices` |
| `clipboard.get` / `clipboard.set` | Accepted | Prefer `system.clipboard.*` (both registered) |
| `system.app.launch { path }` | Accepted | Prefer `system.apps.launch { appId }` |
| `system.shell.exec { cmd, args }` | Accepted | Prefer `system.shell.exec { command }` |
| Legacy HMAC session tokens | Accepted until re-pair | Re-pair to receive a random token |
| `system.open_cast` | Accepted | Still opens Windows projection settings |
| `/pair` inline HTML | Redirects | Console `?page=pairing` |

## Compatibility guarantees

* `v: 1` remains in every frame.
* Additive payload fields do not require a version bump.
* Removed fields require `v: 2`.
* The daemon and app should be upgraded together for new features; the old app can still pair and use the core input/system paths.

## Planned removal

| Removal | Target |
|---|---|
| Legacy HMAC token validation | Next major release, after one release of re-pair messaging |
| `pairing.challenge` token alias | Next major release |
| HTTP `/status` and `/devices` | Next major release |
| `system.app.launch` path variant | After custom remotes migrate to app IDs |
