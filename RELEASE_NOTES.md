# JetDesk 1.1.0 — Command Center release

JetDesk turns an Android phone into a fast, private remote for a Windows PC. Everything stays on your LAN: raw TLS with certificate pinning, no cloud account and no port forwarding.

## Download

| Platform | File | SHA-256 |
|---|---|---|
| Windows 10/11 x64 | [JetDeskDaemon.exe](https://github.com/Jet-labs/jet-desk/releases/latest/download/JetDeskDaemon.exe) | `1192d035eebf19d5a78a459cf1db12a718853dcd5f7cdf5a3ea5d935bc0adade` |
| Android 7.0+ arm64 | [JetDeskApp.apk](https://github.com/Jet-labs/jet-desk/releases/latest/download/JetDeskApp.apk) | `2484b72479a2489e59b4f60e7d231f1fc43b7663349461f9a03915bc23d66735` |
| Checksums | [SHA256SUMS.txt](https://github.com/Jet-labs/jet-desk/releases/latest/download/SHA256SUMS.txt) | — |

The APK is signed with the project debug key so it can upgrade over an earlier JetDesk sideload. The daemon is a self-contained caxa executable; Node.js is not required.

## Highlights

- **Command Center home** with favourites, recents, quick actions, built-in remotes, custom remotes and quick-launch apps.
- **Persistent bottom dock**: Home, Trackpad, Keyboard, Media, More.
- **Dedicated keyboard remote**: Unicode typing, modifiers, arrows, function keys and shortcuts, with held-key release on disconnect.
- **Live screen with tap-to-click**, long-press right-click, capture stats and quality/FPS/scale controls.
- **Apps & windows**: launch Start-menu apps and focus, minimise, maximise or close running windows.
- **Seven built-in remotes** (Media, Browser, Video, Presentation, Office, Desktop, System) plus a custom remote builder with import/export.
- **Terminal** with full command lines, output caps and process-tree kill.
- **System monitor**, clipboard bridge, power controls and Wake-on-LAN helpers.

## Security and reliability

- SHA-256 TLS certificate pinning; a changed certificate is rejected instead of silently trusted.
- Random 32-byte session tokens, stored only as SHA-256 hashes, rotated on every pairing and revocable per device.
- Pairing PIN/invite attempt limits and per-IP lockout.
- Loopback-only console by default; optional LAN access requires the per-install console token.
- Single validated protocol router with auth, rate budgets, payload validation and structured errors.
- Supervised daemon: atomic single-instance lock with boot epoch, watchdog restart, logon task, Run-key and Startup-folder fallbacks, graceful-exit flag and rotating logs.
- Native Win32 clipboard, input, screen capture and packaged JPEG backend.

## Fixes worth calling out

- Manual pairing and saved-device reconnect work reliably.
- Pairing a second phone no longer unpairs the first.
- UTF-8 characters split across TLS chunks no longer corrupt clipboard or typing payloads.
- Stale socket events can no longer corrupt a new connection.
- The packaged daemon now includes `sharp` and streams JPEG instead of full-size PNG frames.
- The terminal command panel is reachable on current React Native/Reanimated builds.
- Device removal drops the live socket immediately and the app shows a re-pair recovery screen.

## Install

1. Run `JetDeskDaemon.exe` on Windows and allow it on **Private** networks.
2. Open the tray → **Open Console** → **Pairing → Generate QR Code**.
3. Install `JetDeskApp.apk`, open it, scan the QR (or enter the 6-digit PIN).
4. The Command Center opens. Use Manual IP if mDNS is blocked by a VPN or router.

## Verification

The release was tested with a 58-check protocol/console/security suite and an Android 16 emulator matrix covering pairing, keyboard input, trackpad movement, screen streaming and tap-to-click, clipboard in both directions, remotes, custom remotes, settings, device removal, recovery, watchdog restart and real-reboot autostart.

See [docs/VERIFICATION.md](https://github.com/Jet-labs/jet-desk/blob/master/docs/VERIFICATION.md) for the full report and known limitations.

## Known limitations

- Wake-on-LAN from the phone requires another LAN sender; the sleeping PC cannot wake itself.
- Windows SMTC now-playing metadata is not displayed yet; media keys work.
- File transfer, a browser-based remote, display picker and iOS are on the roadmap.
- The prebuilt APK is arm64 only; build from source for another ABI or a production keystore.

**Full documentation:** https://jet-labs.github.io/jet-desk/
