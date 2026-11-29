---
layout: default
title: Local-first remote control for Windows
description: JetDesk turns your Android phone into a fast, private remote for your Windows PC. Raw TLS, certificate pinning, no cloud.
---

<section class="hero">
  <img class="hero-logo" src="{{ '/assets/icon.png' | relative_url }}" alt="JetDesk icon" width="82" height="82">
  <div class="eyebrow">JetDesk 1.1 · Windows + Android</div>
  <h1>Your PC, one tap away.</h1>
  <p class="lede">
    A trackpad, keyboard, media remote, app launcher, live screen and custom button deck for your Windows
    workstation — over a pinned local TLS connection. No cloud account. No port forwarding.
  </p>
  <div class="badges">
    <img src="https://img.shields.io/github/v/release/Jet-labs/jet-desk?style=flat-square&color=3ecf8e" alt="Latest release">
    <img src="https://img.shields.io/badge/Windows-10%2F11-0078D6?style=flat-square" alt="Windows 10 and 11">
    <img src="https://img.shields.io/badge/Android-7.0%2B-3DDC84?style=flat-square" alt="Android 7.0+">
    <img src="https://img.shields.io/badge/license-ISC-3ecf8e?style=flat-square" alt="ISC license">
  </div>
  <div class="button-row">
    <a class="button primary" href="https://github.com/Jet-labs/jet-desk/releases/latest">Download latest release</a>
    <a class="button" href="{{ '/OPERATIONS.html' | relative_url }}">Setup guide</a>
    <a class="button" href="https://github.com/Jet-labs/jet-desk">Source on GitHub</a>
  </div>
</section>

<h2 class="section-title">Built for the way you actually use a PC</h2>
<p class="section-sub">Everything is local, low-latency and designed to be reached with one thumb.</p>

<div class="feature-grid">
  <div class="feature">
    <div class="ico">⌨️</div>
    <h3>Keyboard that behaves</h3>
    <p>Unicode typing, held-key release, modifiers, shortcuts, arrows and function keys. Disconnects never leave a key stuck.</p>
  </div>
  <div class="feature">
    <div class="ico">🖱️</div>
    <h3>Trackpad + live screen</h3>
    <p>Relative trackpad, two-finger scroll, pinch zoom, drag. Tap the live desktop to click exactly where you point.</p>
  </div>
  <div class="feature">
    <div class="ico">🎛️</div>
    <h3>Custom remotes</h3>
    <p>Build button decks for Photoshop, OBS, PowerPoint or anything else. Import and export them as JSON.</p>
  </div>
  <div class="feature">
    <div class="ico">🚀</div>
    <h3>Apps & windows</h3>
    <p>Launch Start-menu apps, pin favourites, and focus, minimise, maximise or close running windows.</p>
  </div>
  <div class="feature">
    <div class="ico">🔐</div>
    <h3>Private by design</h3>
    <p>Raw TLS with SHA-256 certificate pinning, random revocable tokens, loopback-only console and per-IP pairing limits.</p>
  </div>
  <div class="feature">
    <div class="ico">🛠️</div>
    <h3>Supervised daemon</h3>
    <p>Single-instance lock, watchdog restart, logon task, Run-key and Startup-folder fallbacks, rotating logs.</p>
  </div>
</div>

<h2 class="section-title">Download</h2>
<p class="section-sub">Two files. Run the daemon on Windows, install the APK on Android, pair once.</p>

<div class="download-grid">
  <div class="download-card">
    <div class="platform">WINDOWS 10 / 11 · x64</div>
    <h3>JetDeskDaemon.exe</h3>
    <p>Standalone daemon with native input, clipboard, screen capture and the local console. No Node.js install needed.</p>
    <a class="button primary" href="https://github.com/Jet-labs/jet-desk/releases/latest/download/JetDeskDaemon.exe">Download daemon</a>
  </div>
  <div class="download-card">
    <div class="platform">ANDROID 7.0+ · ARM64</div>
    <h3>JetDeskApp.apk</h3>
    <p>The Android client. Sideload the APK, scan the pairing QR from the desktop console, and you are in.</p>
    <a class="button primary" href="https://github.com/Jet-labs/jet-desk/releases/latest/download/JetDeskApp.apk">Download APK</a>
  </div>
</div>

<p style="text-align:center;color:var(--text-3);font-size:13.5px;margin-top:-4px">
  Verify downloads with <a href="https://github.com/Jet-labs/jet-desk/releases/latest/download/SHA256SUMS.txt">SHA256SUMS.txt</a>.
  The APK is signed with the project debug key for sideloading.
</p>

<h2 class="section-title">Quick start</h2>
<div class="feature-grid">
  <div class="feature"><h3>1. Run the daemon</h3><p>Launch <code>JetDeskDaemon.exe</code>, allow it on Private networks, and open the tray → Open Console.</p></div>
  <div class="feature"><h3>2. Pair your phone</h3><p>In the console choose Pairing → Generate QR Code, then scan it from the JetDesk app. Manual 6-digit PIN works too.</p></div>
  <div class="feature"><h3>3. Use it</h3><p>The Command Center opens with the dock: Home, Trackpad, Keyboard, Media and More. Your PC stays on your LAN.</p></div>
</div>

<div class="notice">
  <strong>Security first.</strong> JetDesk can type, click, run shell commands and control power. Keep ports 57423/57424 off the
  internet, pair only from the PC itself, and revoke lost phones from the console.
  <a href="{{ '/SECURITY.html' | relative_url }}">Read the security model →</a>
</div>

<h2 class="section-title">Documentation</h2>
<p class="section-sub">Architecture, protocol, threat model and the verification report.</p>

<div class="doc-grid">
  <a class="doc-card" href="{{ '/ARCHITECTURE.html' | relative_url }}"><strong>Architecture</strong><span>Process model, transport, router pipeline, feature handlers, supervision.</span></a>
  <a class="doc-card" href="{{ '/PROTOCOL.html' | relative_url }}"><strong>Protocol v1</strong><span>Framing, authentication, messages, screen frames and error envelopes.</span></a>
  <a class="doc-card" href="{{ '/SECURITY.html' | relative_url }}"><strong>Security model</strong><span>Pairing, pinning, token storage, console boundary and residual risks.</span></a>
  <a class="doc-card" href="{{ '/OPERATIONS.html' | relative_url }}"><strong>Operations</strong><span>Install, ports, autostart, logs, troubleshooting and uninstall.</span></a>
  <a class="doc-card" href="{{ '/VERIFICATION.html' | relative_url }}"><strong>Verification</strong><span>58 protocol/security checks, emulator matrix and known limitations.</span></a>
  <a class="doc-card" href="{{ '/ROADMAP.html' | relative_url }}"><strong>Roadmap</strong><span>Unified Remote parity and the remaining gaps.</span></a>
</div>
