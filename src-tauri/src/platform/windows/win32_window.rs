use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(target_os = "windows")]
use std::mem::size_of;

#[cfg(target_os = "windows")]
use windows::core::{s, w};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{HWND, POINT, RECT};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};
#[cfg(target_os = "windows")]
use windows::Win32::System::SystemInformation::OSVERSIONINFOW;
#[cfg(target_os = "windows")]
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
#[cfg(target_os = "windows")]
use windows::Win32::UI::HiDpi::GetDpiForWindow;
#[cfg(target_os = "windows")]
use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, GetCursorPos, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect,
    GetWindowThreadProcessId, SetForegroundWindow, SetWindowDisplayAffinity, SetWindowLongPtrW,
    SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE, HWND_TOPMOST, SWP_FRAMECHANGED,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE,
    WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WS_BORDER, WS_CAPTION, WS_DLGFRAME, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_MAXIMIZEBOX,
    WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
};

#[cfg(target_os = "windows")]
use crate::core::CoreError;
#[cfg(target_os = "windows")]
use crate::platform::windows::hit_test::{
    compute_focusable_ex_style, install_frameless_nc_subclass, needs_click_through_reapply,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::monitors::{enumerate_physical_monitors, resolve_target_monitor};

pub const ISLAND_WINDOW_LOGICAL_WIDTH: f64 = 600.0;
pub const ISLAND_WINDOW_LOGICAL_HEIGHT: f64 = 360.0;
pub const DEFAULT_TOP_MARGIN_PX: i32 = 8;
pub const TOP_EDGE_SNAP_THRESHOLD_LOGICAL_PX: i32 = 12;
pub const TOP_EDGE_SCREEN_MARGIN_LOGICAL_PX: i32 = 8;
/// Minimum Windows 10 Build (2004 / 20H1) that supports `WDA_EXCLUDEFROMCAPTURE` (`RSK-04`).
pub const MIN_WDA_EXCLUDE_BUILD: u32 = 19041;

static ACTIVE_TOP_EDGE_OFFSET_X_BITS: AtomicU64 = AtomicU64::new(0);

pub fn get_active_top_edge_offset_x() -> f64 {
    let val = f64::from_bits(ACTIVE_TOP_EDGE_OFFSET_X_BITS.load(Ordering::Acquire));
    if val.is_finite() {
        val
    } else {
        0.0
    }
}

pub fn set_active_top_edge_offset_x(offset_x: f64) {
    let sanitized = if offset_x.is_finite() { offset_x } else { 0.0 };
    ACTIVE_TOP_EDGE_OFFSET_X_BITS.store(sanitized.to_bits(), Ordering::Release);
}

#[cfg(target_os = "windows")]
const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
#[cfg(target_os = "windows")]
const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
#[cfg(target_os = "windows")]
const DWMWCP_DONOTROUND: u32 = 1;
#[cfg(target_os = "windows")]
const DWMWA_BORDER_COLOR: u32 = 34;
#[cfg(target_os = "windows")]
const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;
#[cfg(target_os = "windows")]
const DWMWA_CAPTION_COLOR: u32 = 35;
#[cfg(target_os = "windows")]
const DWMWA_TEXT_COLOR: u32 = 36;
/// COLORREF (0x00BBGGRR) for `#070910` Obsidian Studio canvas.
#[cfg(target_os = "windows")]
const SETTINGS_CAPTION_COLOR_BGR: u32 = 0x0010_0907;
/// COLORREF (0x00BBGGRR) for `#EBF0F5` soft warm ivory title text.
#[cfg(target_os = "windows")]
const SETTINGS_TEXT_COLOR_BGR: u32 = 0x00F5_F0EB;

/// Applies seamless Windows 11 dark titlebar & obsidian caption color to the Settings window HWND.
#[cfg(target_os = "windows")]
pub fn configure_settings_window_chrome(hwnd: HWND) {
    type DwmSetWindowAttributeFn =
        unsafe extern "system" fn(HWND, u32, *const std::ffi::c_void, u32) -> i32;

    // SAFETY: `dwmapi.dll` is a standard Windows system DLL; all attribute pointers refer to
    // stack-allocated `u32` values with exact `size_of::<u32>() as u32` byte length.
    unsafe {
        let Ok(dwmapi) =
            GetModuleHandleW(w!("dwmapi.dll")).or_else(|_| LoadLibraryW(w!("dwmapi.dll")))
        else {
            return;
        };
        let Some(proc_addr) = GetProcAddress(dwmapi, s!("DwmSetWindowAttribute")) else {
            return;
        };
        let dwm_set_attr: DwmSetWindowAttributeFn = std::mem::transmute(proc_addr);

        let dark_mode: u32 = 1;
        let _ = dwm_set_attr(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            (&dark_mode as *const u32).cast(),
            size_of::<u32>() as u32,
        );

        let caption_bgr = SETTINGS_CAPTION_COLOR_BGR;
        let _ = dwm_set_attr(
            hwnd,
            DWMWA_CAPTION_COLOR,
            (&caption_bgr as *const u32).cast(),
            size_of::<u32>() as u32,
        );

        let text_bgr = SETTINGS_TEXT_COLOR_BGR;
        let _ = dwm_set_attr(
            hwnd,
            DWMWA_TEXT_COLOR,
            (&text_bgr as *const u32).cast(),
            size_of::<u32>() as u32,
        );
    }
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct DwmMargins {
    cx_left_width: i32,
    cx_right_width: i32,
    cy_top_height: i32,
    cy_bottom_height: i32,
}

/// Suppresses Windows 11 DWM rounded-rect shadow clipping and the 1px dark border around
/// frameless transparent windows, and extends the DWM glass frame across the entire client
/// area (`MARGINS = -1`) while keeping DWM composition enabled (safe on Win10 & Win11).
#[cfg(target_os = "windows")]
pub fn disable_dwm_border_and_shadow(hwnd: HWND) {
    type DwmSetWindowAttributeFn =
        unsafe extern "system" fn(HWND, u32, *const std::ffi::c_void, u32) -> i32;
    type DwmExtendFrameIntoClientAreaFn = unsafe extern "system" fn(HWND, *const DwmMargins) -> i32;

    // SAFETY: `dwmapi.dll` is a standard Windows system DLL. `DwmSetWindowAttribute` and
    // `DwmExtendFrameIntoClientArea` match the documented Win32 ABIs, and all arguments point
    // to valid stack-allocated values for the duration of each call.
    unsafe {
        let Ok(dwmapi) =
            GetModuleHandleW(w!("dwmapi.dll")).or_else(|_| LoadLibraryW(w!("dwmapi.dll")))
        else {
            return;
        };

        if let Some(proc_addr) = GetProcAddress(dwmapi, s!("DwmSetWindowAttribute")) {
            let dwm_set_attr: DwmSetWindowAttributeFn = std::mem::transmute(proc_addr);

            let corner_pref = DWMWCP_DONOTROUND;
            let _ = dwm_set_attr(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                (&corner_pref as *const u32).cast(),
                size_of::<u32>() as u32,
            );

            let border_none = DWMWA_COLOR_NONE;
            let _ = dwm_set_attr(
                hwnd,
                DWMWA_BORDER_COLOR,
                (&border_none as *const u32).cast(),
                size_of::<u32>() as u32,
            );
        }

        if let Some(extend_addr) = GetProcAddress(dwmapi, s!("DwmExtendFrameIntoClientArea")) {
            let dwm_extend: DwmExtendFrameIntoClientAreaFn = std::mem::transmute(extend_addr);
            let full_sheet = DwmMargins {
                cx_left_width: -1,
                cx_right_width: -1,
                cy_top_height: -1,
                cy_bottom_height: -1,
            };
            let _ = dwm_extend(hwnd, &full_sheet);
        }
    }
}

/// Returns `true` if the Windows OS build supports `WDA_EXCLUDEFROMCAPTURE` (`RSK-04`).
pub fn supports_wda_exclude_from_capture(build_number: u32) -> bool {
    build_number >= MIN_WDA_EXCLUDE_BUILD
}

/// Computes the physical `(x, y, width, height)` for horizontally centering the fixed
/// `560x280` logical Dynamic Island envelope near the top of a target monitor.
pub fn compute_centered_top_origin(
    monitor_left: i32,
    monitor_top: i32,
    monitor_width: i32,
    dpi_scale: f64,
    top_margin_logical_px: i32,
) -> (i32, i32, i32, i32) {
    let scale = if dpi_scale.is_finite() && dpi_scale > 0.0 {
        dpi_scale
    } else {
        1.0
    };
    let phys_w = (ISLAND_WINDOW_LOGICAL_WIDTH * scale).round() as i32;
    let phys_h = (ISLAND_WINDOW_LOGICAL_HEIGHT * scale).round() as i32;
    let phys_x = monitor_left + ((monitor_width - phys_w) / 2);
    let phys_y = monitor_top + (f64::from(top_margin_logical_px) * scale).round() as i32;
    (phys_x, phys_y, phys_w, phys_h)
}

/// Pure top-edge horizontal positioning math (`FEAT-3.7.3`):
/// - `locked_window_y` ALWAYS equals `monitor_top` (strictly locked to the top bezel, zero vertical drift).
/// - Snaps to exact top-center (`0`) when `|requested_offset_x| <= snap_threshold_px`.
/// - Clamps horizontal window origin so the centered visible notch/pill never clips past either monitor edge.
pub fn compute_top_edge_window_origin(
    monitor_left: i32,
    monitor_top: i32,
    monitor_width: i32,
    window_width: i32,
    visible_notch_width: i32,
    requested_offset_x: i32,
    snap_threshold_px: i32,
) -> (i32, i32, i32) {
    let safe_mon_w = monitor_width.max(1);
    let safe_win_w = window_width.max(1);
    let vis_w = visible_notch_width.clamp(1, safe_win_w);
    let center_x = monitor_left + ((safe_mon_w - safe_win_w) / 2);
    let snapped_offset = if requested_offset_x.abs() <= snap_threshold_px.max(0) {
        0
    } else {
        requested_offset_x
    };

    let inner_pad = (safe_win_w - vis_w) / 2;
    let scaled_margin = ((f64::from(safe_win_w) / ISLAND_WINDOW_LOGICAL_WIDTH)
        * f64::from(TOP_EDGE_SCREEN_MARGIN_LOGICAL_PX))
    .round() as i32;
    let edge_margin = scaled_margin.clamp(0, ((safe_mon_w - vis_w).max(0)) / 2);

    let min_window_x = monitor_left + edge_margin - inner_pad;
    let max_window_x =
        (monitor_left + safe_mon_w - edge_margin - inner_pad - vis_w).max(min_window_x);
    let clamped_window_x = (center_x + snapped_offset).clamp(min_window_x, max_window_x);
    let applied_offset_x = clamped_window_x - center_x;

    (clamped_window_x, monitor_top, applied_offset_x)
}

#[cfg(target_os = "windows")]
pub fn hwnd_from_raw(hwnd_raw: isize) -> HWND {
    HWND(hwnd_raw as *mut std::ffi::c_void)
}

#[cfg(target_os = "windows")]
pub fn configure_island_window(hwnd: HWND, top_margin_px: i32) -> Result<(), CoreError> {
    configure_island_window_for_monitor(hwnd, "PRIMARY", top_margin_px).map(|_| ())
}

#[cfg(target_os = "windows")]
pub fn configure_island_window_for_monitor(
    hwnd: HWND,
    target_monitor_id: &str,
    top_margin_px: i32,
) -> Result<String, CoreError> {
    // Install non-client message interceptor BEFORE SWP_FRAMECHANGED so WM_NCCALCSIZE,
    // WM_NCPAINT, and WM_NCACTIVATE never paint a top titlebar strip.
    let _ = install_frameless_nc_subclass(hwnd);

    let frame_styles = (WS_CAPTION.0
        | WS_THICKFRAME.0
        | WS_BORDER.0
        | WS_DLGFRAME.0
        | WS_SYSMENU.0
        | WS_MINIMIZEBOX.0
        | WS_MAXIMIZEBOX.0) as isize;
    let required_ex_styles = (WS_EX_LAYERED.0
        | WS_EX_TRANSPARENT.0
        | WS_EX_NOACTIVATE.0
        | WS_EX_TOOLWINDOW.0
        | WS_EX_TOPMOST.0) as isize;

    // SAFETY: `hwnd` is a valid live Tauri window handle obtained on the UI setup thread.
    // Stripping non-client frame styles (`WS_CAPTION`..`WS_MAXIMIZEBOX`) and forcing `WS_POPUP`
    // guarantees zero non-client area so Windows can never paint a classic titlebar on activation.
    unsafe {
        let current_style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let cleaned_style = (current_style & !frame_styles) | (WS_POPUP.0 as isize);
        if cleaned_style != current_style {
            SetWindowLongPtrW(hwnd, GWL_STYLE, cleaned_style);
        }

        let current_ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let updated_ex = current_ex | required_ex_styles;
        if updated_ex != current_ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, updated_ex);
        }

        let _ = SetWindowPos(
            hwnd,
            None,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }

    // Suppress Windows 11 DWM 1px dark border and rounded-rect clipping (keeping DWM enabled).
    disable_dwm_border_and_shadow(hwnd);

    if let Ok(monitors) = enumerate_physical_monitors() {
        if let Some(target) = resolve_target_monitor(&monitors, target_monitor_id) {
            let (base_x, phys_y, phys_w, phys_h) = compute_centered_top_origin(
                target.left,
                target.top,
                target.info.width_px as i32,
                target.info.dpi_scale,
                top_margin_px,
            );
            let stored_offset = get_active_top_edge_offset_x();
            let phys_x = if stored_offset.abs() > f64::EPSILON {
                let scale = if target.info.dpi_scale.is_finite() && target.info.dpi_scale > 0.0 {
                    target.info.dpi_scale
                } else {
                    1.0
                };
                let (clamped_x, _, _) = compute_top_edge_window_origin(
                    target.left,
                    target.top,
                    target.info.width_px as i32,
                    phys_w,
                    (280.0 * scale).round() as i32,
                    (stored_offset * scale).round() as i32,
                    (f64::from(TOP_EDGE_SNAP_THRESHOLD_LOGICAL_PX) * scale).round() as i32,
                );
                clamped_x
            } else {
                base_x
            };
            // SAFETY: `hwnd` is valid; positioning with HWND_TOPMOST and SWP_NOACTIVATE avoids focus steal.
            unsafe {
                SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    phys_x,
                    phys_y,
                    phys_w,
                    phys_h,
                    SWP_NOACTIVATE | SWP_FRAMECHANGED,
                )
            }
            .map_err(|err| CoreError::Win32(format!("SetWindowPos failed: {err}")))?;
            return Ok(target.info.monitor_id.clone());
        }
    }

    // Fallback to MonitorFromWindow if EnumDisplayMonitors returned empty
    let dpi_scale = query_dpi_scale(hwnd);
    let mut monitor_info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };

    // SAFETY: `hwnd` is valid; `monitor_info` is properly zero-initialized with `cbSize` set.
    let monitor_ok = unsafe {
        let hmonitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY);
        GetMonitorInfoW(hmonitor, &mut monitor_info).as_bool()
    };

    if !monitor_ok {
        return Err(CoreError::Win32(
            "GetMonitorInfoW failed for island window monitor".to_owned(),
        ));
    }

    let rect = monitor_info.rcMonitor;
    let monitor_width = rect.right - rect.left;
    let (phys_x, phys_y, phys_w, phys_h) =
        compute_centered_top_origin(rect.left, rect.top, monitor_width, dpi_scale, top_margin_px);

    // SAFETY: `hwnd` is valid; positioning with HWND_TOPMOST and SWP_NOACTIVATE avoids focus steal.
    unsafe {
        SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            phys_x,
            phys_y,
            phys_w,
            phys_h,
            SWP_NOACTIVATE | SWP_FRAMECHANGED,
        )
    }
    .map_err(|err| CoreError::Win32(format!("SetWindowPos failed: {err}")))?;

    Ok("PRIMARY".to_owned())
}

#[cfg(target_os = "windows")]
pub fn set_click_through(hwnd: HWND, click_through: bool) -> Result<(), CoreError> {
    let layered_flag = WS_EX_LAYERED.0 as isize;
    let transparent_flag = WS_EX_TRANSPARENT.0 as isize;
    // SAFETY: `hwnd` is the live island window handle; verifying live `GWL_EXSTYLE` directly
    // ensures `WS_EX_LAYERED | WS_EX_TRANSPARENT` are never left desynchronized after window
    // show/hide or focus changes.
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if needs_click_through_reapply(current, click_through, layered_flag, transparent_flag) {
            let updated = if click_through {
                current | layered_flag | transparent_flag
            } else {
                (current | layered_flag) & !transparent_flag
            };
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, updated);
        }
    }
    Ok(())
}

/// Toggles Ghost Click-Through mode on the Island HWND strictly via `GWL_EXSTYLE`
/// without touching `GWL_STYLE` or invoking `SWP_FRAMECHANGED`, preserving `HOTFIX-1.3.2`.
/// When `enabled == false`, `cursor_inside_pill` determines whether `WS_EX_TRANSPARENT`
/// may be cleared (it is NEVER cleared when the cursor is in the transparent void!).
#[cfg(target_os = "windows")]
pub fn set_ghost_click_through(
    hwnd: HWND,
    enabled: bool,
    cursor_inside_pill: bool,
) -> Result<(), CoreError> {
    let transparent_flag = WS_EX_TRANSPARENT.0 as isize;
    let no_activate_flag = WS_EX_NOACTIVATE.0 as isize;
    // SAFETY: `hwnd` is the live island window handle; updating `GWL_EXSTYLE` alone is a
    // standard Win32 extended-style toggle with no pointer aliasing or non-client repaint.
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let updated = if enabled {
            current | transparent_flag | no_activate_flag
        } else if cursor_inside_pill {
            current & !transparent_flag
        } else {
            current | transparent_flag
        };
        if updated != current {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, updated);
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn set_focusable(
    hwnd: HWND,
    focusable: bool,
    cursor_inside_pill: bool,
) -> Result<(), CoreError> {
    let layered_flag = WS_EX_LAYERED.0 as isize;
    let no_activate_flag = WS_EX_NOACTIVATE.0 as isize;
    let transparent_flag = WS_EX_TRANSPARENT.0 as isize;
    // SAFETY: `hwnd` is the live island window handle. Toggling WS_EX_NOACTIVATE / WS_EX_TRANSPARENT
    // without touching GWL_STYLE or triggering SWP_FRAMECHANGED and briefly attaching to the
    // foreground thread input queue only when explicitly entering an input panel ensures reliable
    // keyboard focus without painting any non-client frame or violating FR-A03.
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let updated = compute_focusable_ex_style(
            current,
            focusable,
            cursor_inside_pill,
            layered_flag,
            no_activate_flag,
            transparent_flag,
        );
        if updated != current {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, updated);
        }

        if focusable {
            let _ = BringWindowToTop(hwnd);

            let fg_hwnd = GetForegroundWindow();
            let cur_tid = GetCurrentThreadId();
            let fg_tid = if !fg_hwnd.0.is_null() {
                GetWindowThreadProcessId(fg_hwnd, None)
            } else {
                0
            };

            let attached = fg_tid != 0
                && fg_tid != cur_tid
                && AttachThreadInput(cur_tid, fg_tid, true).as_bool();
            let _ = SetForegroundWindow(hwnd);
            let _ = SetFocus(Some(hwnd));
            if attached {
                let _ = AttachThreadInput(cur_tid, fg_tid, false);
            }
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn set_window_visible_no_activate(hwnd: HWND, visible: bool) -> Result<(), CoreError> {
    let cmd = if visible { SW_SHOWNOACTIVATE } else { SW_HIDE };
    // SAFETY: `hwnd` is the live island window handle. Using SW_SHOWNOACTIVATE on restore
    // guarantees non-stealing focus (FR-A03) when exiting fullscreen or unlocking session.
    unsafe {
        let _ = ShowWindow(hwnd, cmd);
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn get_window_rect_and_dpi(hwnd: HWND) -> Result<(i32, i32, f64), CoreError> {
    let mut rect = RECT::default();
    // SAFETY: `hwnd` is valid and `rect` is a valid stack-allocated out-parameter.
    unsafe { GetWindowRect(hwnd, &mut rect) }
        .map_err(|err| CoreError::Win32(format!("GetWindowRect failed: {err}")))?;
    let dpi_scale = query_dpi_scale(hwnd);
    Ok((rect.left, rect.top, dpi_scale))
}

#[cfg(target_os = "windows")]
pub fn get_window_physical_bounds(hwnd: HWND) -> Result<(i32, i32, i32, i32), CoreError> {
    let mut rect = RECT::default();
    // SAFETY: `hwnd` is the live island window handle and `rect` is a valid stack out-parameter.
    unsafe { GetWindowRect(hwnd, &mut rect) }
        .map_err(|err| CoreError::Win32(format!("GetWindowRect failed: {err}")))?;
    let width = (rect.right - rect.left).max(0);
    let height = (rect.bottom - rect.top).max(0);
    Ok((rect.left, rect.top, width, height))
}

#[cfg(target_os = "windows")]
pub fn set_exclude_from_capture(hwnd: HWND, exclude: bool) -> Result<(), CoreError> {
    let affinity = if exclude {
        WDA_EXCLUDEFROMCAPTURE
    } else {
        WDA_NONE
    };
    // SAFETY: `hwnd` is the live top-level island window handle owned by this process.
    // `SetWindowDisplayAffinity` with `WDA_EXCLUDEFROMCAPTURE` (Build >= 19041) excludes the
    // overlay from DXGI Desktop Duplication without affecting normal desktop presentation.
    unsafe { SetWindowDisplayAffinity(hwnd, affinity) }
        .map_err(|err| CoreError::Win32(format!("SetWindowDisplayAffinity failed: {err}")))
}

#[cfg(target_os = "windows")]
pub fn query_windows_build_number() -> u32 {
    type RtlGetVersionFn = unsafe extern "system" fn(*mut OSVERSIONINFOW) -> i32;

    // SAFETY: `ntdll.dll` is permanently loaded in every Win32 process. `RtlGetVersion` has
    // the exact `extern "system" fn(*mut OSVERSIONINFOW) -> NTSTATUS` ABI and writes only to
    // our stack-allocated `OSVERSIONINFOW` whose `dwOSVersionInfoSize` is initialized.
    unsafe {
        let Ok(ntdll) = GetModuleHandleW(w!("ntdll.dll")) else {
            return 0;
        };
        let Some(proc_addr) = GetProcAddress(ntdll, s!("RtlGetVersion")) else {
            return 0;
        };
        let rtl_get_version: RtlGetVersionFn = std::mem::transmute(proc_addr);
        let mut info = OSVERSIONINFOW {
            dwOSVersionInfoSize: size_of::<OSVERSIONINFOW>() as u32,
            ..Default::default()
        };
        let status = rtl_get_version(&mut info);
        if status == 0 {
            info.dwBuildNumber
        } else {
            0
        }
    }
}

#[cfg(target_os = "windows")]
pub fn get_cursor_pos() -> Result<(i32, i32), CoreError> {
    let mut point = POINT::default();
    // SAFETY: `point` is a valid stack-allocated out-parameter for GetCursorPos.
    unsafe { GetCursorPos(&mut point) }
        .map_err(|err| CoreError::Win32(format!("GetCursorPos failed: {err}")))?;
    Ok((point.x, point.y))
}

/// Repositions the Island HWND strictly horizontally along the top edge (`monitor_top`)
/// without resizing, changing z-order, or stealing foreground focus (`FEAT-3.7.3`).
/// Returns the final clamped & center-snapped logical `offset_x`.
#[cfg(target_os = "windows")]
pub fn move_island_top_edge_horizontal(
    hwnd: HWND,
    target_monitor_id: &str,
    requested_offset_logical_x: f64,
    visible_width_logical: f64,
) -> Result<f64, CoreError> {
    let req_offset = if requested_offset_logical_x.is_finite() {
        requested_offset_logical_x
    } else {
        0.0
    };
    let vis_logical = if visible_width_logical.is_finite() && visible_width_logical > 0.0 {
        visible_width_logical.clamp(60.0, ISLAND_WINDOW_LOGICAL_WIDTH)
    } else {
        280.0
    };

    let (mon_left, mon_top, mon_width, dpi_scale) =
        if let Ok(monitors) = enumerate_physical_monitors() {
            if let Some(target) = resolve_target_monitor(&monitors, target_monitor_id) {
                let scale = if target.info.dpi_scale.is_finite() && target.info.dpi_scale > 0.0 {
                    target.info.dpi_scale
                } else {
                    1.0
                };
                (target.left, target.top, target.info.width_px as i32, scale)
            } else {
                query_monitor_rect_and_dpi(hwnd)?
            }
        } else {
            query_monitor_rect_and_dpi(hwnd)?
        };

    let phys_win_w = (ISLAND_WINDOW_LOGICAL_WIDTH * dpi_scale).round() as i32;
    let phys_vis_w = (vis_logical * dpi_scale).round() as i32;
    let phys_req_offset = (req_offset * dpi_scale).round() as i32;
    let phys_snap = (f64::from(TOP_EDGE_SNAP_THRESHOLD_LOGICAL_PX) * dpi_scale).round() as i32;

    let (clamped_x, locked_y, applied_phys_offset) = compute_top_edge_window_origin(
        mon_left,
        mon_top,
        mon_width,
        phys_win_w,
        phys_vis_w,
        phys_req_offset,
        phys_snap,
    );

    // SAFETY: `hwnd` is the live Island window handle. `SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE`
    // slides the window strictly horizontally along `locked_y == monitor_top` without altering size,
    // z-order, frameless style, or stealing foreground focus.
    unsafe {
        SetWindowPos(
            hwnd,
            None,
            clamped_x,
            locked_y,
            0,
            0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
        )
    }
    .map_err(|err| CoreError::Win32(format!("SetWindowPos horizontal move failed: {err}")))?;

    let applied_logical = if applied_phys_offset == 0 {
        0.0
    } else {
        (f64::from(applied_phys_offset) / dpi_scale).round()
    };
    set_active_top_edge_offset_x(applied_logical);
    Ok(applied_logical)
}

#[cfg(target_os = "windows")]
fn query_monitor_rect_and_dpi(hwnd: HWND) -> Result<(i32, i32, i32, f64), CoreError> {
    let dpi_scale = query_dpi_scale(hwnd);
    let mut monitor_info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    // SAFETY: `hwnd` is valid and `monitor_info` has `cbSize` initialized before calling `GetMonitorInfoW`.
    let ok = unsafe {
        let hmonitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY);
        GetMonitorInfoW(hmonitor, &mut monitor_info).as_bool()
    };
    if !ok {
        return Err(CoreError::Win32(
            "GetMonitorInfoW failed during top-edge horizontal move".to_owned(),
        ));
    }
    let rect = monitor_info.rcMonitor;
    Ok((rect.left, rect.top, rect.right - rect.left, dpi_scale))
}

#[cfg(target_os = "windows")]
fn query_dpi_scale(hwnd: HWND) -> f64 {
    // SAFETY: `GetDpiForWindow` safely returns 0 if the handle is invalid, which we guard below.
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if dpi == 0 {
        1.0
    } else {
        f64::from(dpi) / 96.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn centers_window_across_standard_and_hidpi_scales() {
        // 1920x1080 @ 100% DPI
        let (x100, y100, w100, h100) = compute_centered_top_origin(0, 0, 1920, 1.0, 8);
        assert_eq!((w100, h100), (600, 360));
        assert_eq!((x100, y100), (660, 8));

        // 1920x1080 @ 125% DPI
        let (x125, y125, w125, h125) = compute_centered_top_origin(0, 0, 1920, 1.25, 8);
        assert_eq!((w125, h125), (750, 450));
        assert_eq!((x125, y125), (585, 10));

        // 2560x1440 @ 150% DPI
        let (x150, y150, w150, h150) = compute_centered_top_origin(0, 0, 2560, 1.5, 8);
        assert_eq!((w150, h150), (900, 540));
        assert_eq!((x150, y150), (830, 12));

        // 3840x2160 @ 200% DPI
        let (x200, y200, w200, h200) = compute_centered_top_origin(0, 0, 3840, 2.0, 8);
        assert_eq!((w200, h200), (1200, 720));
        assert_eq!((x200, y200), (1320, 16));
    }

    #[test]
    fn centers_window_with_negative_secondary_monitor_origin() {
        let (x, y, w, h) = compute_centered_top_origin(-1920, -100, 1920, 1.0, 8);
        assert_eq!((w, h), (600, 360));
        assert_eq!((x, y), (-1260, -92));
    }

    #[test]
    fn centers_window_across_heterogeneous_multi_monitor_dpi_topology() {
        // Primary 1920x1080 @ 100% (x = 0)
        assert_eq!(
            compute_centered_top_origin(0, 0, 1920, 1.0, 8),
            (660, 8, 600, 360)
        );
        // Right 4K 3840x2160 @ 150% (x = 1920, y = 0)
        assert_eq!(
            compute_centered_top_origin(1920, 0, 3840, 1.5, 8),
            (1920 + (3840 - 900) / 2, 12, 900, 540)
        );
        // Left QHD 2560x1440 @ 125% (x = -2560, y = -180)
        assert_eq!(
            compute_centered_top_origin(-2560, -180, 2560, 1.25, 8),
            (-2560 + (2560 - 750) / 2, -170, 750, 450)
        );
    }

    #[test]
    fn wda_exclude_build_gate_enforces_19041_minimum() {
        assert!(!supports_wda_exclude_from_capture(0));
        assert!(!supports_wda_exclude_from_capture(18363));
        assert!(!supports_wda_exclude_from_capture(19040));
        assert!(supports_wda_exclude_from_capture(19041));
        assert!(supports_wda_exclude_from_capture(22631));
        assert!(supports_wda_exclude_from_capture(26100));
    }

    #[test]
    fn top_edge_window_origin_clamps_snaps_and_locks_y_across_dpi_scales() {
        // 100% DPI (1920x1080, window=600, visible=280, snap=12)
        // Center snap within +-12px
        let (x_snap_pos, y_snap_pos, off_snap_pos) =
            compute_top_edge_window_origin(0, 0, 1920, 600, 280, 12, 12);
        assert_eq!((x_snap_pos, y_snap_pos, off_snap_pos), (660, 0, 0));

        let (x_snap_neg, y_snap_neg, off_snap_neg) =
            compute_top_edge_window_origin(0, 0, 1920, 600, 280, -11, 12);
        assert_eq!((x_snap_neg, y_snap_neg, off_snap_neg), (660, 0, 0));

        // Beyond snap threshold moves horizontally while locking Y == monitor_top
        let (x_mid, y_mid, off_mid) = compute_top_edge_window_origin(0, 0, 1920, 600, 280, 140, 12);
        assert_eq!((x_mid, y_mid, off_mid), (800, 0, 140));

        // Left-edge clamp ensures visible_left >= monitor_left + 8
        let (x_left, y_left, _) = compute_top_edge_window_origin(0, 0, 1920, 600, 280, -5000, 12);
        assert_eq!(y_left, 0);
        let vis_left = x_left + (600 - 280) / 2;
        assert_eq!(vis_left, 8);

        // Right-edge clamp ensures visible_right <= monitor_left + monitor_width - 8
        let (x_right, y_right, _) = compute_top_edge_window_origin(0, 0, 1920, 600, 280, 5000, 12);
        assert_eq!(y_right, 0);
        let vis_right = x_right + (600 - 280) / 2 + 280;
        assert_eq!(vis_right, 1920 - 8);

        // 150% DPI (2560x1440, window=900, visible=420, snap=18, monitor_top=-120)
        let (x150_l, y150_l, _) =
            compute_top_edge_window_origin(-2560, -120, 2560, 900, 420, -9000, 18);
        assert_eq!(y150_l, -120);
        assert_eq!(x150_l + (900 - 420) / 2, -2560 + 12);

        let (x150_r, y150_r, _) =
            compute_top_edge_window_origin(-2560, -120, 2560, 900, 420, 9000, 18);
        assert_eq!(y150_r, -120);
        assert_eq!(x150_r + (900 - 420) / 2 + 420, -12);

        // 200% DPI (3840x2160, window=1200, visible=560, snap=24, monitor_top=40)
        let (x200_snap, y200_snap, off200_snap) =
            compute_top_edge_window_origin(1920, 40, 3840, 1200, 560, -24, 24);
        assert_eq!((x200_snap, y200_snap, off200_snap), (1920 + 1320, 40, 0));

        let (x200_r, y200_r, _) =
            compute_top_edge_window_origin(1920, 40, 3840, 1200, 560, 10_000, 24);
        assert_eq!(y200_r, 40);
        assert_eq!(x200_r + (1200 - 560) / 2 + 560, 1920 + 3840 - 16);
    }
}
