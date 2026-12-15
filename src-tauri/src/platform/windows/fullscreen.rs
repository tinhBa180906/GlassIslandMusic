use serde::Serialize;
#[cfg(target_os = "windows")]
use std::ffi::c_void;
#[cfg(target_os = "windows")]
use std::mem::size_of;
#[cfg(target_os = "windows")]
use std::sync::Arc;
#[cfg(target_os = "windows")]
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use tauri::{AppHandle, Emitter};
#[cfg(target_os = "windows")]
use tokio_util::sync::CancellationToken;
#[cfg(target_os = "windows")]
use tracing::{debug, warn};
#[cfg(target_os = "windows")]
use windows::core::{s, w};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{HWND, RECT};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Shell::{
    SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
};
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, GWL_STYLE, WS_CAPTION,
    WS_POPUP, WS_THICKFRAME,
};

#[cfg(target_os = "windows")]
use crate::commands::window::effective_top_margin_px;
#[cfg(target_os = "windows")]
use crate::core::{
    CoreError, EventSeverity, IslandSystemEvent, SystemEventType, EVENT_ISLAND_SYSTEM,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::monitors::{
    get_cursor_monitor_id, MonitorFollowTracker, MONITOR_FOLLOW_DWELL_MS,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::runtime_flags::PlatformRuntimeFlags;
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{
    configure_island_window_for_monitor, hwnd_from_raw, move_island_top_edge_horizontal,
    set_window_visible_no_activate,
};

pub const FULLSCREEN_POLL_INTERVAL_MS: u64 = 250;
pub const FULLSCREEN_RECT_TOLERANCE_PX: i32 = 2;
pub const EVENT_CONTEXT_STATE: &str = "context:state";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RectI32 {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowNotchMode {
    Fullscreen,
    SilentBar,
    Normal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowCollisionInput {
    pub window_rect: RectI32,
    pub monitor_rect: RectI32,
    pub work_rect: RectI32,
    pub notch_x_range: (i32, i32),
    pub is_zoomed: bool,
    pub is_top_level_app: bool,
    pub is_borderless_or_popup: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContextStateEvent {
    pub foreground_exe: String,
    pub is_fullscreen: bool,
    pub is_silent_bar_window: bool,
    pub is_ide_active: bool,
}

/// Returns `true` for Windows desktop shell classes that must never trigger fullscreen auto-hide
/// or Silent Bar tucking.
pub fn is_desktop_shell_class(class_name: &str) -> bool {
    matches!(
        class_name,
        "Progman"
            | "WorkerW"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "NotifyIconOverflowWindow"
    )
}

/// Returns `true` when `window_rect` covers the entire `monitor_rect` within `<= 2px` tolerance.
pub fn is_rect_covering_monitor(window_rect: RectI32, monitor_rect: RectI32) -> bool {
    if monitor_rect.right <= monitor_rect.left || monitor_rect.bottom <= monitor_rect.top {
        return false;
    }
    window_rect.left <= monitor_rect.left + FULLSCREEN_RECT_TOLERANCE_PX
        && window_rect.top <= monitor_rect.top + FULLSCREEN_RECT_TOLERANCE_PX
        && window_rect.right >= monitor_rect.right - FULLSCREEN_RECT_TOLERANCE_PX
        && window_rect.bottom >= monitor_rect.bottom - FULLSCREEN_RECT_TOLERANCE_PX
}

/// Pure Win32 geometry classifier (`FEAT-3.9.0`):
/// Determines whether a top-level foreground window on the island's monitor is:
/// - `Fullscreen`: borderless/popup window covering the full physical monitor.
/// - `SilentBar`: maximized (`is_zoomed`), 50/50 split-screen (`Win+Left`/`Win+Right` top-docked),
///   OR directly overlapping the island's horizontal top-bezel span (`notch_x_range`).
/// - `Normal`: floating window below the top edge or non-app window.
pub fn classify_window_notch_collision(input: WindowCollisionInput) -> WindowNotchMode {
    if !input.is_top_level_app {
        return WindowNotchMode::Normal;
    }

    if is_rect_covering_monitor(input.window_rect, input.monitor_rect)
        && input.is_borderless_or_popup
    {
        return WindowNotchMode::Fullscreen;
    }

    if input.is_zoomed {
        return WindowNotchMode::SilentBar;
    }

    let win_w = (input.window_rect.right - input.window_rect.left).max(0);
    let win_h = (input.window_rect.bottom - input.window_rect.top).max(0);
    let work_w = (input.work_rect.right - input.work_rect.left).max(1);
    let work_h = (input.work_rect.bottom - input.work_rect.top).max(1);

    let touches_top = input.window_rect.top <= input.work_rect.top + 14;
    if touches_top {
        // Rule 2a: Split-Screen / Top-Docked Snap (e.g. Win+Left, Win+Right 50/50 split)
        let is_split_snap =
            win_h >= ((work_h as f64) * 0.65) as i32 && win_w >= ((work_w as f64) * 0.42) as i32;
        if is_split_snap {
            return WindowNotchMode::SilentBar;
        }

        // Rule 2b: Direct Top-Bezel Horizontal Overlap with the Island's active span
        let (notch_left, notch_right) = if input.notch_x_range.0 <= input.notch_x_range.1 {
            input.notch_x_range
        } else {
            (input.notch_x_range.1, input.notch_x_range.0)
        };
        if notch_right > notch_left
            && input.window_rect.left < notch_right
            && input.window_rect.right > notch_left
        {
            return WindowNotchMode::SilentBar;
        }
    }

    WindowNotchMode::Normal
}

/// Pure helper: checks whether `exe_name` matches any configured IDE executable name
/// case-insensitively (with or without `.exe` suffix, and accepting full paths).
pub fn is_configured_ide_process(exe_name: &str, configured_list: &[String]) -> bool {
    let leaf = exe_name
        .trim()
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if leaf.is_empty() {
        return false;
    }
    let leaf_stem = leaf.strip_suffix(".exe").unwrap_or(&leaf);

    configured_list.iter().any(|entry| {
        let entry_leaf = entry
            .trim()
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if entry_leaf.is_empty() {
            return false;
        }
        let entry_stem = entry_leaf.strip_suffix(".exe").unwrap_or(&entry_leaf);
        leaf == entry_leaf || leaf_stem == entry_stem
    })
}

/// Pure-Rust fullscreen classifier combining `SHQueryUserNotificationState` and foreground geometry.
pub fn classify_fullscreen(
    quns_is_fullscreen: bool,
    fg_is_own_window: bool,
    fg_class_name: &str,
    fg_covers_monitor: bool,
    fg_is_borderless_or_popup: bool,
) -> bool {
    should_hide_for_fullscreen_context(
        false,
        quns_is_fullscreen,
        fg_is_own_window,
        fg_class_name,
        fg_covers_monitor,
        fg_is_borderless_or_popup,
        true,
    )
}

/// Monitor-scoped fullscreen classifier (`WBS-4.3`):
/// - Never hides for GlassIsland's own windows or Windows desktop shell classes.
/// - Hides globally during `QUNS_PRESENTATION_MODE`.
/// - Otherwise hides ONLY when the fullscreen foreground window is on the same monitor as the Island.
pub fn should_hide_for_fullscreen_context(
    quns_is_presentation_mode: bool,
    quns_is_fullscreen: bool,
    fg_is_own_window: bool,
    fg_class_name: &str,
    fg_covers_monitor: bool,
    fg_is_borderless_or_popup: bool,
    fg_on_same_monitor_as_island: bool,
) -> bool {
    if fg_is_own_window || is_desktop_shell_class(fg_class_name) {
        return false;
    }
    if quns_is_presentation_mode {
        return true;
    }
    fg_on_same_monitor_as_island
        && (quns_is_fullscreen || (fg_covers_monitor && fg_is_borderless_or_popup))
}

#[cfg(target_os = "windows")]
fn get_visible_window_rect(hwnd: HWND) -> Option<RectI32> {
    type DwmGetWindowAttributeFn = unsafe extern "system" fn(HWND, u32, *mut c_void, u32) -> i32;
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;

    let mut rect = RECT::default();
    // SAFETY: `dwmapi.dll` `DwmGetWindowAttribute` with `DWMWA_EXTENDED_FRAME_BOUNDS` writes a
    // `RECT` into our stack buffer, excluding Windows 11's 7px invisible resize border.
    unsafe {
        if let Ok(dwmapi) =
            GetModuleHandleW(w!("dwmapi.dll")).or_else(|_| LoadLibraryW(w!("dwmapi.dll")))
        {
            if let Some(addr) = GetProcAddress(dwmapi, s!("DwmGetWindowAttribute")) {
                let dwm_get: DwmGetWindowAttributeFn = std::mem::transmute(addr);
                if dwm_get(
                    hwnd,
                    DWMWA_EXTENDED_FRAME_BOUNDS,
                    (&mut rect as *mut RECT).cast(),
                    size_of::<RECT>() as u32,
                ) == 0
                    && rect.right > rect.left
                    && rect.bottom > rect.top
                {
                    return Some(RectI32 {
                        left: rect.left,
                        top: rect.top,
                        right: rect.right,
                        bottom: rect.bottom,
                    });
                }
            }
        }
        if GetWindowRect(hwnd, &mut rect).is_ok() {
            return Some(RectI32 {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
            });
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn is_window_cloaked(hwnd: HWND) -> bool {
    type DwmGetWindowAttributeFn = unsafe extern "system" fn(HWND, u32, *mut c_void, u32) -> i32;
    const DWMWA_CLOAKED: u32 = 14;

    let mut cloaked: u32 = 0;
    // SAFETY: Read-only `DwmGetWindowAttribute(DWMWA_CLOAKED)` into stack `u32`.
    unsafe {
        if let Ok(dwmapi) =
            GetModuleHandleW(w!("dwmapi.dll")).or_else(|_| LoadLibraryW(w!("dwmapi.dll")))
        {
            if let Some(addr) = GetProcAddress(dwmapi, s!("DwmGetWindowAttribute")) {
                let dwm_get: DwmGetWindowAttributeFn = std::mem::transmute(addr);
                if dwm_get(
                    hwnd,
                    DWMWA_CLOAKED,
                    (&mut cloaked as *mut u32).cast(),
                    size_of::<u32>() as u32,
                ) == 0
                {
                    return cloaked != 0;
                }
            }
        }
    }
    false
}

#[cfg(target_os = "windows")]
fn get_window_process_exe_name(hwnd: HWND) -> String {
    type GetWindowThreadProcessIdFn = unsafe extern "system" fn(HWND, *mut u32) -> u32;
    type OpenProcessFn = unsafe extern "system" fn(u32, i32, u32) -> *mut c_void;
    type QueryFullProcessImageNameWFn =
        unsafe extern "system" fn(*mut c_void, u32, *mut u16, *mut u32) -> i32;
    type CloseHandleFn = unsafe extern "system" fn(*mut c_void) -> i32;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

    // SAFETY: Read-only Win32 process image name lookup on stack buffers, closing process handle.
    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
            return String::new();
        };
        let Ok(kernel32) = GetModuleHandleW(w!("kernel32.dll")) else {
            return String::new();
        };
        let (Some(get_pid_addr), Some(open_addr), Some(query_addr), Some(close_addr)) = (
            GetProcAddress(user32, s!("GetWindowThreadProcessId")),
            GetProcAddress(kernel32, s!("OpenProcess")),
            GetProcAddress(kernel32, s!("QueryFullProcessImageNameW")),
            GetProcAddress(kernel32, s!("CloseHandle")),
        ) else {
            return String::new();
        };

        let get_pid: GetWindowThreadProcessIdFn = std::mem::transmute(get_pid_addr);
        let open_process: OpenProcessFn = std::mem::transmute(open_addr);
        let query_name: QueryFullProcessImageNameWFn = std::mem::transmute(query_addr);
        let close_handle: CloseHandleFn = std::mem::transmute(close_addr);

        let mut pid: u32 = 0;
        let _ = get_pid(hwnd, &mut pid);
        if pid == 0 {
            return String::new();
        }
        let handle = open_process(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let ok = query_name(handle, 0, buf.as_mut_ptr(), &mut len) != 0;
        let _ = close_handle(handle);
        if !ok || len == 0 {
            return String::new();
        }
        let slice_len = (len as usize).min(buf.len());
        let full = String::from_utf16_lossy(&buf[..slice_len]);
        full.rsplit(['\\', '/']).next().unwrap_or("").to_owned()
    }
}

/// Evaluates the current foreground window against the Island's monitor and notch horizontal span,
/// returning `(WindowNotchMode, foreground_exe_name, is_presentation_or_quns_fullscreen)`.
#[cfg(target_os = "windows")]
pub fn detect_foreground_window_notch_mode(
    island_hwnd_raw: isize,
    settings_hwnd_raw: Option<isize>,
) -> (WindowNotchMode, String, bool) {
    type IsZoomedFn = unsafe extern "system" fn(HWND) -> i32;
    type IsIconicFn = unsafe extern "system" fn(HWND) -> i32;

    // SAFETY: `SHQueryUserNotificationState` is a passive read-only Win32 shell query.
    let quns_state = unsafe { SHQueryUserNotificationState() }.ok();
    let quns_is_presentation_mode = quns_state == Some(QUNS_PRESENTATION_MODE);
    let quns_is_fullscreen =
        quns_state == Some(QUNS_BUSY) || quns_state == Some(QUNS_RUNNING_D3D_FULL_SCREEN);

    // SAFETY: `GetForegroundWindow` returns the current foreground HWND or null.
    let fg_hwnd = unsafe { GetForegroundWindow() };
    if fg_hwnd.0.is_null() {
        return (
            if quns_is_presentation_mode {
                WindowNotchMode::Fullscreen
            } else {
                WindowNotchMode::Normal
            },
            String::new(),
            quns_is_presentation_mode,
        );
    }

    let fg_raw = fg_hwnd.0 as isize;
    let fg_is_own = fg_raw == island_hwnd_raw || settings_hwnd_raw == Some(fg_raw);
    if fg_is_own {
        return (WindowNotchMode::Normal, String::new(), false);
    }

    let mut class_buf = [0u16; 128];
    // SAFETY: `fg_hwnd` is non-null and `class_buf` is a valid writable UTF-16 buffer.
    let len = unsafe { GetClassNameW(fg_hwnd, &mut class_buf) };
    let class_name = if len > 0 {
        String::from_utf16_lossy(&class_buf[..len as usize])
    } else {
        String::new()
    };

    if is_desktop_shell_class(&class_name) || is_window_cloaked(fg_hwnd) {
        return (WindowNotchMode::Normal, String::new(), false);
    }

    let fg_exe = get_window_process_exe_name(fg_hwnd);

    // SAFETY: Read-only Win32 monitor, style, and zoomed/minimized queries.
    let (is_zoomed, is_iconic, fg_on_same_monitor, mon_r, work_r, notch_x_range, is_borderless) = unsafe {
        let mut is_zoomed = false;
        let mut is_iconic = false;
        if let Ok(user32) = GetModuleHandleW(w!("user32.dll")) {
            if let Some(addr) = GetProcAddress(user32, s!("IsZoomed")) {
                let f: IsZoomedFn = std::mem::transmute(addr);
                is_zoomed = f(fg_hwnd) != 0;
            }
            if let Some(addr) = GetProcAddress(user32, s!("IsIconic")) {
                let f: IsIconicFn = std::mem::transmute(addr);
                is_iconic = f(fg_hwnd) != 0;
            }
        }

        let fg_mon = MonitorFromWindow(fg_hwnd, MONITOR_DEFAULTTONEAREST);
        let island_mon = if island_hwnd_raw != 0 {
            MonitorFromWindow(hwnd_from_raw(island_hwnd_raw), MONITOR_DEFAULTTONEAREST)
        } else {
            fg_mon
        };
        let fg_on_same_monitor = fg_mon == island_mon;

        let mut mon_info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let mon_ok = GetMonitorInfoW(fg_mon, &mut mon_info).as_bool();
        let mon_r = if mon_ok {
            RectI32 {
                left: mon_info.rcMonitor.left,
                top: mon_info.rcMonitor.top,
                right: mon_info.rcMonitor.right,
                bottom: mon_info.rcMonitor.bottom,
            }
        } else {
            RectI32 {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            }
        };
        let work_r = if mon_ok {
            RectI32 {
                left: mon_info.rcWork.left,
                top: mon_info.rcWork.top,
                right: mon_info.rcWork.right,
                bottom: mon_info.rcWork.bottom,
            }
        } else {
            mon_r
        };

        // Compute the Island's active horizontal notch span in physical screen coordinates
        let mut island_rect = RECT::default();
        let notch_x_range = if island_hwnd_raw != 0
            && GetWindowRect(hwnd_from_raw(island_hwnd_raw), &mut island_rect).is_ok()
        {
            let center_x = (island_rect.left + island_rect.right) / 2;
            (center_x - 160, center_x + 160)
        } else {
            let center_x = (work_r.left + work_r.right) / 2;
            (center_x - 160, center_x + 160)
        };

        let style = GetWindowLongPtrW(fg_hwnd, GWL_STYLE);
        let has_caption = (style & (WS_CAPTION.0 as isize)) != 0;
        let has_thickframe = (style & (WS_THICKFRAME.0 as isize)) != 0;
        let is_popup = (style & (WS_POPUP.0 as isize)) != 0;
        let is_borderless = !has_caption || !has_thickframe || is_popup;

        (
            is_zoomed,
            is_iconic,
            fg_on_same_monitor,
            mon_r,
            work_r,
            notch_x_range,
            is_borderless,
        )
    };

    if is_iconic {
        return (WindowNotchMode::Normal, fg_exe, false);
    }

    if quns_is_presentation_mode {
        return (WindowNotchMode::Fullscreen, fg_exe, true);
    }

    if !fg_on_same_monitor {
        return (WindowNotchMode::Normal, fg_exe, false);
    }

    if quns_is_fullscreen {
        return (WindowNotchMode::Fullscreen, fg_exe, true);
    }

    let Some(win_r) = get_visible_window_rect(fg_hwnd) else {
        return (
            if is_zoomed {
                WindowNotchMode::SilentBar
            } else {
                WindowNotchMode::Normal
            },
            fg_exe,
            false,
        );
    };

    let mode = classify_window_notch_collision(WindowCollisionInput {
        window_rect: win_r,
        monitor_rect: mon_r,
        work_rect: work_r,
        notch_x_range,
        is_zoomed,
        is_top_level_app: true,
        is_borderless_or_popup: is_borderless,
    });

    (mode, fg_exe, mode == WindowNotchMode::Fullscreen)
}

#[cfg(target_os = "windows")]
pub fn spawn_fullscreen_watcher(
    app_handle: AppHandle,
    island_hwnd_raw: isize,
    settings_hwnd_raw: Option<isize>,
    runtime_flags: Arc<PlatformRuntimeFlags>,
    cancel: CancellationToken,
) -> Result<std::thread::JoinHandle<()>, CoreError> {
    std::thread::Builder::new()
        .name("island-fullscreen-watcher".to_owned())
        .spawn(move || {
            let island_hwnd = hwnd_from_raw(island_hwnd_raw);
            let mut prev_fullscreen = false;
            let mut prev_context: Option<ContextStateEvent> = None;
            let mut follow_tracker = MonitorFollowTracker::new(
                runtime_flags.active_monitor_id(),
                MONITOR_FOLLOW_DWELL_MS,
            );
            let started_at = Instant::now();
            debug!("Fullscreen, Context Rules & Multi-Monitor watcher started (250ms cadence)");

            while !cancel.is_cancelled() {
                let (mode, fg_exe, _) =
                    detect_foreground_window_notch_mode(island_hwnd_raw, settings_hwnd_raw);
                let raw_is_fullscreen = mode == WindowNotchMode::Fullscreen;
                let is_fs = runtime_flags.is_fullscreen_hide_enabled() && raw_is_fullscreen;

                if is_fs != prev_fullscreen {
                    prev_fullscreen = is_fs;
                    runtime_flags.set_fullscreen_hidden(is_fs);

                    let should_show = !runtime_flags.should_hide_island();
                    if let Err(err) = set_window_visible_no_activate(island_hwnd, should_show) {
                        warn!(error = %err, "Failed to sync island visibility on fullscreen change");
                    }

                    let event = IslandSystemEvent {
                        kind: if is_fs {
                            SystemEventType::FullscreenEnter
                        } else {
                            SystemEventType::FullscreenExit
                        },
                        message: None,
                        severity: Some(EventSeverity::Info),
                    };
                    if let Err(err) = app_handle.emit(EVENT_ISLAND_SYSTEM, event) {
                        warn!(error = %err, "Failed to emit fullscreen system event");
                    }
                }

                // Emit `context:state` ONLY on diff for IDE Auto-Pomodoro & live Settings indicator
                let ide_list = runtime_flags.ide_process_names();
                let next_context = ContextStateEvent {
                    is_ide_active: is_configured_ide_process(&fg_exe, &ide_list),
                    foreground_exe: fg_exe,
                    is_fullscreen: raw_is_fullscreen,
                    is_silent_bar_window: matches!(
                        mode,
                        WindowNotchMode::SilentBar | WindowNotchMode::Fullscreen
                    ),
                };
                if prev_context.as_ref() != Some(&next_context) {
                    let _ = app_handle.emit(EVENT_CONTEXT_STATE, &next_context);
                    prev_context = Some(next_context);
                }

                // Smart Multi-Monitor Follow Cursor routing with 350ms dwell hysteresis
                if runtime_flags.monitor_mode() == "follow_cursor"
                    && !runtime_flags.is_interaction_busy()
                    && !is_fs
                {
                    if let Some(cursor_mon_id) = get_cursor_monitor_id() {
                        let now_ms = started_at.elapsed().as_millis() as u64;
                        if let Some(target_mon_id) = follow_tracker.observe(&cursor_mon_id, now_ms)
                        {
                            runtime_flags.set_active_monitor_id(target_mon_id.clone());
                            let effective_margin = effective_top_margin_px(
                                runtime_flags.saved_docked_mode(),
                                runtime_flags.saved_top_margin_px(),
                            );
                            if configure_island_window_for_monitor(
                                island_hwnd,
                                &target_mon_id,
                                effective_margin,
                            )
                            .is_ok()
                            {
                                let saved_offset = runtime_flags.saved_top_edge_offset_x();
                                if saved_offset.abs() > 0.5 {
                                    let _ = move_island_top_edge_horizontal(
                                        island_hwnd,
                                        &target_mon_id,
                                        saved_offset,
                                        280.0,
                                    );
                                }
                            }
                        }
                    }
                } else {
                    follow_tracker.set_current(runtime_flags.active_monitor_id());
                }

                // Sleep in short slices so shutdown cancellation responds within <= 50ms.
                for _ in 0..5 {
                    if cancel.is_cancelled() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(FULLSCREEN_POLL_INTERVAL_MS / 5));
                }
            }

            debug!("Fullscreen, Context Rules & Multi-Monitor watcher stopped");
        })
        .map_err(|err| CoreError::Win32(format!("Failed to spawn fullscreen watcher thread: {err}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_fullscreen_and_avoids_false_positives() {
        let monitor = RectI32 {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };

        assert!(classify_fullscreen(
            true,
            false,
            "UnrealWindow",
            false,
            false
        ));

        let borderless = RectI32 {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        assert!(is_rect_covering_monitor(borderless, monitor));
        assert!(classify_fullscreen(
            false,
            false,
            "Chrome_WidgetWin_1",
            true,
            true
        ));

        let maximized_with_taskbar = RectI32 {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        };
        assert!(!is_rect_covering_monitor(maximized_with_taskbar, monitor));
        assert!(!classify_fullscreen(
            false,
            false,
            "Chrome_WidgetWin_1",
            false,
            false
        ));
        assert!(!classify_fullscreen(
            false,
            false,
            "CabinetWClass",
            true,
            false
        ));
        assert!(!classify_fullscreen(true, false, "Progman", true, true));
        assert!(!classify_fullscreen(true, false, "WorkerW", true, true));
        assert!(!classify_fullscreen(
            false,
            false,
            "Shell_TrayWnd",
            true,
            true
        ));
        assert!(!classify_fullscreen(true, true, "WRY_WEBVIEW", true, true));
    }

    #[test]
    fn scopes_fullscreen_auto_hide_to_island_monitor_except_presentation_mode() {
        assert!(should_hide_for_fullscreen_context(
            false,
            true,
            false,
            "UnrealWindow",
            true,
            true,
            true
        ));
        assert!(!should_hide_for_fullscreen_context(
            false,
            true,
            false,
            "UnrealWindow",
            true,
            true,
            false
        ));
        assert!(should_hide_for_fullscreen_context(
            true,
            false,
            false,
            "screenClass",
            true,
            true,
            false
        ));
    }

    #[test]
    fn classify_window_notch_collision_handles_maximized_split_screen_floating_and_fullscreen() {
        let monitor = RectI32 {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        let work = RectI32 {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        };
        let notch_span = (800, 1120);

        // 1. Standard Maximized window -> SilentBar
        assert_eq!(
            classify_window_notch_collision(WindowCollisionInput {
                window_rect: work,
                monitor_rect: monitor,
                work_rect: work,
                notch_x_range: notch_span,
                is_zoomed: true,
                is_top_level_app: true,
                is_borderless_or_popup: false,
            }),
            WindowNotchMode::SilentBar
        );

        // 2. 50/50 Split Left (0..960, 0..1040) with is_zoomed=false -> SilentBar!
        assert_eq!(
            classify_window_notch_collision(WindowCollisionInput {
                window_rect: RectI32 {
                    left: 0,
                    top: 0,
                    right: 960,
                    bottom: 1040,
                },
                monitor_rect: monitor,
                work_rect: work,
                notch_x_range: notch_span,
                is_zoomed: false,
                is_top_level_app: true,
                is_borderless_or_popup: false,
            }),
            WindowNotchMode::SilentBar
        );

        // 3. 50/50 Split Right (960..1920, 0..1040) with is_zoomed=false -> SilentBar!
        assert_eq!(
            classify_window_notch_collision(WindowCollisionInput {
                window_rect: RectI32 {
                    left: 960,
                    top: 0,
                    right: 1920,
                    bottom: 1040,
                },
                monitor_rect: monitor,
                work_rect: work,
                notch_x_range: notch_span,
                is_zoomed: false,
                is_top_level_app: true,
                is_borderless_or_popup: false,
            }),
            WindowNotchMode::SilentBar
        );

        // 4. Floating centered window below top edge -> Normal
        assert_eq!(
            classify_window_notch_collision(WindowCollisionInput {
                window_rect: RectI32 {
                    left: 200,
                    top: 120,
                    right: 1400,
                    bottom: 900,
                },
                monitor_rect: monitor,
                work_rect: work,
                notch_x_range: notch_span,
                is_zoomed: false,
                is_top_level_app: true,
                is_borderless_or_popup: false,
            }),
            WindowNotchMode::Normal
        );

        // 5. Borderless fullscreen game (0..1920, 0..1080) -> Fullscreen
        assert_eq!(
            classify_window_notch_collision(WindowCollisionInput {
                window_rect: monitor,
                monitor_rect: monitor,
                work_rect: work,
                notch_x_range: notch_span,
                is_zoomed: false,
                is_top_level_app: true,
                is_borderless_or_popup: true,
            }),
            WindowNotchMode::Fullscreen
        );
    }

    #[test]
    fn is_configured_ide_process_matches_case_insensitively_with_or_without_exe() {
        let list = vec![
            "Code.exe".to_owned(),
            "idea64.exe".to_owned(),
            "Cursor.exe".to_owned(),
            "antigravity".to_owned(),
        ];
        assert!(is_configured_ide_process("code.exe", &list));
        assert!(is_configured_ide_process(
            "C:\\Program Files\\VSCode\\Code.exe",
            &list
        ));
        assert!(is_configured_ide_process("IDEA64.EXE", &list));
        assert!(is_configured_ide_process("antigravity.exe", &list));
        assert!(!is_configured_ide_process("chrome.exe", &list));
        assert!(!is_configured_ide_process("", &list));
    }
}
