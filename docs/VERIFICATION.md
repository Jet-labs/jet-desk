---
layout: default
title: "Verification report"
---

# Verification Report — v1.1.0

Environment: Windows 11 (10.0.26200), Node 22, Android Emulator 37.1.11, Android 16 / API 36, `x86_64`, 1080×2400.

## Automated protocol, console and security suite

`scripts/deep-verification.mjs` — **58/58 checks passed** against the packaged `JetDeskDaemon.exe`.

| Area | Checks |
|---|---|
| Console | self-contained HTML, status/devices/config/logs/apps/windows, 404, invalid config, CSRF, loopback-only, token LAN access + cookie, remote CRUD, action validation |
| Pairing/auth | pre-auth rejection, invalid token, invite pairing, token re-auth, wrong PIN + retry, certificate mismatch, unknown invite, replay, legacy PIN, rename, live-socket revocation |
| Protocol | invalid JSON, wrong version, unknown type, 4 MiB frame limit, plaintext rejection, rate limit, input flood |
| Commands | system.info, 100 heartbeats, 5 concurrent sockets, clipboard 100 KiB + oversize rejection, telemetry, screen display/frames/20 cycles/2 subscribers, shell exec/kill/8 MiB cap, Notepad launch/close, zero- and 100-button remotes, export/import, self-revoke, brute-force lockout |

## Emulator UI tests

| Flow | Result |
|---|---|
| Discovery Hub, manual IP, invalid/unreachable paths | Pass |
| Manual PIN pairing, Command Center, latency, saved-device Continue | Pass |
| Trackpad relative movement | Pass (cursor delta matched swipe) |
| Keyboard type + Enter | Pass (focused terminal title changed to `JETDESK_KEYBOARD_OK`) |
| Media controls (volume up/down, mute twice) | Pass, host volume restored |
| Apps & Windows search, launch, window list | Pass (existing Notepad document left untouched) |
| Screen stream | Pass: daemon 960×540 JPEG; emulator desktop correlation 0.956 |
| Screen tap-to-click | Pass: center tap moved host cursor to 960,541 |
| Clipboard PC → phone, phone → PC, Unicode | Pass |
| Built-in remotes: Media, Browser, Video, Presentation, Office, Desktop, System | Pass |
| Custom remote create (0 buttons), add/edit button, save, render, delete | Pass |
| Terminal output | Pass; command sheet replaced with a fixed panel after the bottom sheet proved unreachable |
| Settings, fingerprint, disconnect, reconnect, device removal | Pass |
| Recovery overlay + Re-pair | Pass (clean manual re-pair) |
| Telemetry live metrics | Pass |
| Power screen + destructive confirm | Restart executed after the 10-second window; cancellation timing was not conclusively measured (test harness lost the race and the PC rebooted) |
| Watchdog crash restart | Pass (child killed, new child healthy) |
| Single-instance | Pass (second EXE exits 2) |
| Port conflict | Pass (EXE exits without starting; ports/logs explain why) |
| Autostart after a real reboot | Pass. Both the Run key and the Startup shortcut fired at logon. The first run exposed a lock race that started two daemons; the lock is now atomic and the losing instance exits with code 2. A simultaneous dual-launch test then converged to one watchdog and one daemon. |
| Autostart shortcut launch | Pass (Startup `.lnk` starts watchdog + daemon) |

## Known test limitations

* `uiautomator` often reported a stale accessibility tree on the Screen tab while the native frame was visibly rendering; verification used screenshot correlation and Glide logs instead.
* A universal `arm64-v8a,x86_64` Gradle build hung during configuration; the shipped APK is `arm64-v8a` and the emulator was tested with a separate `x86_64` build of the same JS.
* Power cancellation was not re-tested after the reboot to avoid another forced restart.

## Artifacts

| File | SHA-256 |
|---|---|
| `downloadables/JetDeskApp.apk` | `2484b72479a2489e59b4f60e7d231f1fc43b7663349461f9a03915bc23d66735` |
| `downloadables/JetDeskDaemon.exe` | `1192d035eebf19d5a78a459cf1db12a718853dcd5f7cdf5a3ea5d935bc0adade` |
