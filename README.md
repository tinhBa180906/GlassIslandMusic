<div align="center">

<img src="src-tauri/icons/128x128.png" alt="GlassIsland Music" width="82" height="82" />

# GlassIsland Music

*An obsidian & porcelain Dynamic Island crafted for Windows — where music, light, and utility meet at the edge of your screen.*

[![Version](https://img.shields.io/badge/v3.7.0-0F172A?style=flat-square&labelColor=050507)](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)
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

### 2. Hardware-Grade Docked Notch & Ergonomics
* **Zero-Seam Unified Silhouette:** Anchors flush to the top bezel (`y = 0`) with single-path concave fillets — or floats cleanly as a rounded pill.
* **Smart Auto-Tuck & Ghost Click-Through:** Retracts automatically into a `132×10px` micro-bar over maximized windows without blocking titlebar tabs; holding `Alt` or dragging a window turns the notch transparent to clicks (`WS_EX_TRANSPARENT`).
* **Auto-Hide Bottom Dock & Notch Pet:** A non-overlapping footer drawer glides out smoothly on bottom hover, while the minimalist cursor-tracking **Notch Pet** (or custom idle widgets) keeps quiet moments expressive.

### 3. Native Windows HUDs & Productivity Studio
* **Circular OSD & Live Windows Toasts:** Instant circular ring OSDs for **Volume & Brightness**, real-time **Windows Notifications** (Zalo, Messenger, Discord, Mail, System) with unread bell drawer, and dedicated micro-HUDs for **Airplane Mode, Battery Saver, Caps/Num Lock, Copy, Power, Network, and Audio Device switches**.
* **All-in-One Utility Belt:** **Quick App Launcher (`Alt + Space`)**, **Capture & Offline WinRT OCR**, **Screen & Voice Recorder (`● REC`)**, **Real-Time Downloads Monitor**, **PC Telemetry (CPU, RAM, Disk, Battery, Network Sparkline)**, **File Shelf**, **Clipboard History**, **Notes**, **Todos**, **Calendar**, **Countdown Timer**, **Weather**, and **Text Tools**.

---

## Shortcuts & Gestures

| Gesture / Shortcut | Action |
| :--- | :--- |
| **Hover (`240ms`) or Click Notch** | Expand Music & Utility Shell |
| **Hover Bottom Handle Pill** | Glide open the **Bottom Icon Dock** |
| **`Alt + Space`** | Open **Quick App Launcher** from any app |
| **Touch `132×10px` Top Micro-Bar** | Reveal auto-tucked notch over maximized windows |
| **Hold `Alt` or Drag Window** | Activate **Ghost Click-Through** |
| **Drag & Drop Files onto Notch** | Pin files into **File Shelf** for instant `Ctrl + V` |
| **Bell (`🔔`) / Gear (`⚙️`)** | Open Windows Notification Drawer / Settings Studio |

---

## Installation

1. Download the latest **`GlassIsland Music_x.x.x_x64-setup.exe`** from **[GitHub Releases](https://github.com/tinhBa180906/GlassIslandMusic/releases/latest)**.
2. Run the installer (upgrades cleanly over existing installations).
3. If **Windows Defender SmartScreen** prompts for an unsigned indie build, click **More info → Run anyway**.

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
