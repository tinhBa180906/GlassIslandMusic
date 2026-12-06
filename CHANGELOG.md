# Changelog

All notable changes to **GlassIsland Music** are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-06

### Added
- **Dynamic Island Overlay (`FR-A01..FR-A06`):** Frameless, transparent, always-on-top, non-activating (`WS_EX_NOACTIVATE`) 4-state Dynamic Island (`COMPACT`, `EXPANDED`, `EXTENDED`, `PEEK`) with click-through hit-testing, `36×36` Split Activity Pill toasts, monitor-scoped Smart Fullscreen Auto-Hide, Multi-Monitor target selector, Per-Monitor DPI v2 positioning, and `WM_DISPLAYCHANGE` hot-plug resilience.
- **Liquid Glass & Eco Glass Rendering (`FR-B01..FR-B04`):** Raw WebGL2 + GLSL ES 3.00 optical pipeline (Dual Kawase Blur, analytical SDF lens refraction, RGB chromatic dispersion, cursor-tracking specular rim light, `smin` split-pill union) powered by hybrid-GPU multi-adapter DXGI Desktop Duplication (`WDA_EXCLUDEFROMCAPTURE`), WCAG 2.1 AA adaptive luminance contrast (`≥ 4.5:1`), and automatic Battery Saver Eco Mode fallback.
- **Native Rust Audio & 16-Band FFT Visualizer (`FR-B05`, `FR-C01`):** Embedded `symphonia` + `rubato` + `ringbuf` + `cpal` audio pipeline with real-time 60 FPS `64B` binary-channel FFT visualization.
- **Multi-Provider Streaming & Unified Queue (`FR-C02..FR-C06`):** YouTube Music, SoundCloud (with optional Go+ 30s preview cross-matching), and Spotify Hybrid (`librespot` Premium PCM + 3-tier ISRC/fuzzy Free cross-matching), unified cross-platform queue, OAuth 2.0 PKCE loopback account management, unified Quick Search (`yt:`, `sc:`, `sp:`), and local **Liked Across Platforms** playlist.
- **Windows Integration & Utilities (`FR-D01..FR-D04`, `FR-E01..FR-E03`):** Windows SMTC hardware media key & Lock Screen bridge, customizable Global Hotkeys (`Ctrl+Shift+Space` default), System Tray menu, LRCLIB synced lyrics with 2,000-entry SQLite LRU cache, periodic 7-day background cache TTL maintenance with conditional `VACUUM`, 4-tab Settings window, and Ed25519-verified Tauri v2 Auto-Updater.
- **Release Infrastructure:** Dual-mode Tauri v2 Windows packaging (`msi` + `nsis`), `src-tauri/tauri.release.conf.json`, `.github/workflows/release.yml`, `docs/QA_REPORT_V1.md`, and `docs/RELEASE_SIGNING.md`.

### Security
- Encrypted all OAuth tokens and trimmed session cookies in Windows Credential Manager (DPAPI) with `RedactedSecret` zero-leak formatting.
- Enforced least-privilege Tauri v2 capabilities (`island.json`, `settings.json`), zero-disk DXGI capture, pure-Rust `rustls-tls` (`0` `openssl-sys`), zero `SetWindowsHookEx` hooks, and zero production Rust `.unwrap()`/`.expect()`.

### Fixed
- **Playback Queue Concurrency (`src-tauri/src/playback/orchestrator.rs`):** Guarded `PlaybackOrchestrator::handle_track_ended` so a stale `AudioEvent::TrackEnded` from an outgoing track can no longer interrupt or skip a newly requested track while it is still `Buffering`.
