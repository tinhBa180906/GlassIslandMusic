# GlassIsland Music — System Architecture Contract

> **Status:** Authoritative Single Source of Truth (Milestone 0 — Locked)
> **Version:** 1.0
> **Target Platform:** Windows 10 (21H2+, Build >= 19041) & Windows 11 (x64)
> **Stack:** Tauri v2 (Rust) + React 19 + TypeScript (strict) + Vite + Tailwind CSS + Motion + Zustand + Native WebGL2 + Pure Rust Audio DSP + Win32/DXGI + SQLite WAL + Windows DPAPI

---

## 1. Architectural Overview

GlassIsland Music is a native Windows desktop overlay music player inspired by Apple Dynamic Island and Liquid Glass optics. It operates as a single Tauri v2 desktop process hosting two WebView2 windows backed by a multi-threaded Rust core:

1. **`island` Window (Always-On-Top Transparent Overlay):**
   - Fixed logical viewport: **`560x280` logical px** (NEVER dynamically resized per animation frame).
   - Houses all 4 Dynamic Island states (`Peek 80x4`, `Compact 220x36`, `Expanded 420x180`, `Extended 480x260`) plus the `Split Activity Pill (36x36)` with generous margin for shadows and Ambient Glow.
   - Styled with `decorations: false`, `transparent: true`, `alwaysOnTop: true`, `skipTaskbar: true`, `resizable: false`, `shadow: false`, `focus: false`.
   - Win32 extended styles (`WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST`) provide click-through outside the pill and non-focus-stealing clicks on playback controls.
2. **`settings` Window (On-Demand Standard Window):**
   - Standard decorated window (`760x520`, `minWidth: 680`, `minHeight: 460`, `visible: false` at startup).
   - Intercepts `WindowEvent::CloseRequested` to hide rather than exit (`FR-D03`); application termination occurs strictly via System Tray `"Quit"`.

---

## 2. 5-Thread Rust Runtime Model

All background workers subscribe to a shared `tokio_util::sync::CancellationToken` for deterministic graceful shutdown.

| Thread / Pool | Responsibility | Concurrency & Timing Rules |
| --- | --- | --- |
| **1. Main UI / Win32 Thread** | Tauri v2 event loop, WebView2 message pump, System Tray (`TrayIconBuilder`), Global Shortcuts, Window lifecycle, Windows SMTC (`ISystemMediaTransportControlsInterop`). | Must never perform blocking network/disk I/O. Dispatches async work to Tokio. |
| **2. Tokio Async Runtime** | Tauri command execution, HTTP/OAuth 2.0 PKCE loopback (`reqwest` with `rustls-tls`), `librespot` Spotify Connect session, SQLite repository calls (via `spawn_blocking`), `CrossMatcher`, TTL/LRU maintenance jobs. | Multi-threaded work-stealing runtime. Bounded channels for backpressure. |
| **3. Real-Time Audio Output Thread (`cpal` WASAPI)** | Pulls resampled stereo `f32` PCM frames from lock-free SPSC `ringbuf`, applies 10ms linear gain ramping for Play/Pause/Seek/Volume, writes to WASAPI hardware buffer. | **Hard Real-Time:** ZERO heap allocations, ZERO blocking `Mutex` locks, ZERO I/O. Reads only `AtomicU32`/`AtomicBool` and `ringbuf::Consumer<f32>`. |
| **4. Audio Decoder & FFT Worker Thread** | Demuxes and decodes network streams via `symphonia` (Opus/M4A/MP3/AAC) or ingests raw PCM from `librespot`, resamples to active WASAPI sample rate via `rubato`, feeds `ringbuf` (~200ms) and a 1024-sample Hann-windowed `rustfft` analyzer emitting 16 log-spaced bands (`64 bytes` @ 30–60Hz) over a Tauri Binary Channel. | Dedicated OS thread. Auto-rebuilds `cpal` stream on default WASAPI device change without losing playback position. |
| **5. Win32 Sensor & DXGI ROI Capture Workers** | **(a) Hit-Test Sensor (16ms):** Polls `GetCursorPos` against lock-free `Arc<AtomicBounds>` (DPI-scaled) to toggle `WS_EX_TRANSPARENT`.<br>**(b) Fullscreen & Power Watcher (250ms):** Polls `SHQueryUserNotificationState`, foreground rect, `GetSystemPowerStatus`, and `WM_WTSSESSION_CHANGE`.<br>**(c) DXGI Desktop Duplication Worker (10–30fps):** Copies `560x280` ROI (`WDA_EXCLUDEFROMCAPTURE` enforced, OS Build >= 19041 gated) to reusable staging texture, downsamples 2x2 to `280x140` RGBA + 8-byte header (`avg_luminance`), streams via Tauri Binary Channel. | Dedicated OS threads. All `unsafe` Win32/DXGI code is strictly isolated in `platform/windows/` and `graphics/` with `// SAFETY:` comments. |

---

## 3. Module Architecture & Dependency Matrix

### 3.1 Rust Backend (`src-tauri/src/`)
- `core/`: `AppState`, `AppError`, configuration structs, shutdown token. (Depends on: `serde`, `thiserror`, `tokio`.)
- `commands/`: Thin Tauri `#[tauri::command]` handlers. Input validation + delegation only; zero business logic. (Depends on: `core`, `playback`, `providers`, `storage`, `platform`, `graphics`.)
- `platform/windows/`: Win32 click-through hit-tester, non-focus controller, fullscreen/power/session watcher, multi-monitor Per-Monitor DPI v2 positioning, Windows SMTC bridge. (Depends on: `core`, `windows` crate.)
- `graphics/`: DXGI Desktop Duplication ROI capture, static-frame 10fps throttling, perceptual luminance calculator. (Depends on: `core`, `platform/windows`, `windows` crate.)
- `audio/`: `symphonia` decoder, `rubato` resampler, `ringbuf` SPSC bridge, `cpal` WASAPI output, `rustfft` 16-band analyzer. (Depends on: `core`.)
- `playback/`: `PlaybackOrchestrator` (state machine, queue cursor, shuffle/repeat, position persistence throttling, retry/backoff). (Depends on: `core`, `audio`, `providers`, `storage`.)
- `providers/`: `MusicProvider` trait (`YtmProvider`, `SoundCloudProvider`, `SpotifyHybridProvider`), `CrossMatcher`, lyrics fetcher. (Depends on: `core`, `storage`.)
- `storage/`: SQLite WAL connection manager, `refinery` migrations, repositories, TTL/LRU maintenance, `dpapi_vault.rs` (`keyring` Windows Credential Manager). (Depends on: `core`.)

**Forbidden Reverse Dependencies:**
- `audio/` MUST NOT depend on `providers/`, `storage/`, or `commands/`.
- `storage/` MUST NOT depend on `audio/`, `graphics/`, or `platform/`.
- `commands/` MUST NOT contain SQL queries, Win32 FFI calls, or DSP logic directly.

### 3.2 Frontend (`src/`)
- `app/`: Window entry points (`IslandApp.tsx`, `SettingsApp.tsx`).
- `components/island/`: Dynamic Island state container, morphing spring shell (`ISLAND_SPRING = { type: "spring", stiffness: 380, damping: 28, mass: 0.9 }`), Split Activity Pill.
- `components/glass/`: `LiquidGlassCanvas.tsx` (raw WebGL2 Dual Kawase Blur + SDF pill refraction + chromatic aberration + specular rim + Ambient Glow) and `EcoGlassLayer.tsx` (CSS fallback).
- `components/player/`: Playback controls, 5-bar/16-bar canvas visualizer, progress scrub bar, volume.
- `components/panels/`: Quick Search, Queue, Synced Lyrics, Library/Playlists panels.
- `components/settings/`: Settings tabs (Accounts, Appearance, Audio, Hotkeys, Storage/About).
- `ipc/`: Strongly typed Tauri v2 `invoke` / `Channel` / `listen` wrappers. Presentational components MUST NOT call `invoke()` directly.
- `store/`: Zustand stores for low-frequency UI & playback state. NEVER store 60Hz FFT arrays or cursor coordinates in React state/Zustand.
- `hooks/` & `types/`: Custom hooks and strict TypeScript domain types (`strict: true`, `noUncheckedIndexedAccess: true`, zero `any`).

---

## 4. Performance, Memory & Latency Budgets (`NFR-01`..`NFR-03`)

| Metric | Target Budget | Enforcement Mechanism |
| --- | --- | --- |
| **RAM (Eco / Compact)** | `<= 80 MB` total | No Three.js/Electron; pre-allocated WebGL textures & staging buffers. |
| **RAM (Expanded + Liquid Glass + Playing)** | `<= 150 MB` total | Downsampled `280x140` ROI frames (`156.8 KB`), bounded ring buffers. |
| **CPU (Compact Playback)** | `< 2%` | Lock-free `ringbuf`, native Rust DSP, 16ms lightweight cursor poll. |
| **GPU (Liquid Glass)** | `< 5%` | 3-pass Dual Kawase + SDF shader; drop DXGI capture to 10fps on static background; pause on hidden/locked/fullscreen. |
| **GPU (Eco Mode)** | `< 1%` | WebGL2 loop stopped; pure CSS surface in `EcoGlassLayer.tsx`. |
| **Control Latency (`NFR-03`)** | `<= 300 ms` | Direct Rust command dispatch + 10ms audio gain ramp. |
| **Fullscreen Auto-Hide (`FR-A04`)** | `<= 500 ms` | 250ms `SHQueryUserNotificationState` + foreground rect polling. |
| **Contrast (`NFR-06`, `FR-B03`)** | `>= 4.5:1` (WCAG 2.1 AA) | Adaptive luminance hysteresis (`0.52` / `0.45`) with 300ms lerp. |

---

## 5. Security & Privacy Invariants (`NFR-04`, `RSK-03`, `RSK-04`)

1. **Zero Plain-Text Secrets:** OAuth tokens and session cookies are stored exclusively in Windows Credential Manager (DPAPI) via `storage/dpapi_vault.rs`. SQLite `provider_accounts` stores only `credential_ref`. All secret structs redact `Debug` output.
2. **Zero-Disk DXGI:** Desktop ROI captures stay strictly in volatile RAM/VRAM ring buffers; never written to disk or transmitted over the network.
3. **OS Build Gate (`RSK-04`):** If Windows Build `< 19041`, Liquid Glass is permanently disabled and locked to Eco Mode to avoid `WDA_EXCLUDEFROMCAPTURE` hall-of-mirrors artifacts.
4. **Anti-Cheat Safety (`RSK-03`):** Strictly forbidden to use DLL injection, DirectX/OpenGL hooking, or `SetWindowsHookEx` global keyboard/mouse hooks.
5. **Tauri v2 Least Privilege:** Strict CSP without `unsafe-eval`; separate capability files `capabilities/island.json` and `capabilities/settings.json` with no wildcard FS or shell permissions.

---

## 6. Approved Working Assumptions (`ASM-01`..`ASM-06`)

- **ASM-01 (DB Single Source of Truth):** `playback_state` is a singleton (`state_id = 1`) referencing `current_queue_item_id` (FK -> `playback_queue_items.queue_item_id ON DELETE SET NULL`). No `current_track_id` or `is_current` dual state. Disconnecting an account cascades deletion of its `SYNC` playlists while preserving `LOCAL` playlists (`account_id IS NULL`).
- **ASM-02 (Default Global Hotkey):** Quick Search defaults to `Ctrl+Shift+Space` (avoiding `Alt+Space` collision with Windows System Menu / PowerToys).
- **ASM-03 (Guest Mode & End-of-Queue):** Guest Mode is supported for YouTube Music and SoundCloud without sign-in; playback stops cleanly at the end of the queue when `repeat_mode = 'OFF'`.
- **ASM-04 (Extractor Strategy):** Modular `MusicProvider` trait (Native InnerTube & SoundCloud API v2) with optional `yt-dlp` sidecar fallback if signature/cipher extraction breaks.
- **ASM-05 (Spotify BYOK):** Settings allows an optional user-supplied Spotify Client ID (`custom_client_id`) stored in `app_settings`.
- **ASM-06 (SoundCloud Go+ Preview Tracks):** 30-second preview tracks are flagged with a warning badge and offer one-click Cross-Match playback via YouTube Music.
