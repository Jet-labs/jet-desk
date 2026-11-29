---
layout: default
title: "Roadmap"
---

# Roadmap — Toward Unified Remote Parity

The 1.1 overhaul covers the high-value remote-control loop. This document is the deliberate backlog, ordered by user value and risk.

## Implemented in 1.1

- Trackpad, multi-touch scroll, pinch zoom, drag, gyro laser
- Keyboard, text injection, shortcuts, modifiers, F-keys
- Media/volume transport with hold-to-repeat
- App launcher and window management
- Live screen view with tap-to-click and right-click
- Two-way clipboard
- Power controls with cancellable delay and WOL explanation
- Seven built-in remotes + custom remotes with editor/import/export
- Terminal with allow-list policy and process-tree kill
- Live telemetry
- Pairing, pinning, token revocation, local-only console
- Logon task, watchdog crash restart, single-instance lock, rotating logs
- Command Center home, persistent dock, recovery overlay

## Next (high value)

1. **Now Playing (SMTC)**
   - Read Windows `GlobalSystemMediaTransportControlsSessionManager`.
   - Show title/artist/album/art and progress in the Media screen.
   - Requires a C# helper via PowerShell `Add-Type` or a small native bridge. Keep it optional so media keys still work when it fails.

2. **Wake-on-LAN from the phone**
   - Add a UDP capability. `react-native-tcp-socket` is TCP-only; use `react-native-udp` or a tiny native module.
   - Store the PC MAC from `server.hello`, send the magic packet from the same subnet.
   - Also support a “wake via another JetDesk host” relay for routed VLANs with explicit consent.

3. **File transfer**
   - Add `expo-document-picker` / share-sheet intake.
   - Chunked upload over TLS with a per-transfer id, SHA-256 checksum and a 100 MB cap.
   - Save to a user-chosen folder; never silently overwrite.
   - Progress UI with cancel and integrity verification.

4. **Display picker / multi-monitor**
   - `screen.info` already lists displays.
   - Add a selector in the Screen screen and pass `display` to `screen.start`.
   - Include virtual-desktop bounds in frame metadata so tap mapping is exact on negative-origin monitor layouts.

5. **Web remote**
   - A phone-friendly `/remote` page served by the daemon.
   - Pair with a PIN, store a scoped token, use the same protocol over HTTPS/WebSocket or short HTTP commands.
   - Useful when the native app is unavailable or for a tablet browser.

## Next (hardening)

6. **Per-device scopes**
   - input-only, screen-only, shell, power.
   - Default a new device to input + screen; shell/power require an explicit grant in the console.
   - This limits the blast radius of a stolen phone.

7. **Audit log**
   - Record actor, action, target and result for shell, power, app launch and pairing.
   - Do not log keystrokes or clipboard contents.
   - Keep the last 500 actions in a separate file.

8. **Connection quality metrics**
   - Track RTT percentiles, dropped input budget, screen frame drops.
   - Show a simple quality badge with a tooltip.

9. **macOS / Linux daemon**
   - The current daemon is Win32-specific by design.
   - Extract a platform interface for input, clipboard, windows, power and capture before adding another OS.

10. **Encrypted token storage**
    - Move the Android session token from MMKV to Android Keystore-backed storage when a secure storage module is added.
    - Keep revocation as the primary mitigation.

## Deliberately not planned

- Cloud relay / internet exposure. JetDesk is a LAN tool; use a VPN if needed.
- Screen casting *from* the phone without a standards-based receiver. The old “Cast phone to PC” button only opened Windows projection settings; it was removed rather than faked.
- Storing pairing PINs. They are one-time secrets.
- Running the daemon as SYSTEM by default. It needs the interactive desktop for `SendInput` and screen capture.

## Definition of done for a feature

1. Protocol documented in `docs/PROTOCOL.md`.
2. Daemon handler validates its payload and fails closed.
3. Phone UI has a clear empty/loading/error state.
4. Works after a daemon restart and a Wi-Fi blip.
5. `npm run typecheck` and the smoke test pass.
6. No new per-frame or per-keystroke logs.
7. Security impact considered in `docs/SECURITY.md`.
