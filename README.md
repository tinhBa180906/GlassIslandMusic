<div align="center">

<img src="src-tauri/icons/128x128.png" alt="GlassIsland Music" width="82" height="82" />

# GlassIsland Music

*An obsidian & porcelain Dynamic Island crafted for Windows — where music, light, and utility meet at the edge of your screen.*

[![Version](https://img.shields.io/badge/v4.0.0-0F172A?style=flat-square&labelColor=050507)](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)
[![Windows](https://img.shields.io/badge/Windows_10_%7C_11-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)
[![Tauri v2](https://img.shields.io/badge/Tauri_v2_%C2%B7_Rust-1E293B?style=flat-square&logo=tauri&logoColor=FFC131)](https://v2.tauri.app/)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E?style=flat-square)](#license)

<br />

[![Download for Windows](https://img.shields.io/badge/%E2%AC%87_Download_Installer_(.exe)-050507?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)

<br />

[Showcase](#visual-showcase) &nbsp;&middot;&nbsp;
[Craft &amp; Features](#craft--features) &nbsp;&middot;&nbsp;
[Shortcuts](#shortcuts--gestures) &nbsp;&middot;&nbsp;
[Install](#installation) &nbsp;&middot;&nbsp;
[Build from Source](#build-from-source)

</div>

<br />

<p align="center">
  <img src="docs/demo/hero-music-pitch-black.svg" alt="GlassIsland Music — Obsidian Pitch-Black Hardware Notch" width="100%" />
</p>

<br />

## Visual Showcase

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <img src="docs/demo/hello-startup.svg" alt="Apple-Style hello Startup Greeting" width="100%" />
      <p><strong>Calligraphic Welcome</strong><br /><sub>Launches with a continuous SVG write-on greeting tuned to your active surface — replayable anytime from Settings.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/demo/porcelain-light-mode.svg" alt="Porcelain Light Mode &amp; Pastel Music Wash" width="100%" />
      <p><strong>Porcelain Daylight Parity</strong><br /><sub>A seamless <code>#F6F8FC</code> top bezel with color-matched concave fillets and airy watercolor album washes over bright windows.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/demo/compact-idle-widgets.svg" alt="Compact Notch, Countdown Timer &amp; Custom Idle Widgets" width="100%" />
      <p><strong>Adaptive Compact Rhythm</strong><br /><sub>Shows a live vinyl progress ring, pinned countdowns, or your chosen Time · Weather · Note · Battery strip — or rests as a <code>132×8px</code> bar.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/demo/capture-recorder-studio.svg" alt="Capture Studio — Region Snip, Offline OCR, Recorder &amp; Downloads" width="100%" />
      <p><strong>Zero-Friction Capture Studio</strong><br /><sub>Freeze-frame region snips, offline Windows WinRT OCR, disk-streamed screen &amp; voice recording, and live browser download tracking.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/demo/weather-control-center.svg" alt="Unified Weather &amp; Quick Control Center" width="100%" />
      <p><strong>Hardware Control &amp; Local Weather</strong><br /><sub>Precision-aligned volume and brightness sliders, unified bento weather cards, and instant Lock, Screen Off, Sleep, and surface switches.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/demo/hero-music-pitch-black.svg" alt="Obsidian Pitch-Black Music Player &amp; 5-Line Synced Lyrics" width="100%" />
      <p><strong>Universal System Audio Sync</strong><br /><sub>Mirrors Spotify, YouTube Music, SoundCloud, VLC, and browsers natively via Windows GSMTC with 5-line synced lyrics and zero embedded players.</sub></p>
    </td>
  </tr>
</table>

<div align="right"><sub>Want to swap in live Windows captures? See <a href="docs/demo/README.md"><code>docs/demo/README.md</code></a>.</sub></div>

---

## Craft & Features

### 1. System-Wide Media & Synced Lyrics
* **Pure Windows GSMTC Sync:** Automatically reflects whatever is playing across **Spotify, YouTube Music, YouTube, SoundCloud, Chrome, Edge, Apple Music, or VLC** — and clears instantly when the source tab or app closes.
* **Direct Remote Transport:** Full **Play/Pause, Next, Previous, ±10s Seek, Scrubbing, Shuffle, and Repeat** (with *Browser Repeat-One Assist* for web players), plus a stationary far-left **Lyrics Toggle** that never shifts when toggled.
* **Living Surface Palette:** Extracts dominant colors from live album art to wash the lower half of the **Obsidian Pitch-Black** or **Porcelain Light** shell, spin a concentric **Compact Vinyl Progress Ring**, and drive an optional **WASAPI FFT & Liquid Wave Edge**.

### 2. Hardware-Grade Docked Notch, Liquid Glass & Multi-Monitor
* **Zero-Seam Unified Silhouette & Pure Apple Liquid Glass:** Anchors flush to the top bezel (`y = 0`) with single-path concave fillets — or floats cleanly as a rounded pill — across **Obsidian Pitch-Black**, **Porcelain Light Mode**, and **Pure Apple Liquid Glass**.
* **Smart Auto-Tuck, Split-Screen Silent Bar & Top-Edge Drag:** Retracts automatically into a `132×10px` micro-bar over maximized or `50/50` snapped windows without blocking titlebar tabs; drag horizontally along the top bezel with `±12px` magnetic center-snap, or hold `Alt` / drag a window for **Ghost Click-Through** (`WS_EX_TRANSPARENT`).
* **Context-Aware Auto Rules & Smart Multi-Monitor:** Automatically hides during fullscreen games/videos, launches a 25-minute Focus Pomodoro when switching into configured IDEs, and supports **Fixed Display** or **Follow Cursor** (`350ms` anti-jitter dwell).

### 3. Plug-and-Play Live Activities Ecosystem (`127.0.0.1:17845`)
* **VS Code / Cursor / Antigravity Extension (`integrations/vscode-glassisland/`):** Zero-dependency CommonJS extension streaming active **Tasks & Builds**, long-running **Terminal & AI Agent commands** (`>= 2s`), debounced **Workspace Compiler Errors**, and **Debug Sessions** — with a 1-click PowerShell installer (`install.ps1`).
* **Chrome / Edge MV3 Extension (`integrations/browser-glassisland/`):** Streams **large download progress bars** (`MB / MB`), **live meeting timers** (Google Meet, Zoom Web, Microsoft Teams), and optional web tab audio with an Obsidian Glass popup.
* **Built-In Native Rust System & Container Probes:** Real-time **Network Throughput** (`GetIfTable2`), **Docker Desktop Containers** via Windows named pipe (`\\.\pipe\docker_engine`, zero CMD flash), and **Video Render & Encode Watcher** (`FFmpeg`, `HandBrake`, `Blender`, `Media Encoder`, `DaVinci Resolve`, `Topaz Video AI`).

### 4. Smart Drop Zone, Native OSD Replacement & Productivity Studio
* **Smart Drop Zone:** Drag images directly onto the notch (even in `thin_line` or `Silent Bar`) to **compress** (`55% / 75% / 88%`), **convert** to **PNG / WebP / JPEG**, or **merge multiple images into a single PDF 1.4** locally in Rust with zero cloud upload.
* **Circular OSD, Native Volume OSD Replacement & Live Windows Toasts:** Instant circular ring OSDs for **Volume & Brightness**, optional on-demand **`WH_KEYBOARD_LL` Volume OSD Replacement** + zero-OSD **`Ctrl + Alt + ↑ / ↓` Brightness Shortcuts**, real-time **Windows Notifications**, and micro-HUDs for **Airplane Mode, Battery Saver, Caps/Num Lock, Copy, Power, Network, and Audio Device switches**.
* **All-in-One Utility Belt:** **Quick App Launcher (`Alt + Space`)**, **Capture & Offline WinRT OCR**, **Screen & Voice Recorder (`● REC`)**, **Real-Time Downloads Monitor**, **PC Telemetry**, **File Shelf**, **Clipboard History**, **Notes**, **Todos**, **Calendar**, **Countdown Timer**, **Weather**, and **Text Tools**.

---

## Shortcuts & Gestures

| Gesture / Shortcut | Action |
| :--- | :--- |
| **Hover (`240ms`) or Click Notch** | Expand Music & Utility Shell |
| **Hover Bottom Handle Pill** | Glide open the **Bottom Icon Dock** |
| **`Alt + Space`** | Open **Quick App Launcher** from any app |
| **Touch `132×10px` Top Micro-Bar** | Reveal auto-tucked notch over maximized windows |
| **Hold `Alt` or Drag Window** | Activate **Ghost Click-Through** |
| **Drag & Drop Files onto Notch** | Open **Smart Drop Zone** (Compress, PNG/WebP/JPEG, Merge PDF) & **File Shelf** |
| **`Ctrl + Alt + ↑ / ↓`** | Optional Zero-OSD **Display Brightness** adjustment |
| **Bell (`🔔`) / Gear (`⚙️`)** | Open Windows Notification Drawer / Settings Studio |

---

## Installation

1. Download **`GlassIsland Music_4.0.0_x64-setup.exe`** from **[GitHub Releases](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)**.
2. Run the installer (upgrades cleanly over existing installations).
3. If **Windows Defender SmartScreen** prompts for an unsigned indie build, click **More info → Run anyway**.
4. *(Optional)* Open **Settings → Automation & Displays** to install the **VS Code / Cursor / Antigravity IDE** extension in 1 click or load the **Chrome / Edge MV3** extension folder.

> **Windows Notifications Permission:** To mirror notifications from Zalo, Discord, Mail, and browsers, open **Settings → Notch & HUD → Windows Notifications** and click **Grant Permission**.

---

## Architecture & Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Desktop Core & Native OS** | Tauri v2, Rust, Win32 API (`WS_POPUP`, `WS_EX_TRANSPARENT`, GDI), WASAPI, WinRT (`GSMTC`, `Media.Ocr`, `UserNotificationListener`) |
| **UI, Motion & Shaders** | React 19, TypeScript (strict), Tailwind CSS v4, Motion, Vite 6, WebGL2 GLSL ES 3.00 |
| **Local Persistence** | Embedded SQLite (WAL) & `localStorage` cross-window sync — **100% local, zero telemetry** |

---

## Build from Source

Requires **Windows 10/11 (64-bit)**, **Node.js 18+**, **Rust Toolchain**, and **Microsoft C++ Build Tools**.

```powershell
git clone https://github.com/tinhBa180906/GlassIslandMusic.git
cd GlassIslandMusic
npm install

# Run in development mode
npm run tauri dev

# Build production Windows installer (.exe / .msi)
npx tauri build
```

---

## License

Released under the **MIT License**.
