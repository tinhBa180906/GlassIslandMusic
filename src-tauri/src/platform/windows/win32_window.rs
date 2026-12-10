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
#[cfg(target_os = "windows")]
use crate::platform::windows::taskbar::{
    compute_island_anchor_origin, compute_island_window_origin, IslandAnchorConfig, IslandPosition,
    RectI32,
};

pub const ISLAND_WINDOW_LOGICAL_WIDTH: f64 = 600.0;
pub const ISLAND_WINDOW_LOGICAL_HEIGHT: f64 = 360.0;
pub const DEFAULT_TOP_MARGIN_PX: i32 = 8;
/// Minimum Windows 10 Build (2004 / 20H1) that supports `WDA_EXCLUDEFROMCAPTURE` (`RSK-04`).
pub const MIN_WDA_EXCLUDE_BUILD: u32 = 19041;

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

#[cfg(target_os = "windows")]
pub fn hwnd_from_raw(hwnd_raw: isize) -> HWND {
    HWND(hwnd_raw as *mut std::ffi::c_void)
}

#[cfg(target_os = "windows")]
pub fn configure_island_window(hwnd: HWND, top_margin_px: i32) -> Result<(), CoreError> {
    configure_island_window_for_monitor(hwnd, "PRIMARY", top_margin_px).map(|_| ())
}

#[cfg(target_os = "windows")]
pub fn configure_island_window_with_anchor(
    hwnd: HWND,
    target_monitor_id: &str,
    top_margin_px: i32,
    anchor: IslandAnchorConfig,
) -> Result<String, CoreError> {
    let _ = install_frameless_nc_subclass(hwnd);

    if let Ok(monitors) = enumerate_physical_monitors() {
        if let Some(target) = resolve_target_monitor(&monitors, target_monitor_id) {
            let scale = if target.info.dpi_scale.is_finite() && target.info.dpi_scale > 0.0 {
                target.info.dpi_scale
            } else {
                1.0
            };
            let phys_w = (ISLAND_WINDOW_LOGICAL_WIDTH * scale).round() as i32;
            let phys_h = (ISLAND_WINDOW_LOGICAL_HEIGHT * scale).round() as i32;
            let top_margin_phys = (f64::from(top_margin_px) * scale).round() as i32;
            let mon_rect = RectI32 {
                left: target.left,
                top: target.top,
                right: target.left + target.info.width_px as i32,
                bottom: target.top + target.info.height_px as i32,
            };
            let (phys_x, phys_y) =
                compute_island_anchor_origin(mon_rect, phys_w, phys_h, anchor, top_margin_phys);
            // SAFETY: `hwnd` is valid; `SWP_NOACTIVATE` repositions smoothly without stealing focus.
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
    Ok(target_monitor_id.to_owned())
}

#[cfg(target_os = "windows")]
pub fn configure_island_window_for_monitor(
    hwnd: HWND,
    target_monitor_id: &str,
    top_margin_px: i32,
) -> Result<String, CoreError> {
    configure_island_window_with_placement(
        hwnd,
        target_monitor_id,
        top_margin_px,
        IslandPosition::TopCenter,
        0.0,
    )
}

#[cfg(target_os = "windows")]
pub fn configure_island_window_with_placement(
    hwnd: HWND,
    target_monitor_id: &str,
    top_margin_px: i32,
    position: IslandPosition,
    horizontal_offset_logical_px: f64,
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
            let scale = if target.info.dpi_scale.is_finite() && target.info.dpi_scale > 0.0 {
                target.info.dpi_scale
            } else {
                1.0
            };
            let phys_w = (ISLAND_WINDOW_LOGICAL_WIDTH * scale).round() as i32;
            let phys_h = (ISLAND_WINDOW_LOGICAL_HEIGHT * scale).round() as i32;
            let offset_phys = (horizontal_offset_logical_px * scale).round() as i32;
            let top_margin_phys = (f64::from(top_margin_px) * scale).round() as i32;
            let mon_rect = RectI32 {
                left: target.left,
                top: target.top,
                right: target.left + target.info.width_px as i32,
                bottom: target.top + target.info.height_px as i32,
            };
            let (phys_x, phys_y) = compute_island_window_origin(
                mon_rect,
                phys_w,
                phys_h,
                position,
                offset_phys,
                top_margin_phys,
            );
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

#[cfg(target_os = "windows")]
pub(crate) fn query_dpi_scale(hwnd: HWND) -> f64 {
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
}
