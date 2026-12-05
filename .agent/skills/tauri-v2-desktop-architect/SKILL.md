---
name: tauri-v2-desktop-architect
description: Architectural patterns, IPC contracts, Binary Channels, multi-window setup, and security capabilities for Tauri v2 desktop apps on Windows. Use when scaffolding, modifying tauri.conf.json, capabilities, Rust commands, system tray, global shortcuts, or updater in GlassIsland Music.
---

# Tauri v2 Desktop Architect — GlassIsland Music

## Core Mission
Ensure 100% idiomatic **Tauri v2** implementation and eliminate all deprecated Tauri v1 patterns.

## 1. Tauri v2 vs v1 Anti-Regression Checklist
- **Frontend Imports:**
  - Use `@tauri-apps/api/core` (`invoke`, `Channel`), `@tauri-apps/api/event` (`listen`, `emit`), `@tauri-apps/api/window` (`getCurrentWindow`).
  - NEVER use `@tauri-apps/api/tauri` (v1 removed).
- **Plugins:**
  - Global shortcuts -> `tauri-plugin-global-shortcut`
  - Auto-start -> `tauri-plugin-autostart`
  - External OAuth browser launch -> `tauri-plugin-opener`
  - Auto-updates -> `tauri-plugin-updater`
  - System tray -> built-in `tauri::tray::TrayIconBuilder` (feature `tray-icon` in `Cargo.toml`).
- **Security Capabilities:**
  - Configure fine-grained ACL files under `src-tauri/capabilities/` instead of v1 `allowlist`.
  - `capabilities/island.json`: scoped ONLY to window label `"island"`. Allows playback, search, queue, lyrics, bounds, and channel subscriptions.
  - `capabilities/settings.json`: scoped ONLY to window label `"settings"`. Allows auth OAuth connect/disconnect, settings mutations, hotkey registration, and cache/reset commands.

## 2. Multi-Window Topology
GlassIsland Music maintains exactly TWO windows defined in `src-tauri/tauri.conf.json`:
1. **`island` (Primary Overlay Window):**
   - `width: 560`, `height: 280` (fixed logical size — NEVER dynamically resized per animation frame).
   - `decorations: false`, `transparent: true`, `alwaysOnTop: true`, `skipTaskbar: true`, `resizable: false`, `shadow: false`, `focus: false`.
   - Entry URL: `index.html?window=island` (or separate Vite MPA entry `island.html`).
2. **`settings` (On-Demand Standard Window):**
   - `width: 760`, `height: 520`, `visible: false` at startup, `decorations: true`, `resizable: true`.
   - Intercept `WindowEvent::CloseRequested`: call `api.prevent_close()` and `window.hide()` so closing Settings NEVER stops audio or quits the app (`FR-D03`).
   - Only the System Tray `"Quit"` action triggers graceful shutdown (flush `playback_state` to SQLite, stop audio/DXGI workers, call `app.exit(0)`).

## 3. High-Performance IPC Patterns
- **Thin Command Handlers (`src-tauri/src/commands/`):**
  - Commands only validate inputs, extract `tauri::State<'_, AppState>`, delegate to domain services, and map errors to `AppError`.
  - Keep business logic OUT of `commands/`.
- **Binary Channels (`tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>`):**
  - Use `InvokeResponseBody::Raw(Vec<u8>)` for `fft_channel` (64 bytes of 16x `f32` LE @ 30–60Hz) and `dxgi_frame_channel` (8-byte header + downsampled `280x140` RGBA pixels @ 10–30Hz).
  - On TypeScript side, parse directly via `new DataView(rawBytes.buffer)` / `new Float32Array(...)` — zero JSON parsing overhead.
- **Typed Frontend Wrapper (`src/ipc/`):**
  - Presentational React components MUST NOT call `invoke()` directly. Wrap all commands in strongly typed modules (`src/ipc/playback.ts`, `src/ipc/window.ts`, etc.) matching `docs/contracts/IPC_CONTRACTS.md`.

## 4. App State & Graceful Shutdown Pattern
- Wrap shared state in `Arc<...>` managed via `app.manage(AppState::new(...))`.
- Use `tokio_util::sync::CancellationToken` as the master shutdown signal for all background workers (HitTest, FullscreenWatcher, DXGI Capture, Audio Pipeline, Maintenance Job).

## 5. Verification Commands
Always run after modifying Tauri config or Rust IPC:
```powershell
cd src-tauri
cargo fmt --check
cargo clippy -- -D warnings
cargo test
```
And on the frontend:
```powershell
npx tsc --noEmit
npm run build
```
