# GlassIsland Music

**GlassIsland Music** is a native Windows desktop music overlay built with **Tauri v2**, **Rust**, **WebGL2**, and **React 19**. It brings a 4-state Apple Dynamic Island with real-time **Liquid Glass** desktop refraction and unified multi-platform music playback to Windows 10 and Windows 11.

---

## Key Features

- **4-State Dynamic Island (`COMPACT`, `EXPANDED`, `EXTENDED`, `PEEK`):** Always-on-top, non-activating (`WS_EX_NOACTIVATE`), click-through overlay with spring morphing and a `36×36` **Split Activity Pill** for transient status toasts (`FR-A01..FR-A05`).
- **Real-Time WebGL2 Liquid Glass + Eco Glass:** Zero-dependency raw WebGL2 + GLSL ES 3.00 pipeline (Dual Kawase Blur, analytical SDF pill lens refraction, RGB chromatic dispersion, specular rim light, and `smin` split-pill union) fed by zero-disk **DXGI Desktop Duplication** (`WDA_EXCLUDEFROMCAPTURE`), with WCAG 2.1 AA adaptive luminance contrast (`≥ 4.5:1`) and automatic Battery Saver **Eco Glass** fallback (`FR-B01..FR-B04`).
- **Native Rust Audio Engine & 16-Band FFT Visualizer:** Single-process decoding (`symphonia`), resampling (`rubato`), lock-free ring buffer (`ringbuf`), `cpal` output, and a 60 FPS `64B` binary-channel FFT spectrum visualizer (`FR-B05`, `FR-C01`).
- **Unified Multi-Provider Streaming & Queue:** Play seamlessly across **YouTube Music**, **SoundCloud**, and **Spotify Hybrid** (`librespot` Premium PCM + 3-tier Cross-Matching Free engine via SQLite cache → ISRC → fuzzy matching), with a unified cross-platform queue and local **Liked Across Platforms** playlist (`FR-C02..FR-C06`).
- **Unified Quick Search:** Instant `Ctrl+Shift+Space` overlay search with inline provider prefixes (`yt:`, `sc:`, `sp:`) and fault-isolated parallel fan-out (`FR-C04`).
- **Windows-Native Integration:** Windows **SMTC** (hardware media keys, Bluetooth AVRCP, Lock Screen artwork), customizable **Global Hotkeys**, **Smart Fullscreen Auto-Hide** (monitor-scoped), **Multi-Monitor & Per-Monitor DPI v2** with `WM_DISPLAYCHANGE` hot-plug fallback, and **System Tray** controls (`FR-A04`, `FR-A06`, `FR-D01..FR-D03`).
- **Synced Lyrics & Automatic Maintenance:** Free **LRCLIB** synced lyrics with SQLite 2,000-entry LRU cache (`FR-D04`), periodic 7-day background cache TTL cleanup with conditional `VACUUM` (`FR-E03`), and Ed25519-verified Tauri v2 Auto-Updater (`FR-D03`).

---

## System Requirements

- **OS:** Windows 10 (Build 19041 / 2004 or later) or Windows 11 (x64). Windows 10 builds older than 19041 automatically lock to **Eco Glass Mode**.
- **Runtime:** Microsoft Edge WebView2 Runtime (pre-installed on Windows 11 and modern Windows 10).
- **Optional:** `yt-dlp.exe` placed in `src-tauri/binaries/` or `PATH` as an automatic fallback for YouTube Music / SoundCloud stream resolution.

---

## Developer Quick Start

### Prerequisites
- [Node.js 24+](https://nodejs.org/)
- [Rust stable](https://rustup.rs/) with MSVC Build Tools (`x86_64-pc-windows-msvc`)

### Commands
```powershell
# Install frontend dependencies
npm install

# Run in development mode (hot-reloading React + Rust backend)
npm run tauri dev

# Build local Windows installers (MSI + NSIS)
npm run tauri build
```

### Testing & Quality Gates
```powershell
# Frontend unit tests & TypeScript strict check
node --test src/components/glass/adaptiveContrast.test.ts src/components/island/splitPillLogic.test.ts src/components/panels/lyricsSync.test.ts
npx tsc --noEmit
npm run build

# Rust formatting, lints, and 100 unit/integration tests
cd src-tauri
cargo fmt --check
cargo clippy -- -D warnings
cargo test
```

---

## Connecting Music Accounts

Open **Settings → Accounts & Library** (left-click the System Tray icon):

- **Spotify:** Uses OAuth 2.0 PKCE (`S256`) over an ephemeral loopback listener (`http://127.0.0.1:43821/callback`). Supports optional BYOK **Spotify Client ID** in Settings. Spotify Premium streams natively; Spotify Free automatically cross-matches via ISRC/fuzzy matching.
- **YouTube Music:** Stores only the trimmed authentication cookies in Windows Credential Manager (DPAPI) to access personal playlists and playback.
- **SoundCloud:** Supports OAuth/session connection and optional automatic cross-matching of 30-second SoundCloud Go+ previews (`ASM-06`) in **Settings → Appearance**.

---

## Security & Privacy Architecture (`NFR-04`)

- **Windows DPAPI Vault:** All OAuth tokens and session cookies are encrypted via Windows Credential Manager (`keyring` + `RedactedSecret`) — never written to plaintext files or logged.
- **Zero-Disk DXGI Capture:** Desktop ROI frames stay strictly in volatile RAM/VRAM and are never persisted to disk or transmitted over the network.
- **Local-First SQLite WAL:** Playlists, queue state, lyrics cache, and settings live locally under `%LOCALAPPDATA%` with automatic pre-migration `.bak` backups.
- **Pure-Rust TLS & Least-Privilege Capabilities:** Zero `openssl-sys` dependencies (`rustls-tls` throughout), zero `SetWindowsHookEx` / DLL injection (anti-cheat safe), and minimal Tauri v2 window capabilities (`src-tauri/capabilities/`).

---

## Documentation

- [Architecture & Contracts](docs/contracts/ARCHITECTURE.md) (`IPC_CONTRACTS.md`, `DB_SCHEMA.md`)
- [Phase 6 QA, Security Audit & RTM Report](docs/QA_REPORT_V1.md)
- [Release Signing & Auto-Updater Guide](docs/RELEASE_SIGNING.md)
- [Changelog](CHANGELOG.md)
