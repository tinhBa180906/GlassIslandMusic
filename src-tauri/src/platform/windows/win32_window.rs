#[cfg(target_os = "windows")]
use std::mem::size_of;

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{HWND, POINT, RECT};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
};
#[cfg(target_os = "windows")]
use windows::Win32::UI::HiDpi::GetDpiForWindow;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetWindowLongPtrW, GetWindowRect, SetForegroundWindow, SetWindowLongPtrW,
    SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SW_HIDE,
    SW_SHOWNOACTIVATE, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    WS_EX_TRANSPARENT,
};

#[cfg(target_os = "windows")]
use crate::core::CoreError;

pub const ISLAND_WINDOW_LOGICAL_WIDTH: f64 = 560.0;
pub const ISLAND_WINDOW_LOGICAL_HEIGHT: f64 = 280.0;
pub const DEFAULT_TOP_MARGIN_PX: i32 = 8;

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
    let required_ex_styles = (WS_EX_LAYERED.0
        | WS_EX_TRANSPARENT.0
        | WS_EX_NOACTIVATE.0
        | WS_EX_TOOLWINDOW.0
        | WS_EX_TOPMOST.0) as isize;

    // SAFETY: `hwnd` is a valid live Tauri window handle obtained on the UI setup thread.
    // Reading and updating GWL_EXSTYLE with standard Win32 extended styles is thread-safe.
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let updated = current | required_ex_styles;
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, updated);
    }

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
    .map_err(|err| CoreError::Win32(format!("SetWindowPos failed: {err}")))
}

#[cfg(target_os = "windows")]
pub fn set_click_through(hwnd: HWND, click_through: bool) -> Result<(), CoreError> {
    let transparent_flag = WS_EX_TRANSPARENT.0 as isize;
    // SAFETY: `hwnd` is the live island window handle; toggling WS_EX_TRANSPARENT is a standard
    // Win32 extended-style update with no pointer aliasing or lifetime hazards.
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let updated = if click_through {
            current | transparent_flag
        } else {
            current & !transparent_flag
        };
        if updated != current {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, updated);
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn set_focusable(hwnd: HWND, focusable: bool) -> Result<(), CoreError> {
    let no_activate_flag = WS_EX_NOACTIVATE.0 as isize;
    // SAFETY: `hwnd` is the live island window handle. Toggling WS_EX_NOACTIVATE and calling
    // SetForegroundWindow only when explicitly entering Quick Search obeys FR-A03.
    unsafe {
        let current = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let updated = if focusable {
            current & !no_activate_flag
        } else {
            current | no_activate_flag
        };
        if updated != current {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, updated);
        }
        if focusable {
            let _ = SetForegroundWindow(hwnd);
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
pub fn get_cursor_pos() -> Result<(i32, i32), CoreError> {
    let mut point = POINT::default();
    // SAFETY: `point` is a valid stack-allocated out-parameter for GetCursorPos.
    unsafe { GetCursorPos(&mut point) }
        .map_err(|err| CoreError::Win32(format!("GetCursorPos failed: {err}")))?;
    Ok((point.x, point.y))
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
        assert_eq!((w100, h100), (560, 280));
        assert_eq!((x100, y100), (680, 8));

        // 1920x1080 @ 125% DPI
        let (x125, y125, w125, h125) = compute_centered_top_origin(0, 0, 1920, 1.25, 8);
        assert_eq!((w125, h125), (700, 350));
        assert_eq!((x125, y125), (610, 10));

        // 2560x1440 @ 150% DPI
        let (x150, y150, w150, h150) = compute_centered_top_origin(0, 0, 2560, 1.5, 8);
        assert_eq!((w150, h150), (840, 420));
        assert_eq!((x150, y150), (860, 12));

        // 3840x2160 @ 200% DPI
        let (x200, y200, w200, h200) = compute_centered_top_origin(0, 0, 3840, 2.0, 8);
        assert_eq!((w200, h200), (1120, 560));
        assert_eq!((x200, y200), (1360, 16));
    }

    #[test]
    fn centers_window_with_negative_secondary_monitor_origin() {
        let (x, y, w, h) = compute_centered_top_origin(-1920, -100, 1920, 1.0, 8);
        assert_eq!((w, h), (560, 280));
        assert_eq!((x, y), (-1240, -92));
    }
}
