//! Native Win32 Taskbar geometry detection, Auto-Hide Taskbar monitor, and multi-position
//! Island window placement (`FEAT-3.8.0`). Zero external crates.

use std::sync::{Arc, RwLock};

use serde::Serialize;

#[cfg(target_os = "windows")]
use std::mem::size_of;
#[cfg(target_os = "windows")]
use std::time::Duration;
#[cfg(target_os = "windows")]
use tauri::{AppHandle, Emitter};
#[cfg(target_os = "windows")]
use tokio_util::sync::CancellationToken;
#[cfg(target_os = "windows")]
use tracing::warn;
#[cfg(target_os = "windows")]
use windows::core::w;
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::POINT;
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{HWND, RECT};
#[cfg(target_os = "windows")]
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    MONITOR_DEFAULTTOPRIMARY,
};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Shell::{SHAppBarMessage, ABM_GETSTATE, ABS_AUTOHIDE, APPBARDATA};
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, GetCursorPos, GetWindowRect, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE,
};

#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{hwnd_from_raw, query_dpi_scale};

pub const EVENT_TASKBAR_STATE: &str = "taskbar:state";
pub const MIN_HORIZONTAL_OFFSET_PX: f64 = -240.0;
pub const MAX_HORIZONTAL_OFFSET_PX: f64 = 240.0;
const DEFAULT_TASKBAR_THICKNESS_LOGICAL: f64 = 48.0;
const MIN_TASKBAR_THICKNESS_LOGICAL: f64 = 32.0;
const MAX_TASKBAR_THICKNESS_LOGICAL: f64 = 96.0;
const AUTO_HIDE_REVEALED_THRESHOLD_PHYS: i32 = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RectI32 {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum IslandPosition {
    #[default]
    TopCenter,
    TopLeft,
    TopRight,
    TaskbarLeft,
    TaskbarRight,
}

impl IslandPosition {
    pub fn parse(raw: &str) -> Self {
        match raw.trim().trim_matches('"').to_ascii_lowercase().as_str() {
            "top_left" => Self::TopLeft,
            "top_right" => Self::TopRight,
            "taskbar_left" => Self::TaskbarLeft,
            "taskbar_right" => Self::TaskbarRight,
            _ => Self::TopCenter,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::TopCenter => "top_center",
            Self::TopLeft => "top_left",
            Self::TopRight => "top_right",
            Self::TaskbarLeft => "taskbar_left",
            Self::TaskbarRight => "taskbar_right",
        }
    }

    pub fn is_bottom(self) -> bool {
        matches!(self, Self::TaskbarLeft | Self::TaskbarRight)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TaskbarState {
    pub is_auto_hide: bool,
    pub is_revealed: bool,
    pub edge: String,
    pub thickness_logical: f64,
}

impl Default for TaskbarState {
    fn default() -> Self {
        Self {
            is_auto_hide: false,
            is_revealed: true,
            edge: "bottom".to_owned(),
            thickness_logical: DEFAULT_TASKBAR_THICKNESS_LOGICAL,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum DockEdge {
    #[default]
    Top,
    Bottom,
    Left,
    Right,
}

impl DockEdge {
    pub fn parse(raw: &str) -> Self {
        match raw.trim().trim_matches('"').to_ascii_lowercase().as_str() {
            "bottom" => Self::Bottom,
            "left" => Self::Left,
            "right" => Self::Right,
            _ => Self::Top,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Top => "top",
            Self::Bottom => "bottom",
            Self::Left => "left",
            Self::Right => "right",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct IslandAnchorConfig {
    pub dock_edge: DockEdge,
    pub edge_offset_ratio: f64,
    pub is_floating_free: bool,
    pub x_ratio: f64,
    pub y_ratio: f64,
}

impl Default for IslandAnchorConfig {
    fn default() -> Self {
        Self {
            dock_edge: DockEdge::Top,
            edge_offset_ratio: 0.5,
            is_floating_free: false,
            x_ratio: 0.5,
            y_ratio: 0.04,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct CursorAndMonitorGeometry {
    pub cursor_x: i32,
    pub cursor_y: i32,
    pub monitor_left: i32,
    pub monitor_top: i32,
    pub monitor_right: i32,
    pub monitor_bottom: i32,
    pub dpi_scale: f64,
}

pub fn clamp_ratio(value: f64, min: f64, max: f64) -> f64 {
    if !value.is_finite() {
        return 0.5;
    }
    value.clamp(min, max)
}

/// Pure 4-edge & free-floating physical window origin calculator (`FEAT-3.9.0`),
/// strictly clamped inside `monitor_rect` across any DPI (`100%`–`200%`).
pub fn compute_island_anchor_origin(
    monitor_rect: RectI32,
    envelope_w_phys: i32,
    envelope_h_phys: i32,
    anchor: IslandAnchorConfig,
    top_margin_phys: i32,
) -> (i32, i32) {
    let mon_w = (monitor_rect.right - monitor_rect.left).max(envelope_w_phys);
    let mon_h = (monitor_rect.bottom - monitor_rect.top).max(envelope_h_phys);
    let ratio = clamp_ratio(anchor.edge_offset_ratio, 0.0, 1.0);

    let (raw_x, raw_y) = if anchor.is_floating_free {
        let xr = clamp_ratio(anchor.x_ratio, 0.0, 1.0);
        let yr = clamp_ratio(anchor.y_ratio, 0.0, 1.0);
        let cx = monitor_rect.left + (f64::from(mon_w) * xr).round() as i32;
        let cy = monitor_rect.top + (f64::from(mon_h) * yr).round() as i32;
        (cx - envelope_w_phys / 2, cy - envelope_h_phys / 2)
    } else {
        match anchor.dock_edge {
            DockEdge::Top => {
                let x =
                    monitor_rect.left + (f64::from(mon_w - envelope_w_phys) * ratio).round() as i32;
                let y = monitor_rect.top + top_margin_phys.max(0);
                (x, y)
            }
            DockEdge::Bottom => {
                let x =
                    monitor_rect.left + (f64::from(mon_w - envelope_w_phys) * ratio).round() as i32;
                let y = monitor_rect.bottom - envelope_h_phys;
                (x, y)
            }
            DockEdge::Left => {
                let x = monitor_rect.left;
                let y =
                    monitor_rect.top + (f64::from(mon_h - envelope_h_phys) * ratio).round() as i32;
                (x, y)
            }
            DockEdge::Right => {
                let x = monitor_rect.right - envelope_w_phys;
                let y =
                    monitor_rect.top + (f64::from(mon_h - envelope_h_phys) * ratio).round() as i32;
                (x, y)
            }
        }
    };

    let max_x = (monitor_rect.right - envelope_w_phys).max(monitor_rect.left);
    let max_y = (monitor_rect.bottom - envelope_h_phys).max(monitor_rect.top);
    (
        raw_x.clamp(monitor_rect.left, max_x),
        raw_y.clamp(monitor_rect.top, max_y),
    )
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct IslandPlacementConfig {
    pub position: IslandPosition,
    pub horizontal_offset_px: f64,
    pub anchor: Option<IslandAnchorConfig>,
}

impl Default for IslandPlacementConfig {
    fn default() -> Self {
        Self {
            position: IslandPosition::TopCenter,
            horizontal_offset_px: 0.0,
            anchor: None,
        }
    }
}

impl IslandPlacementConfig {
    pub fn is_bottom(&self) -> bool {
        if let Some(a) = self.anchor {
            a.dock_edge == DockEdge::Bottom
        } else {
            self.position.is_bottom()
        }
    }
}

pub fn clamp_horizontal_offset(offset_px: f64) -> f64 {
    if !offset_px.is_finite() {
        return 0.0;
    }
    offset_px.clamp(MIN_HORIZONTAL_OFFSET_PX, MAX_HORIZONTAL_OFFSET_PX)
}

/// Pure classifier determining whether the Windows Taskbar is Auto-Hide, currently revealed,
/// which monitor edge it occupies, and its logical thickness.
pub fn classify_taskbar_state(
    monitor_rect: RectI32,
    work_rect: RectI32,
    taskbar_rect: Option<RectI32>,
    dpi_scale: f64,
) -> TaskbarState {
    let scale = if dpi_scale.is_finite() && dpi_scale > 0.0 {
        dpi_scale
    } else {
        1.0
    };

    let Some(tb) = taskbar_rect else {
        return TaskbarState::default();
    };

    let tb_w = (tb.right - tb.left).max(0);
    let tb_h = (tb.bottom - tb.top).max(0);
    let mon_w = (monitor_rect.right - monitor_rect.left).max(1);
    let mon_h = (monitor_rect.bottom - monitor_rect.top).max(1);

    let edge = if tb_w >= tb_h {
        let mid_y = (tb.top + tb.bottom) / 2;
        if mid_y < monitor_rect.top + mon_h / 2 {
            "top"
        } else {
            "bottom"
        }
    } else {
        let mid_x = (tb.left + tb.right) / 2;
        if mid_x < monitor_rect.left + mon_w / 2 {
            "left"
        } else {
            "right"
        }
    };

    // Auto-hide is reliably detected when the monitor work area spans the entire monitor rect
    // (no reserved taskbar band on any edge) while a live Shell_TrayWnd exists.
    let work_matches_monitor = (work_rect.left - monitor_rect.left).abs() <= 2
        && (work_rect.top - monitor_rect.top).abs() <= 2
        && (work_rect.right - monitor_rect.right).abs() <= 2
        && (work_rect.bottom - monitor_rect.bottom).abs() <= 2;

    let protrusion_phys = match edge {
        "bottom" => (monitor_rect.bottom - tb.top).max(0).min(tb_h),
        "top" => (tb.bottom - monitor_rect.top).max(0).min(tb_h),
        "left" => (tb.right - monitor_rect.left).max(0).min(tb_w),
        _ => (monitor_rect.right - tb.left).max(0).min(tb_w),
    };

    let is_auto_hide = work_matches_monitor;
    let is_revealed = if is_auto_hide {
        protrusion_phys >= AUTO_HIDE_REVEALED_THRESHOLD_PHYS
    } else {
        true
    };

    let raw_thickness_phys = if edge == "bottom" || edge == "top" {
        if !is_auto_hide {
            let work_inset = if edge == "bottom" {
                (monitor_rect.bottom - work_rect.bottom).max(0)
            } else {
                (work_rect.top - monitor_rect.top).max(0)
            };
            if work_inset >= 24 {
                work_inset
            } else {
                tb_h
            }
        } else {
            tb_h
        }
    } else {
        tb_w
    };

    let thickness_logical = if raw_thickness_phys >= 24 {
        (f64::from(raw_thickness_phys) / scale)
            .clamp(MIN_TASKBAR_THICKNESS_LOGICAL, MAX_TASKBAR_THICKNESS_LOGICAL)
    } else {
        DEFAULT_TASKBAR_THICKNESS_LOGICAL
    };

    TaskbarState {
        is_auto_hide,
        is_revealed,
        edge: edge.to_owned(),
        thickness_logical: (thickness_logical * 10.0).round() / 10.0,
    }
}

/// Pure physical window origin `(phys_x, phys_y)` calculator for all 5 Island positions,
/// strictly clamped inside `monitor_rect` so the `600x360` overlay envelope never clips off-screen.
pub fn compute_island_window_origin(
    monitor_rect: RectI32,
    envelope_w_phys: i32,
    envelope_h_phys: i32,
    position: IslandPosition,
    horizontal_offset_phys: i32,
    top_margin_phys: i32,
) -> (i32, i32) {
    let mon_w = (monitor_rect.right - monitor_rect.left).max(envelope_w_phys);
    let safe_margin_phys = ((f64::from(envelope_w_phys) / 600.0) * 12.0).round() as i32;

    let raw_x = match position {
        IslandPosition::TopCenter => {
            monitor_rect.left + ((mon_w - envelope_w_phys) / 2) + horizontal_offset_phys
        }
        IslandPosition::TopLeft | IslandPosition::TaskbarLeft => {
            monitor_rect.left + safe_margin_phys + horizontal_offset_phys
        }
        IslandPosition::TopRight | IslandPosition::TaskbarRight => {
            monitor_rect.right - envelope_w_phys - safe_margin_phys + horizontal_offset_phys
        }
    };

    let raw_y = match position {
        IslandPosition::TopCenter | IslandPosition::TopLeft | IslandPosition::TopRight => {
            monitor_rect.top + top_margin_phys.max(0)
        }
        IslandPosition::TaskbarLeft | IslandPosition::TaskbarRight => {
            monitor_rect.bottom - envelope_h_phys
        }
    };

    let max_x = (monitor_rect.right - envelope_w_phys).max(monitor_rect.left);
    let max_y = (monitor_rect.bottom - envelope_h_phys).max(monitor_rect.top);
    let clamped_x = raw_x.clamp(monitor_rect.left, max_x);
    let clamped_y = raw_y.clamp(monitor_rect.top, max_y);

    (clamped_x, clamped_y)
}

#[cfg(target_os = "windows")]
pub fn query_live_taskbar_state(hwnd: HWND) -> TaskbarState {
    let dpi_scale = query_dpi_scale(hwnd);
    let mut monitor_info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };

    // SAFETY: `hwnd` is a valid top-level window handle; `monitor_info` has `cbSize` set.
    let mon_ok = unsafe {
        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY);
        GetMonitorInfoW(hmon, &mut monitor_info).as_bool()
    };
    if !mon_ok {
        return TaskbarState::default();
    }

    let mon = RectI32 {
        left: monitor_info.rcMonitor.left,
        top: monitor_info.rcMonitor.top,
        right: monitor_info.rcMonitor.right,
        bottom: monitor_info.rcMonitor.bottom,
    };
    let work = RectI32 {
        left: monitor_info.rcWork.left,
        top: monitor_info.rcWork.top,
        right: monitor_info.rcWork.right,
        bottom: monitor_info.rcWork.bottom,
    };

    // SAFETY: `FindWindowW` with static wide class name `"Shell_TrayWnd"` is read-only and safe.
    let taskbar_rect = unsafe {
        match FindWindowW(w!("Shell_TrayWnd"), None) {
            Ok(tb_hwnd) if !tb_hwnd.0.is_null() => {
                let mut rc = RECT::default();
                if GetWindowRect(tb_hwnd, &mut rc).is_ok() {
                    Some(RectI32 {
                        left: rc.left,
                        top: rc.top,
                        right: rc.right,
                        bottom: rc.bottom,
                    })
                } else {
                    None
                }
            }
            _ => None,
        }
    };

    // SAFETY: `SHAppBarMessage(ABM_GETSTATE)` reads the OS taskbar auto-hide state flag safely.
    let shell_auto_hide = unsafe {
        let mut abd = APPBARDATA {
            cbSize: size_of::<APPBARDATA>() as u32,
            ..Default::default()
        };
        (SHAppBarMessage(ABM_GETSTATE, &mut abd) & (ABS_AUTOHIDE as usize)) != 0
    };

    let mut state = classify_taskbar_state(mon, work, taskbar_rect, dpi_scale);
    if shell_auto_hide && !state.is_auto_hide {
        state.is_auto_hide = true;
    }
    state
}

/// Returns live cursor screen coordinates and the active monitor rect under the cursor
/// for smooth full-screen drag-to-reposition (`FEAT-3.9.0`).
#[cfg(target_os = "windows")]
pub fn query_cursor_and_monitor_geometry(hwnd: HWND) -> CursorAndMonitorGeometry {
    let dpi_scale = query_dpi_scale(hwnd);
    let mut pt = POINT::default();
    // SAFETY: `GetCursorPos` writes to a valid stack-allocated `POINT`.
    let _ = unsafe { GetCursorPos(&mut pt) };

    let mut monitor_info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    // SAFETY: `MonitorFromPoint` and `GetMonitorInfoW` operate on valid stack structs.
    let mon_ok = unsafe {
        let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        GetMonitorInfoW(hmon, &mut monitor_info).as_bool()
    };

    if mon_ok {
        CursorAndMonitorGeometry {
            cursor_x: pt.x,
            cursor_y: pt.y,
            monitor_left: monitor_info.rcMonitor.left,
            monitor_top: monitor_info.rcMonitor.top,
            monitor_right: monitor_info.rcMonitor.right,
            monitor_bottom: monitor_info.rcMonitor.bottom,
            dpi_scale,
        }
    } else {
        CursorAndMonitorGeometry {
            cursor_x: pt.x,
            cursor_y: pt.y,
            monitor_left: 0,
            monitor_top: 0,
            monitor_right: 1920,
            monitor_bottom: 1080,
            dpi_scale,
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn query_live_taskbar_state_fallback() -> TaskbarState {
    TaskbarState::default()
}

/// Lightweight background monitor polling `Shell_TrayWnd` ONLY while placed on the Taskbar
/// (`~250ms` active, `0%` work when placed at the top). Emits `taskbar:state` on transitions
/// and re-asserts `HWND_TOPMOST` when the auto-hidden taskbar reveals so it never buries GlassIsland.
#[cfg(target_os = "windows")]
pub fn spawn_taskbar_monitor(
    app: AppHandle,
    hwnd_raw: isize,
    placement: Arc<RwLock<IslandPlacementConfig>>,
    shutdown: CancellationToken,
) {
    let _ = std::thread::Builder::new()
        .name("glassisland-taskbar-monitor".to_owned())
        .spawn(move || {
            let hwnd = hwnd_from_raw(hwnd_raw);
            let mut last_state: Option<TaskbarState> = None;

            while !shutdown.is_cancelled() {
                let is_bottom = placement.read().map(|p| p.is_bottom()).unwrap_or(false);

                if !is_bottom {
                    last_state = None;
                    std::thread::sleep(Duration::from_millis(500));
                    continue;
                }

                let current = query_live_taskbar_state(hwnd);
                let changed = last_state.as_ref() != Some(&current);
                let just_revealed = last_state
                    .as_ref()
                    .map(|prev| !prev.is_revealed && current.is_revealed)
                    .unwrap_or(current.is_revealed);

                if just_revealed || current.is_revealed {
                    // SAFETY: `hwnd` is the live Island HWND; `SWP_NOACTIVATE` prevents stealing focus.
                    unsafe {
                        let _ = SetWindowPos(
                            hwnd,
                            Some(HWND_TOPMOST),
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                        );
                    }
                }

                if changed {
                    if let Err(err) = app.emit(EVENT_TASKBAR_STATE, &current) {
                        warn!(error = %err, "Failed to emit taskbar:state event");
                    }
                    last_state = Some(current);
                }

                std::thread::sleep(Duration::from_millis(250));
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_standard_vs_auto_hide_hidden_vs_revealed_taskbar() {
        let mon = RectI32 {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };

        // 1. Standard visible 48px bottom taskbar at 100% DPI
        let work_standard = RectI32 {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1032,
        };
        let tb_standard = RectI32 {
            left: 0,
            top: 1032,
            right: 1920,
            bottom: 1080,
        };
        let std_state = classify_taskbar_state(mon, work_standard, Some(tb_standard), 1.0);
        assert!(!std_state.is_auto_hide);
        assert!(std_state.is_revealed);
        assert_eq!(std_state.edge, "bottom");
        assert_eq!(std_state.thickness_logical, 48.0);

        // 2. Auto-hide taskbar tucked to 2px hidden sliver at bottom edge
        let tb_hidden = RectI32 {
            left: 0,
            top: 1078,
            right: 1920,
            bottom: 1126,
        };
        let hidden_state = classify_taskbar_state(mon, mon, Some(tb_hidden), 1.0);
        assert!(hidden_state.is_auto_hide);
        assert!(!hidden_state.is_revealed);
        assert_eq!(hidden_state.thickness_logical, 48.0);

        // 3. Auto-hide taskbar revealed (48px protruding onto monitor at 150% DPI = 72px phys)
        let tb_revealed = RectI32 {
            left: 0,
            top: 1008,
            right: 1920,
            bottom: 1080,
        };
        let revealed_state = classify_taskbar_state(mon, mon, Some(tb_revealed), 1.5);
        assert!(revealed_state.is_auto_hide);
        assert!(revealed_state.is_revealed);
        assert_eq!(revealed_state.thickness_logical, 48.0);
    }

    #[test]
    fn computes_and_clamps_island_window_origin_for_all_5_positions_at_100_and_150_dpi() {
        let mon = RectI32 {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };

        // 100% DPI -> 600x360 phys
        let (cx, cy) = compute_island_window_origin(mon, 600, 360, IslandPosition::TopCenter, 0, 0);
        assert_eq!((cx, cy), (660, 0));

        let (lx, ly) = compute_island_window_origin(mon, 600, 360, IslandPosition::TopLeft, 0, 8);
        assert_eq!((lx, ly), (12, 8));

        let (rx, ry) = compute_island_window_origin(mon, 600, 360, IslandPosition::TopRight, 0, 0);
        assert_eq!((rx, ry), (1308, 0));

        let (tbl_x, tbl_y) =
            compute_island_window_origin(mon, 600, 360, IslandPosition::TaskbarLeft, 0, 0);
        assert_eq!((tbl_x, tbl_y), (12, 720));

        let (tbr_x, tbr_y) =
            compute_island_window_origin(mon, 600, 360, IslandPosition::TaskbarRight, 0, 0);
        assert_eq!((tbr_x, tbr_y), (1308, 720));

        // 150% DPI -> 900x540 phys with extreme offsets must strictly clamp inside monitor_rect
        let (clamped_left_x, clamped_left_y) =
            compute_island_window_origin(mon, 900, 540, IslandPosition::TaskbarLeft, -500, 0);
        assert_eq!((clamped_left_x, clamped_left_y), (0, 540));

        let (clamped_right_x, clamped_right_y) =
            compute_island_window_origin(mon, 900, 540, IslandPosition::TaskbarRight, 500, 0);
        assert_eq!((clamped_right_x, clamped_right_y), (1020, 540));
    }

    #[test]
    fn computes_and_clamps_4_edge_anchor_origins_at_100_and_150_dpi() {
        let mon = RectI32 {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };

        // 100% DPI (600x360)
        assert_eq!(
            compute_island_anchor_origin(
                mon,
                600,
                360,
                IslandAnchorConfig {
                    dock_edge: DockEdge::Top,
                    edge_offset_ratio: 0.5,
                    ..Default::default()
                },
                0
            ),
            (660, 0)
        );
        assert_eq!(
            compute_island_anchor_origin(
                mon,
                600,
                360,
                IslandAnchorConfig {
                    dock_edge: DockEdge::Bottom,
                    edge_offset_ratio: 0.5,
                    ..Default::default()
                },
                0
            ),
            (660, 720)
        );
        assert_eq!(
            compute_island_anchor_origin(
                mon,
                600,
                360,
                IslandAnchorConfig {
                    dock_edge: DockEdge::Left,
                    edge_offset_ratio: 0.5,
                    ..Default::default()
                },
                0
            ),
            (0, 360)
        );
        assert_eq!(
            compute_island_anchor_origin(
                mon,
                600,
                360,
                IslandAnchorConfig {
                    dock_edge: DockEdge::Right,
                    edge_offset_ratio: 0.5,
                    ..Default::default()
                },
                0
            ),
            (1320, 360)
        );

        // 150% DPI (900x540) clamped strictly inside monitor bounds
        assert_eq!(
            compute_island_anchor_origin(
                mon,
                900,
                540,
                IslandAnchorConfig {
                    dock_edge: DockEdge::Right,
                    edge_offset_ratio: 1.5,
                    ..Default::default()
                },
                0
            ),
            (1020, 540)
        );
        assert_eq!(
            compute_island_anchor_origin(
                mon,
                900,
                540,
                IslandAnchorConfig {
                    dock_edge: DockEdge::Left,
                    edge_offset_ratio: -0.5,
                    ..Default::default()
                },
                0
            ),
            (0, 0)
        );
    }
}
