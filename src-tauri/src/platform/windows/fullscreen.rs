#[cfg(target_os = "windows")]
use std::mem::size_of;
#[cfg(target_os = "windows")]
use std::sync::Arc;
#[cfg(target_os = "windows")]
use std::time::Duration;

#[cfg(target_os = "windows")]
use tauri::{AppHandle, Emitter};
#[cfg(target_os = "windows")]
use tokio_util::sync::CancellationToken;
#[cfg(target_os = "windows")]
use tracing::{debug, warn};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{HWND, RECT};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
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
use crate::core::{
    CoreError, EventSeverity, IslandSystemEvent, SystemEventType, EVENT_ISLAND_SYSTEM,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::runtime_flags::PlatformRuntimeFlags;
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{hwnd_from_raw, set_window_visible_no_activate};

pub const FULLSCREEN_POLL_INTERVAL_MS: u64 = 250;
pub const FULLSCREEN_RECT_TOLERANCE_PX: i32 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RectI32 {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

/// Returns `true` for Windows desktop shell classes that must never trigger fullscreen auto-hide.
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
fn detect_fullscreen_now(island_hwnd_raw: isize, settings_hwnd_raw: Option<isize>) -> bool {
    // SAFETY: `SHQueryUserNotificationState` is a passive read-only Win32 shell query.
    let quns_state = unsafe { SHQueryUserNotificationState() }.ok();
    let quns_is_presentation_mode = quns_state == Some(QUNS_PRESENTATION_MODE);
    let quns_is_fullscreen =
        quns_state == Some(QUNS_BUSY) || quns_state == Some(QUNS_RUNNING_D3D_FULL_SCREEN);

    // SAFETY: `GetForegroundWindow` returns the current foreground HWND or null.
    let fg_hwnd = unsafe { GetForegroundWindow() };
    if fg_hwnd.0.is_null() {
        return quns_is_presentation_mode;
    }

    let fg_raw = fg_hwnd.0 as isize;
    let fg_is_own = fg_raw == island_hwnd_raw || settings_hwnd_raw == Some(fg_raw);
    if fg_is_own {
        return false;
    }

    let mut class_buf = [0u16; 128];
    // SAFETY: `fg_hwnd` is non-null and `class_buf` is a valid writable UTF-16 buffer.
    let len = unsafe { GetClassNameW(fg_hwnd, &mut class_buf) };
    let class_name = if len > 0 {
        String::from_utf16_lossy(&class_buf[..len as usize])
    } else {
        String::new()
    };

    if is_desktop_shell_class(&class_name) {
        return false;
    }

    let (fg_covers_monitor, fg_is_borderless_or_popup) = inspect_foreground_geometry(fg_hwnd);

    // SAFETY: `MonitorFromWindow` is a read-only Win32 query returning an `HMONITOR`.
    let fg_on_same_monitor = unsafe {
        let fg_mon = MonitorFromWindow(fg_hwnd, MONITOR_DEFAULTTONEAREST);
        let island_mon =
            MonitorFromWindow(hwnd_from_raw(island_hwnd_raw), MONITOR_DEFAULTTONEAREST);
        fg_mon == island_mon
    };

    should_hide_for_fullscreen_context(
        quns_is_presentation_mode,
        quns_is_fullscreen,
        fg_is_own,
        &class_name,
        fg_covers_monitor,
        fg_is_borderless_or_popup,
        fg_on_same_monitor,
    )
}

#[cfg(target_os = "windows")]
fn inspect_foreground_geometry(fg_hwnd: HWND) -> (bool, bool) {
    let mut fg_rect = RECT::default();
    // SAFETY: `fg_hwnd` is non-null and `fg_rect` is a valid stack-allocated out-parameter.
    if unsafe { GetWindowRect(fg_hwnd, &mut fg_rect) }.is_err() {
        return (false, false);
    }

    let mut mon_info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    // SAFETY: `mon_info` has `cbSize` set; `MonitorFromWindow` returns a valid HMONITOR.
    let mon_ok = unsafe {
        let hmon = MonitorFromWindow(fg_hwnd, MONITOR_DEFAULTTONEAREST);
        GetMonitorInfoW(hmon, &mut mon_info).as_bool()
    };
    if !mon_ok {
        return (false, false);
    }

    let win_r = RectI32 {
        left: fg_rect.left,
        top: fg_rect.top,
        right: fg_rect.right,
        bottom: fg_rect.bottom,
    };
    let mon_r = RectI32 {
        left: mon_info.rcMonitor.left,
        top: mon_info.rcMonitor.top,
        right: mon_info.rcMonitor.right,
        bottom: mon_info.rcMonitor.bottom,
    };

    // SAFETY: Reading GWL_STYLE of a valid HWND is a read-only Win32 query.
    let style = unsafe { GetWindowLongPtrW(fg_hwnd, GWL_STYLE) };
    let has_caption = (style & (WS_CAPTION.0 as isize)) != 0;
    let has_thickframe = (style & (WS_THICKFRAME.0 as isize)) != 0;
    let is_popup = (style & (WS_POPUP.0 as isize)) != 0;
    let is_borderless_or_popup = !has_caption || !has_thickframe || is_popup;

    (
        is_rect_covering_monitor(win_r, mon_r),
        is_borderless_or_popup,
    )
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
            debug!("Fullscreen auto-hide watcher started (250ms cadence)");

            while !cancel.is_cancelled() {
                let is_fs = runtime_flags.is_fullscreen_hide_enabled()
                    && detect_fullscreen_now(island_hwnd_raw, settings_hwnd_raw);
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

                // Sleep in short slices so shutdown cancellation responds within <= 50ms.
                for _ in 0..5 {
                    if cancel.is_cancelled() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(FULLSCREEN_POLL_INTERVAL_MS / 5));
                }
            }

            debug!("Fullscreen auto-hide watcher stopped");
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

        // QUNS fullscreen game/presentation -> true
        assert!(classify_fullscreen(
            true,
            false,
            "UnrealWindow",
            false,
            false
        ));

        // Borderless fullscreen YouTube/Netflix covering full monitor -> true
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

        // Standard maximized window with taskbar (bottom = 1040) and caption -> false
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

        // Even if taskbar is auto-hidden, a standard titled/resizable window is NOT borderless -> false
        assert!(!classify_fullscreen(
            false,
            false,
            "CabinetWClass",
            true,
            false
        ));

        // Desktop shell classes (Progman / WorkerW / Shell_TrayWnd) -> always false
        assert!(!classify_fullscreen(true, false, "Progman", true, true));
        assert!(!classify_fullscreen(true, false, "WorkerW", true, true));
        assert!(!classify_fullscreen(
            false,
            false,
            "Shell_TrayWnd",
            true,
            true
        ));

        // GlassIsland's own window -> always false
        assert!(!classify_fullscreen(true, true, "WRY_WEBVIEW", true, true));
    }

    #[test]
    fn scopes_fullscreen_auto_hide_to_island_monitor_except_presentation_mode() {
        // Fullscreen game on Monitor A (same monitor as Island) -> hide
        assert!(should_hide_for_fullscreen_context(
            false,
            true,
            false,
            "UnrealWindow",
            true,
            true,
            true
        ));

        // Fullscreen game on Monitor B (different monitor from Island) -> stay visible!
        assert!(!should_hide_for_fullscreen_context(
            false,
            true,
            false,
            "UnrealWindow",
            true,
            true,
            false
        ));

        // Global presentation mode -> hide regardless of monitor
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
}
