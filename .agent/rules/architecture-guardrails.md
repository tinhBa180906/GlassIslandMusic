# GlassIsland Music — Architecture Guardrails & Non-Negotiable Rules

> **Authority:** Project Manager & Lead System Architect (Single Source of Truth)
> **Scope:** Applies to ALL Google Antigravity AI Agents executing tasks in this repository.
> **Enforcement:** Violations of any rule in this file result in immediate task rejection during Phase 5 Supervision.

---

## 1. Mandatory Pre-Execution Protocol
Before writing or modifying ANY code:
1. Inspect `docs/contracts/ARCHITECTURE.md`, `docs/contracts/IPC_CONTRACTS.md`, and `docs/contracts/DB_SCHEMA.md` (once generated in Milestone 0).
2. Inspect all existing files in the target module before editing. Never blindly overwrite working code.
3. Verify which SRS requirements (`FR-*`, `NFR-*`) and WBS task ID your current prompt maps to.
4. Never silently alter business requirements, database schemas, or IPC payload shapes. If a blocker requires a contract change, STOP and report it in your final report.

---

## 2. Locked Technology Stack (Do Not Substitute)
- **Desktop Framework:** Tauri v2 (Rust backend + WebView2 frontend on Windows 10 21H2+ Build >= 19041 & Windows 11 x64).
- **Frontend:** React 19 + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`) + Vite + Tailwind CSS + `motion` (Framer Motion) + `zustand`.
- **Graphics:** Native **WebGL2** + GLSL ES 3.00 for Liquid Glass shaders.
- **Audio Engine:** Pure Rust pipeline (`symphonia` + `rubato` + `ringbuf` + `cpal` WASAPI + `rustfft`).
- **OS Native:** `windows` crate (Win32, DXGI Desktop Duplication, Windows SMTC).
- **Storage & Security:** `rusqlite` (bundled SQLite3, WAL mode) + `refinery` migrations + `keyring` (Windows Credential Manager / DPAPI).
- **HTTP & Spotify:** `reqwest` (`rustls-tls`), `librespot` (Premium), `tokio`.

### Strictly Forbidden Dependencies & Patterns
- **NO** Electron, Node.js runtime sidecars, or Tauri v1 APIs (`@tauri-apps/api/tauri`, `tauri.allowlist`).
- **NO** Three.js, PixiJS, Babylon.js, or heavy 3D frameworks (violates `NFR-01` RAM <= 150MB).
- **NO** heavy ORMs (Diesel/SeaORM) or external database servers (PostgreSQL/MySQL).
- **NO** `any` types in TypeScript, and **NO** `.unwrap()` / `.expect()` in production Rust code.
- **NO** DLL Injection, DirectX hooking into external game processes, or global keyboard hooks (`SetWindowsHookEx` keylogger-style) — Anti-Cheat safety (`RSK-03`).

---

## 3. UI/UX Skill Override Rule (Overrides `ui-ux-pro-max` & Generic Web UI Skills)
When using `ui-ux-pro-max` or any general web UI skill, **the following GlassIsland desktop invariants ALWAYS take precedence**:
1. **No Fake CSS Blur Assumption for Windows Desktop:** CSS `backdrop-filter: blur()` CANNOT blur underlying Windows desktop applications behind a transparent WebView2 window. Liquid Glass mode MUST use the **DXGI ROI + WebGL2 Shader** canvas (`src/components/glass/LiquidGlassCanvas.tsx`). CSS glass styling is permitted ONLY inside `EcoGlassLayer.tsx` (Eco Mode fallback).
2. **Fixed Transparent Window Envelope (`560x280` logical px):** NEVER resize the Win32 window per animation frame. All 4 Dynamic Island states (`Peek 80x4`, `Compact 220x36`, `Expanded 420x180`, `Extended 480x260`) and the `Split Activity Pill (36x36)` MUST fit safely inside the `560x280` transparent viewport with margin for shadows/glow so NOTHING clips against window edges.
3. **Spring Physics Consistency:** Use the shared spring constant: `ISLAND_SPRING = { type: "spring", stiffness: 380, damping: 28, mass: 0.9 }`.
4. **Zero-Jank 60Hz Rule:** NEVER store 60Hz FFT arrays or mouse-tracking Specular Rim coordinates in React `useState` / Zustand state. Push them via `useRef`, CSS custom properties, or WebGL2 uniforms directly.
5. **Adaptive Contrast (WCAG 2.1 AA):** All text and interactive icons on the Island MUST maintain >= 4.5:1 contrast against both pure white (`#FFFFFF`) and pure black (`#000000`) desktop backgrounds (`FR-B03`, `NFR-06`).
6. **Non-Stealing Focus:** Standard Island clicks (Play/Pause/Next/Prev/Seek/Volume/Like) MUST NOT steal keyboard focus from the user's active application (`WS_EX_NOACTIVATE`). Focus is acquired ONLY when explicitly entering Quick Search (`FR-A03`).

---

## 4. Concurrency, Performance & Memory Budgets
- **RAM Budget (`NFR-01`):** Eco/Compact <= 80 MB total; Expanded + Liquid Glass + Playing <= 150 MB total.
- **CPU/GPU Budget (`NFR-02`):** Compact playback CPU < 2%; Liquid Glass GPU < 5% (drop capture to 10fps on static background); Eco Mode GPU < 1%.
- **Audio Real-Time Rule:** Zero heap allocations and zero blocking `Mutex` locks inside the `cpal` audio output callback. Communicate via lock-free `ringbuf`.
- **IPC High-Frequency Rule:** FFT data (`64 bytes @ 30-60Hz`) and DXGI ROI frames (`280x140 RGBA @ 10-30Hz`) MUST travel over **Tauri v2 Binary Channels**, NEVER JSON events.
- **Resampling Rule:** Always resample decoded PCM streams to the active WASAPI output sample rate via `rubato` (prevents pitch/speed glitches when switching between 48kHz YTM Opus and 44.1kHz SoundCloud/Spotify).

---

## 5. Database & Security Invariants
- **Single Source of Truth for Current Track (`ASM-01`):** `playback_state.current_queue_item_id` (FK -> `playback_queue_items.queue_item_id ON DELETE SET NULL`) is the sole pointer to the active queue entry. Do NOT re-introduce `current_track_id` or `is_current` dual state.
- **Zero Plain-Text Secrets (`NFR-04`):** OAuth Refresh Tokens, Access Tokens, and Cookies MUST NEVER be stored in SQLite, `.json` files, `localStorage`, or written to logs. Store ONLY in Windows Credential Manager (DPAPI) via `storage/dpapi_vault.rs`; store only `credential_ref` in `provider_accounts`.
- **Zero-Disk DXGI (`NFR-04`):** Captured desktop frames MUST remain strictly in volatile RAM/VRAM ring buffers. Never write captures to disk or transmit over network.
- **Tauri v2 Least Privilege:** Keep `capabilities/island.json` and `capabilities/settings.json` strictly separated. Never enable wildcard filesystem or shell permissions.

---

## 6. Module Boundary & Quality Gate Checklist
Before reporting any task complete, the agent MUST verify:
- [ ] Rust: `cargo fmt --check`, `cargo clippy -- -D warnings`, and `cargo test` pass with 0 errors and 0 warnings.
- [ ] Frontend: `tsc --noEmit` and `npm run build` pass cleanly.
- [ ] Every `unsafe` block in Rust is isolated inside `src-tauri/src/platform/windows/` or `src-tauri/src/graphics/` and includes a `// SAFETY:` justification comment.
- [ ] Error handling maps internal `thiserror` variants to serializable `AppError { code, message, retryable }`.
- [ ] All created/modified files, executed test outputs, known issues, and remaining risks are reported transparently.
