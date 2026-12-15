//! Multi-Monitor enumeration and Per-Monitor DPI v2 target resolution (`FR-A06`).

use crate::core::MonitorInfo;

/// Internal physical monitor descriptor combining `MonitorInfo` with virtual-desktop bounds.
#[derive(Debug, Clone, PartialEq)]
pub struct PhysicalMonitorDescriptor {
    pub info: MonitorInfo,
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub dpi_x: u32,
}

pub const MONITOR_FOLLOW_DWELL_MS: u64 = 350;

/// Pure dwell-hysteresis state machine for `follow_cursor` multi-monitor routing (`FEAT-3.9.0`).
/// Prevents rapid jitter when the mouse brushes across a monitor seam by requiring the cursor
/// to remain on a candidate monitor for at least `dwell_ms` before committing a switch.
#[derive(Debug, Clone)]
pub struct MonitorFollowTracker {
    current_monitor_id: String,
    pending_monitor_id: Option<String>,
    pending_since_ms: u64,
    dwell_ms: u64,
}

impl MonitorFollowTracker {
    pub fn new(initial_monitor_id: String, dwell_ms: u64) -> Self {
        Self {
            current_monitor_id: initial_monitor_id,
            pending_monitor_id: None,
            pending_since_ms: 0,
            dwell_ms,
        }
    }

    pub fn set_current(&mut self, monitor_id: String) {
        self.current_monitor_id = monitor_id;
        self.pending_monitor_id = None;
        self.pending_since_ms = 0;
    }

    /// Evaluates cursor monitor at `now_ms`. Returns `Some(new_monitor_id)` only when the
    /// cursor has stayed on a different monitor for `>= dwell_ms`.
    pub fn observe(&mut self, cursor_monitor_id: &str, now_ms: u64) -> Option<String> {
        let trimmed = cursor_monitor_id.trim();
        if trimmed.is_empty() || trimmed.eq_ignore_ascii_case(&self.current_monitor_id) {
            self.pending_monitor_id = None;
            return None;
        }

        match &self.pending_monitor_id {
            Some(pending) if pending.eq_ignore_ascii_case(trimmed) => {
                if now_ms.saturating_sub(self.pending_since_ms) >= self.dwell_ms {
                    let committed = trimmed.to_owned();
                    self.current_monitor_id = committed.clone();
                    self.pending_monitor_id = None;
                    return Some(committed);
                }
                None
            }
            _ => {
                self.pending_monitor_id = Some(trimmed.to_owned());
                self.pending_since_ms = now_ms;
                None
            }
        }
    }
}

/// Resolves a saved `target_monitor_id` against the currently connected monitors.
///
/// - Empty or `"PRIMARY"` (case-insensitive) selects the primary monitor (or index 0).
/// - Otherwise matches `monitor_id` case-insensitively.
/// - If the target monitor was unplugged/disconnected, falls back gracefully to the primary monitor.
pub fn resolve_target_monitor<'a>(
    monitors: &'a [PhysicalMonitorDescriptor],
    target_monitor_id: &str,
) -> Option<&'a PhysicalMonitorDescriptor> {
    if monitors.is_empty() {
        return None;
    }

    let trimmed = target_monitor_id.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("PRIMARY") {
        return monitors
            .iter()
            .find(|m| m.info.is_primary)
            .or_else(|| monitors.first());
    }

    monitors
        .iter()
        .find(|m| m.info.monitor_id.eq_ignore_ascii_case(trimmed))
        .or_else(|| monitors.iter().find(|m| m.info.is_primary))
        .or_else(|| monitors.first())
}

#[cfg(target_os = "windows")]
mod win32_monitors {
    use std::mem::size_of;

    use windows::core::BOOL;
    use windows::Win32::Foundation::{LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows::Win32::UI::WindowsAndMessaging::MONITORINFOF_PRIMARY;

    use super::PhysicalMonitorDescriptor;
    use crate::core::{CoreError, MonitorInfo};

    struct EnumContext {
        monitors: Vec<PhysicalMonitorDescriptor>,
    }

    // SAFETY: Win32 `MONITORENUMPROC` callback invoked synchronously on the calling thread
    // during `EnumDisplayMonitors`. `lparam` points to our stack-owned `EnumContext`.
    unsafe extern "system" fn enum_monitor_proc(
        hmonitor: HMONITOR,
        _hdc: HDC,
        _rect: *mut RECT,
        lparam: LPARAM,
    ) -> BOOL {
        if lparam.0 == 0 {
            return BOOL(1);
        }
        // SAFETY: `lparam` was created from `&mut ctx as *mut EnumContext` in `enumerate_physical_monitors`.
        let ctx = unsafe { &mut *(lparam.0 as *mut EnumContext) };

        let mut info_ex = MONITORINFOEXW::default();
        info_ex.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;

        // SAFETY: `info_ex` is stack-allocated with `cbSize` set to `size_of::<MONITORINFOEXW>()`.
        let ok =
            unsafe { GetMonitorInfoW(hmonitor, (&mut info_ex.monitorInfo) as *mut _).as_bool() };
        if !ok {
            return BOOL(1);
        }

        let r = info_ex.monitorInfo.rcMonitor;
        let width_px = (r.right - r.left).max(0) as u32;
        let height_px = (r.bottom - r.top).max(0) as u32;
        let is_primary = (info_ex.monitorInfo.dwFlags & MONITORINFOF_PRIMARY) != 0;

        let nul_pos = info_ex
            .szDevice
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(info_ex.szDevice.len());
        let device_id = String::from_utf16_lossy(&info_ex.szDevice[..nul_pos])
            .trim()
            .to_owned();
        let monitor_id = if device_id.is_empty() {
            format!("DISPLAY_{}", ctx.monitors.len() + 1)
        } else {
            device_id
        };

        let mut dpi_x: u32 = 96;
        let mut dpi_y: u32 = 96;
        // SAFETY: `hmonitor` is valid during `EnumDisplayMonitors` and `dpi_x`/`dpi_y` are stack out-params.
        if unsafe { GetDpiForMonitor(hmonitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) }.is_err()
            || dpi_x == 0
        {
            dpi_x = 96;
        }
        let dpi_scale = f64::from(dpi_x) / 96.0;

        let display_num = ctx.monitors.len() + 1;
        let name = if is_primary {
            format!("Display {display_num} (Primary)")
        } else {
            format!("Display {display_num}")
        };

        ctx.monitors.push(PhysicalMonitorDescriptor {
            info: MonitorInfo {
                monitor_id,
                name,
                width_px,
                height_px,
                dpi_scale,
                is_primary,
            },
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            dpi_x,
        });

        BOOL(1)
    }

    /// Enumerates all connected physical displays with their Per-Monitor DPI v2 scale factors.
    pub fn enumerate_physical_monitors() -> Result<Vec<PhysicalMonitorDescriptor>, CoreError> {
        let mut ctx = EnumContext {
            monitors: Vec::new(),
        };
        let ctx_ptr = (&mut ctx as *mut EnumContext) as isize;

        // SAFETY: `EnumDisplayMonitors` invokes `enum_monitor_proc` synchronously on this thread
        // before returning, so `ctx_ptr` remains valid for the entire duration of the call.
        let ok = unsafe {
            EnumDisplayMonitors(None, None, Some(enum_monitor_proc), LPARAM(ctx_ptr)).as_bool()
        };

        if !ok && ctx.monitors.is_empty() {
            return Err(CoreError::Win32(
                "EnumDisplayMonitors failed to enumerate connected displays".to_owned(),
            ));
        }

        // Sort Primary first, then left-to-right, top-to-bottom; assign clean sequential labels.
        ctx.monitors.sort_by(|a, b| {
            b.info
                .is_primary
                .cmp(&a.info.is_primary)
                .then(a.left.cmp(&b.left))
                .then(a.top.cmp(&b.top))
        });

        for (idx, m) in ctx.monitors.iter_mut().enumerate() {
            m.info.name = if m.info.is_primary {
                format!("Display {} (Primary)", idx + 1)
            } else {
                format!("Display {}", idx + 1)
            };
        }

        Ok(ctx.monitors)
    }

    /// Returns the `monitor_id` of the monitor currently containing the mouse cursor.
    pub fn get_cursor_monitor_id() -> Option<String> {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTONEAREST};
        use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

        let mut pt = POINT::default();
        // SAFETY: `GetCursorPos`, `MonitorFromPoint`, and `GetMonitorInfoW` are read-only
        // Win32 queries operating on stack-allocated POD structs.
        unsafe {
            if GetCursorPos(&mut pt).is_err() {
                return None;
            }
            let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
            let mut info_ex = MONITORINFOEXW::default();
            info_ex.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
            if !GetMonitorInfoW(hmon, (&mut info_ex.monitorInfo) as *mut _).as_bool() {
                return None;
            }
            let nul_pos = info_ex
                .szDevice
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(info_ex.szDevice.len());
            let device_id = String::from_utf16_lossy(&info_ex.szDevice[..nul_pos])
                .trim()
                .to_owned();
            if device_id.is_empty() {
                None
            } else {
                Some(device_id)
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub use win32_monitors::{enumerate_physical_monitors, get_cursor_monitor_id};

#[cfg(test)]
mod tests {
    use super::*;

    fn mock_monitor(
        id: &str,
        left: i32,
        top: i32,
        w: u32,
        h: u32,
        dpi_x: u32,
        is_primary: bool,
    ) -> PhysicalMonitorDescriptor {
        PhysicalMonitorDescriptor {
            info: MonitorInfo {
                monitor_id: id.to_owned(),
                name: id.to_owned(),
                width_px: w,
                height_px: h,
                dpi_scale: f64::from(dpi_x) / 96.0,
                is_primary,
            },
            left,
            top,
            right: left + w as i32,
            bottom: top + h as i32,
            dpi_x,
        }
    }

    #[test]
    fn resolve_target_monitor_selects_primary_secondary_and_falls_back_on_disconnect() {
        let monitors = vec![
            mock_monitor(r"\\.\DISPLAY1", 0, 0, 1920, 1080, 96, true),
            mock_monitor(r"\\.\DISPLAY2", 1920, 0, 3840, 2160, 144, false),
            mock_monitor(r"\\.\DISPLAY3", -2560, -180, 2560, 1440, 120, false),
        ];

        assert_eq!(
            resolve_target_monitor(&monitors, "PRIMARY")
                .expect("primary")
                .info
                .monitor_id,
            r"\\.\DISPLAY1"
        );
        assert_eq!(
            resolve_target_monitor(&monitors, "")
                .expect("empty -> primary")
                .info
                .monitor_id,
            r"\\.\DISPLAY1"
        );
        assert_eq!(
            resolve_target_monitor(&monitors, r"\\.\DISPLAY2")
                .expect("secondary exact")
                .info
                .monitor_id,
            r"\\.\DISPLAY2"
        );
        assert_eq!(
            resolve_target_monitor(&monitors, r"\\.\display3")
                .expect("case-insensitive")
                .info
                .monitor_id,
            r"\\.\DISPLAY3"
        );
        // Unplugged monitor ID falls back cleanly to Primary
        assert_eq!(
            resolve_target_monitor(&monitors, r"\\.\DISPLAY99")
                .expect("fallback primary")
                .info
                .monitor_id,
            r"\\.\DISPLAY1"
        );
        // Empty monitor list returns None safely
        assert!(resolve_target_monitor(&[], "PRIMARY").is_none());
    }

    #[test]
    fn monitor_follow_tracker_enforces_350ms_dwell_hysteresis() {
        let mut tracker =
            MonitorFollowTracker::new(r"\\.\DISPLAY1".to_owned(), MONITOR_FOLLOW_DWELL_MS);

        // Same monitor -> no switch
        assert_eq!(tracker.observe(r"\\.\DISPLAY1", 1000), None);

        // First sighting on DISPLAY2 starts dwell timer (no immediate switch)
        assert_eq!(tracker.observe(r"\\.\DISPLAY2", 1100), None);
        assert_eq!(tracker.observe(r"\\.\DISPLAY2", 1300), None);

        // Brief return to DISPLAY1 cancels pending switch
        assert_eq!(tracker.observe(r"\\.\DISPLAY1", 1400), None);

        // Sustained dwell >= 350ms on DISPLAY2 commits switch
        assert_eq!(tracker.observe(r"\\.\DISPLAY2", 1500), None);
        assert_eq!(tracker.observe(r"\\.\DISPLAY2", 1849), None);
        assert_eq!(
            tracker.observe(r"\\.\DISPLAY2", 1850),
            Some(r"\\.\DISPLAY2".to_owned())
        );
        // Subsequent ticks on DISPLAY2 do not re-trigger
        assert_eq!(tracker.observe(r"\\.\DISPLAY2", 2500), None);
    }
}
