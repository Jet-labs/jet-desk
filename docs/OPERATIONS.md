---
layout: default
title: "Operations"
---

# JetDesk Operations Guide

## Install / run

### End user

1. Download `JetDeskDaemon.exe` from the [latest release](https://github.com/Jet-labs/jet-desk/releases/latest) and run it.
2. Accept the Windows Firewall prompt for private networks.
3. The tray icon appears. Choose **Open Console**.
4. In the console, **Pairing → Generate QR Code**.
5. Install `JetDeskApp.apk` from the same release and scan the QR, or enter the 6-digit PIN.

The daemon does **not** open a browser automatically at login. Use the tray or `openConsoleOnStart` for manual launches.

### Developer

```powershell
cd daemon
npm install
npm run start        # nodemon + tsx
```

```powershell
cd app
npm install
npm run android     # or: npx expo start
```

The daemon hides its console only for packaged builds. Development runs keep the terminal visible (`--show-console` is also accepted).

---

## Ports

| Port | Protocol | Purpose |
|---|---|---|
| `57423` | raw TLS | control protocol (NDJSON) |
| `57424` | HTTPS | local console, pairing API, MJPEG screen, app/window APIs |
| mDNS | UDP 5353 | `_jetdesk._tcp.local` discovery |

Both TCP ports bind `0.0.0.0` so the phone can connect. The console itself enforces loopback-only access; do not expose `57424` to the internet.

---

## Auto-start and crash supervision

On Windows the daemon tries, in order:

1. **Scheduled task** `JetDeskDaemon` at logon, running `JetDeskDaemon.exe --watchdog --background`.
2. **Registry Run key** fallback, running the same watchdog command through PowerShell.
3. **Startup folder shortcut** fallback, for managed machines where the task scheduler denies user tasks or the Run key is disabled by policy. It points at the same watchdog command and is created alongside the Run key.

The watchdog:

* clears the graceful-exit flag at startup;
* spawns the daemon with `--background`;
* restarts after a non-zero exit with exponential backoff (1 s → 30 s);
* exits when the user chooses **Exit JetDesk** (the daemon writes `~/.jetdesk/stop.flag`);
* exits when it sees exit code 2 (another instance owns the lock).

Task Scheduler creation can fail with `Access is denied` on locked-down machines. The registry and Startup-folder fallbacks are automatic and still provide auto-start and crash restart. They rely on the user's logon session.

The auto-start entry stores the absolute path of the EXE that installed it. If you move the JetDesk folder, launch the EXE once from the new location (or toggle **Start on Windows Login**) so the task and registry command are rewritten to the new path. The Startup-folder shortcut is visible via `shell:startup` if you need to inspect or remove it manually.

Toggle startup from the tray **Start on Windows Login** item or the console Settings page. Turning off **Restart after a crash** rewrites the registered command to launch the daemon directly instead of the watchdog.

---

## Files and logs

| Path | Contents |
|---|---|
| `~/.jetdesk/config.json` | settings, paired devices, token hashes, custom remotes |
| `~/.jetdesk/config.backup.json` | previous config (best effort) |
| `~/.jetdesk/server.crt` / `server.key` | TLS identity; deleting forces re-pair |
| `~/.jetdesk/daemon.pid` | single-instance lock |
| `~/.jetdesk/stop.flag` | graceful-exit marker for the watchdog |
| `~/.jetdesk/logs/daemon.log` | rotating daemon log (5 MiB × 3) |
| `~/.jetdesk/logs/watchdog.log` | restart decisions and crash exits |

Rotate/delete logs while the daemon is stopped. The in-memory ring buffer keeps the last 800 entries for the console.

---

## Troubleshooting

### Phone cannot find the PC

* Confirm both devices are on the same subnet/VLAN.
* Check that the Windows network profile is **Private**.
* Allow mDNS UDP 5353 and the two TCP ports in Windows Firewall.
* VPNs and guest Wi-Fi often block multicast; use **Manual IP** or scan the QR code.
* The daemon advertises the first non-internal IPv4. Multi-NIC systems may advertise a virtual adapter; use the console's Local IP or manual entry.

### Manual pairing fails

* The PIN is shown only after **Generate QR Code** on the PC.
* PINs expire after 5 minutes.
* After five wrong PINs the invite is invalid; generate a new code.
* If the PC certificate was regenerated, the phone must forget the device and re-pair.

### “Certificate changed” / `CERT_MISMATCH`

The daemon's TLS identity no longer matches the pin. This is expected after reinstalling or deleting `server.key`. Remove the saved device on the phone, then pair again. Do not disable pinning to “fix” it.

### Sessions disconnect every few seconds

* Check `daemon.log` for TLS/port errors.
* Confirm only one daemon instance is running (`daemon.pid`, tray icon).
* Check for a firewall/IPS that resets long-lived TLS sockets.
* The phone reconnects with backoff for 8 attempts; after that, use **Reconnect** in the recovery overlay.

### Console says “Local access required”

Open it via the tray **Open Console** item. If you need LAN access, enable **Allow LAN console** in Settings and use the tokenized URL from the tray. The token sets an HttpOnly cookie.

### Screen stream is blank / slow

* The PC may be locked or on a secure desktop; Windows blocks capture.
* Lower FPS/quality/scale in Settings.
* Check `captureMs` in the stream footer. First frame includes sharp initialization.
* The daemon drops frames for slow clients instead of buffering without bound.

### Clipboard is not syncing

* Native Win32 clipboard is the default; check `daemon.log` for `Native Win32 clipboard initialized`.
* Some password managers mark clipboard content as sensitive; Windows may block or clear it.
* The watcher skips reads when no authenticated clients are connected.
* 256 KiB text cap; images/files are not transferred.

### Stuck Ctrl / mouse button

The daemon releases held input on disconnect. If an application still behaves oddly, run `input.release_all` from the phone or restart the daemon from the tray. Avoid killing the daemon with Task Manager while holding a modifier.

### Auto-start does not work

* Tray → **Start on Windows Login**.
* Check `schtasks /Query /TN JetDeskDaemon` and `reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v JetDeskDaemon`.
* Check `watchdog.log` for spawn failures.
* The packaged executable path must be stable; moving the `.exe` breaks the registered command.

### Build fails

* `daemon`: `npm install`, then `npm run build:exe`. `sharp` is a native dependency; ensure the architecture matches.
* `app`: `cd app; npx expo export --platform android` for a bundle check; `cd android; gradlew.bat assembleRelease` for the APK.
* `scripts/build-release.ps1` builds both and copies to `/downloadables/`.

---

## Verification commands

```powershell
# daemon typecheck
cd daemon; npx tsc --noEmit

# app typecheck
cd app; npx tsc --noEmit

# app bundle smoke test
cd app; npx expo export --platform android --output-dir "$env:TEMP\jetdesk-export"

# console health (loopback)
curl.exe -k https://127.0.0.1:57424/api/health

# console must be blocked from a LAN address
curl.exe -k -o NUL -w "%{http_code}" https://<LAN-IP>:57424/api/status
```

---

## Reset / uninstall

1. Tray → **Exit JetDesk**.
2. Delete `~/.jetdesk` to remove config, certificate, tokens and logs.
3. Delete the scheduled task / Run key via the tray toggle or:
   ```powershell
   schtasks /Delete /TN JetDeskDaemon /F
   reg delete HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v JetDeskDaemon /f
   Remove-Item "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\JetDeskDaemon.lnk"
   ```
4. Uninstall the Android app.

Deleting `server.key` alone forces every phone to re-pair but keeps settings and custom remotes.
