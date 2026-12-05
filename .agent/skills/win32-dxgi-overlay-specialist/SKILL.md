---
name: win32-dxgi-overlay-specialist
description: Windows Win32 API, click-through hit-testing, non-stealing focus, fullscreen detection, Per-Monitor DPI v2, Windows SMTC, Battery Saver detection, and DXGI Desktop Duplication ROI capture in Rust (windows crate). Use when implementing platform/windows/* or graphics/dxgi_capture.rs.
---

# Win32 & DXGI Overlay Specialist — GlassIsland Music

## Core Mission
Deliver a rock-solid, zero-flicker, Anti-Cheat-safe Dynamic Island overlay and real-time background ROI capture on Windows 10 (Build >= 19041) and Windows 11.

## 1. Strict Safety & Anti-Cheat Boundaries (`RSK-03`)
- **FORBIDDEN:** DLL Injection, `SetWindowsHookEx` global keyboard/mouse hooks, DirectX/OpenGL hooking into external processes.
- **PERMITTED:** Standard Win32 extended window styles, polling cursor coordinates (`GetCursorPos`), passive `SHQueryUserNotificationState`, and read-only DXGI `IDXGIOutputDuplication`.
- Every `unsafe` block MUST reside in `src-tauri/src/platform/windows/` or `src-tauri/src/graphics/` and MUST have a `// SAFETY:` comment explaining pointer validity, thread affinity, and cleanup guarantees.

## 2. Dynamic Click-Through & Non-Focus Mechanics (`FR-A02`, `FR-A03`)
- **Window Extended Styles on Startup:**
  - Apply `WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST`.
  - Keep `WS_EX_TOOLWINDOW` to reinforce `skipTaskbar` and hide from `Alt + Tab` switcher.
- **Atomic Bounding Box Hit-Testing (16ms Sensor Loop):**
  - React reports the active interactive pill rectangle `{ x, y, width, height, needs_focus }` in logical pixels via `update_island_bounds`.
  - Rust converts logical bounds to physical screen coordinates using the window's current DPI scale factor (`GetDpiForWindow(hwnd) / 96.0`) and stores them in a lock-free atomic struct (`Arc<AtomicBounds>`).
  - Every `16ms`, the Sensor Worker reads `GetCursorPos` and checks point-in-rect (with a `2px` tolerance margin):
    - Cursor **outside** pill (and `!needs_focus`): ensure `WS_EX_TRANSPARENT` is **SET** -> clicks pass through cleanly to Chrome/VS Code underneath.
    - Cursor **inside** pill: **CLEAR** `WS_EX_TRANSPARENT` while KEEPING `WS_EX_NOACTIVATE` -> Island receives hover/click events without stealing keyboard focus.
    - Entering Quick Search (`needs_focus == true`): temporarily **CLEAR** `WS_EX_NOACTIVATE` and call `SetForegroundWindow(hwnd)` so user can type immediately; restore `WS_EX_NOACTIVATE` immediately when Search closes or Esc is pressed.

## 3. Fullscreen Auto-Hide & Power/Session Awareness (`FR-A04`, `FR-B05`, `NFR-05`)
- **Fullscreen Detection (poll every 250ms):**
  - Primary check: `SHQueryUserNotificationState` -> hide if `QUNS_BUSY`, `QUNS_RUNNING_D3D_FULL_SCREEN`, or `QUNS_PRESENTATION_MODE`.
  - Secondary check: inspect `GetForegroundWindow()` bounding rect vs `GetMonitorInfoW().rcMonitor` (ignore desktop shell classes `Progman` and `WorkerW`, ignore GlassIsland's own `HWND`).
  - When fullscreen detected: hide Island window within `<= 500ms`, pause DXGI worker immediately. Restore previous state upon exiting fullscreen.
- **Battery Saver & Session Lock:**
  - Check `GetSystemPowerStatus` (`SystemStatusFlag == 1` => Battery Saver active) -> if `glass_mode == AUTO`, switch to Eco Mode.
  - Listen for `WM_WTSSESSION_CHANGE` (`WTS_SESSION_LOCK` / `WTS_SESSION_UNLOCK`) and monitor power events -> pause DXGI immediately on lock to prevent `DXGI_ERROR_ACCESS_LOST` loops and memory leaks.

## 4. Multi-Monitor & Per-Monitor DPI v2 (`FR-A06`, `NFR-07`)
- Enumerate monitors via `EnumDisplayMonitors` + `GetMonitorInfoW` + `GetDpiForMonitor` (`MDT_EFFECTIVE_DPI`).
- Compute horizontal center strictly in physical pixels:
  - `phys_w = (560.0 * dpi_scale).round() as i32`
  - `phys_x = monitor_rect.left + ((monitor_width - phys_w) / 2)`
  - `phys_y = monitor_rect.top + (top_margin_px * dpi_scale).round() as i32`
- Re-center automatically on `WM_DISPLAYCHANGE` and `WM_DPICHANGED`.

## 5. DXGI Desktop Duplication ROI Capture (`FR-B01`, `FR-B03`, `RSK-04`)
- **Version Gate (`RSK-04`):** Query OS Build via `RtlGetVersion`. If Build `< 19041` (Win10 < 2004), disable Liquid Glass permanently and lock to Eco Mode (prevents hall-of-mirrors loop).
- **Self-Exclusion:** Call `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)` before starting DXGI capture.
- **ROI & Downsampling Strategy:**
  - Copy ONLY the `560x280` (scaled by DPI) sub-region (`CopySubresourceRegion`) to a reusable `D3D11_USAGE_STAGING` texture (ZERO per-frame texture allocations!).
  - Downsample on CPU/GPU 2x2 box filter to `280x140` RGBA (`156,800` bytes).
  - Compute fast frame hash (sampled pixels) -> if unchanged, throttle capture cadence from `30fps` down to `10fps` (`NFR-02`).
  - Compute average perceptual luminance `L = 0.2126*R + 0.7152*G + 0.0722*B` every `200ms` and pack into the 8-byte binary header.
- **Error Recovery:** On `DXGI_ERROR_ACCESS_LOST` (UAC prompt, Alt+Ctrl+Del, display switch), release duplication handle cleanly, signal UI to fade to Eco Mode, and re-initialize with backoff when desktop returns.

## 6. Windows SMTC Integration (`FR-D01`)
- Use `windows::Media::SystemMediaTransportControls` (via `ISystemMediaTransportControlsInterop::GetForWindow` bound to the Island `HWND`).
- Wire `ButtonPressed` events (`Play`, `Pause`, `Next`, `Previous`) directly into `PlaybackOrchestrator`.
- Update `DisplayUpdater` (`MusicProperties`: Title, Artist, Album, Thumbnail stream) on every track change and sync `PlaybackStatus` (`Playing`/`Paused`/`Stopped`).
