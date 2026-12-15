use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
#[cfg(target_os = "windows")]
use std::sync::{Arc, OnceLock};
#[cfg(target_os = "windows")]
use std::time::Duration;

#[cfg(target_os = "windows")]
use tokio_util::sync::CancellationToken;
#[cfg(target_os = "windows")]
use tracing::{debug, warn};

use crate::core::{CoreError, IslandBounds};
#[cfg(target_os = "windows")]
use crate::platform::windows::runtime_flags::PlatformRuntimeFlags;
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{
    get_cursor_pos, get_window_rect_and_dpi, hwnd_from_raw, set_click_through,
};
use crate::platform::windows::win32_window::{
    ISLAND_WINDOW_LOGICAL_HEIGHT, ISLAND_WINDOW_LOGICAL_WIDTH,
};

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
#[cfg(target_os = "windows")]
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCHITTEST, WM_NCPAINT,
};

#[cfg(target_os = "windows")]
const ISLAND_NC_SUBCLASS_ID: usize = 0x4749_4E43; // "GINC"
#[cfg(target_os = "windows")]
const HT_TRANSPARENT: isize = -1;

#[cfg(target_os = "windows")]
static SUBCLASS_HIT_TEST_STATE: OnceLock<(Arc<AtomicIslandBounds>, Arc<PlatformRuntimeFlags>)> =
    OnceLock::new();

/// Pure hit-test click-through decision:
/// ALWAYS returns `true` (click-through enabled) when `ghost_mode` is active OR when the cursor
/// is outside the active visible pill rect — even if `needs_focus` is true!
pub fn compute_desired_click_through(ghost_mode: bool, cursor_inside_pill: bool) -> bool {
    ghost_mode || !cursor_inside_pill
}

/// Pure hit-test click-through decision with OS Drag-and-Drop override (`HOTFIX-3.9.1`):
/// When the user is actively dragging a file from Explorer/Desktop into the top drop-catch zone
/// (`in_os_drag_zone == true`), we MUST clear `WS_EX_TRANSPARENT` even if Ghost Dodge was active,
/// because Windows OLE `IDropTarget` (WebView2) ignores any HWND with `WS_EX_TRANSPARENT` set.
pub fn compute_desired_click_through_with_drag(
    ghost_mode: bool,
    cursor_inside_pill: bool,
    in_os_drag_zone: bool,
) -> bool {
    if in_os_drag_zone {
        false
    } else {
        compute_desired_click_through(ghost_mode, cursor_inside_pill)
    }
}

#[cfg(target_os = "windows")]
fn is_left_mouse_button_down() -> bool {
    const VK_LBUTTON: i32 = 0x01;
    // SAFETY: `GetAsyncKeyState` is a read-only Win32 key-state query.
    unsafe { (GetAsyncKeyState(VK_LBUTTON) as u16 & 0x8000) != 0 }
}

/// Pure Win32 `GWL_EXSTYLE` drift detector (`HOTFIX-3.6.1`):
/// Compares the LIVE Win32 extended style bitmask against the desired click-through state.
/// Returns `true` whenever `WS_EX_TRANSPARENT` does not match `desired_click_through` OR
/// `WS_EX_LAYERED` was stripped (since `WS_EX_TRANSPARENT` requires `WS_EX_LAYERED` for
/// click-through on layered WebView2 overlay windows).
pub fn needs_click_through_reapply(
    actual_ex_style: isize,
    desired_click_through: bool,
    layered_flag: isize,
    transparent_flag: isize,
) -> bool {
    let has_layered = (actual_ex_style & layered_flag) == layered_flag;
    let has_transparent = (actual_ex_style & transparent_flag) == transparent_flag;
    if desired_click_through {
        !has_layered || !has_transparent
    } else {
        !has_layered || has_transparent
    }
}

/// Pure `GWL_EXSTYLE` transition for `set_focusable` (`HOTFIX-3.6.2`):
/// - `focusable == true`: clears `WS_EX_NOACTIVATE` and `WS_EX_TRANSPARENT` (keeping `WS_EX_LAYERED`).
/// - `focusable == false`: restores `WS_EX_NOACTIVATE` + `WS_EX_LAYERED`, and sets `WS_EX_TRANSPARENT`
///   ONLY when `!cursor_inside_pill` so switching tabs while the cursor is inside the notch NEVER
///   slams click-through ON or fires a synthetic pointer-leave/blur collapse.
pub fn compute_focusable_ex_style(
    current_ex_style: isize,
    focusable: bool,
    cursor_inside_pill: bool,
    layered_flag: isize,
    no_activate_flag: isize,
    transparent_flag: isize,
) -> isize {
    if focusable {
        (current_ex_style | layered_flag) & !(no_activate_flag | transparent_flag)
    } else if cursor_inside_pill {
        ((current_ex_style | layered_flag) | no_activate_flag) & !transparent_flag
    } else {
        current_ex_style | layered_flag | no_activate_flag | transparent_flag
    }
}

/// Sign-extends Win32 `LPARAM` screen coordinates `(GET_X_LPARAM, GET_Y_LPARAM)` safely
/// for multi-monitor negative coordinates.
pub fn unpack_lparam_screen_point(lparam: isize) -> (i32, i32) {
    let x = i32::from((lparam & 0xFFFF) as i16);
    let y = i32::from(((lparam >> 16) & 0xFFFF) as i16);
    (x, y)
}

/// Win32 subclass procedure that zeroes the Island HWND non-client area (`HOTFIX-1.3.2`)
/// so Windows never paints a top titlebar strip, and provides defense-in-depth `WM_NCHITTEST`
/// click-through (`HTTRANSPARENT`) whenever the pointer is outside the active pill or in ghost mode.
#[cfg(target_os = "windows")]
unsafe extern "system" fn island_nc_subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _uid_subclass: usize,
    _dw_ref_data: usize,
) -> LRESULT {
    match msg {
        WM_NCCALCSIZE if wparam.0 != 0 => LRESULT(0),
        WM_NCPAINT => LRESULT(0),
        WM_NCACTIVATE => LRESULT(1),
        WM_NCHITTEST => {
            if let Some((bounds, flags)) = SUBCLASS_HIT_TEST_STATE.get() {
                let (cx, cy) = unpack_lparam_screen_point(lparam.0);
                if let Ok((win_x, win_y, dpi_scale)) = get_window_rect_and_dpi(hwnd) {
                    let snap = bounds.snapshot();
                    let os_drag_active = is_left_mouse_button_down();
                    let in_drag_zone = os_drag_active
                        && is_cursor_in_drag_drop_catch_zone(
                            cx, cy, win_x, win_y, dpi_scale, &snap,
                        );
                    if !in_drag_zone {
                        if flags.is_ghost_mode() {
                            return LRESULT(HT_TRANSPARENT);
                        }
                        let inside = is_cursor_inside_pill(
                            cx,
                            cy,
                            win_x,
                            win_y,
                            dpi_scale,
                            &snap,
                            HIT_TEST_MARGIN_LOGICAL_PX,
                        );
                        if !inside {
                            return LRESULT(HT_TRANSPARENT);
                        }
                    }
                } else if flags.is_ghost_mode() {
                    return LRESULT(HT_TRANSPARENT);
                }
            }
            // SAFETY: Forwarding inside-pill hit tests to `DefSubclassProc` preserves normal WebView2 input.
            unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
        }
        _ => {
            // SAFETY: Forwarding unhandled messages to `DefSubclassProc` with the exact original
            // arguments is the documented Win32 subclass contract.
            unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
        }
    }
}

/// Installs (or refreshes idempotently) the non-client message interception subclass on the
/// Island HWND. Must be called from the UI thread that owns `hwnd`.
#[cfg(target_os = "windows")]
pub fn install_frameless_nc_subclass(hwnd: HWND) -> Result<(), CoreError> {
    // SAFETY: `hwnd` is the live top-level Island HWND owned by the UI setup thread, and
    // `island_nc_subclass_proc` has the exact `SUBCLASSPROC` ABI with no borrowed state.
    let installed = unsafe {
        SetWindowSubclass(
            hwnd,
            Some(island_nc_subclass_proc),
            ISLAND_NC_SUBCLASS_ID,
            0,
        )
        .as_bool()
    };
    if !installed {
        return Err(CoreError::Win32(
            "SetWindowSubclass failed for island non-client interceptor".to_owned(),
        ));
    }
    Ok(())
}

pub const HIT_TEST_MARGIN_LOGICAL_PX: f64 = 2.0;
pub const HIT_TEST_POLL_INTERVAL_MS: u64 = 16;
pub const DRAG_DROP_MARGIN_X_LOGICAL_PX: f64 = 40.0;
pub const DRAG_DROP_MIN_HEIGHT_LOGICAL_PX: f64 = 52.0;

/// Lock-free atomic store for the active Dynamic Island interactive pill bounds.
pub struct AtomicIslandBounds {
    x_bits: AtomicU64,
    y_bits: AtomicU64,
    width_bits: AtomicU64,
    height_bits: AtomicU64,
    needs_focus: AtomicBool,
}

impl Default for AtomicIslandBounds {
    fn default() -> Self {
        Self::new(IslandBounds {
            x: 190.0,
            y: 8.0,
            width: 220.0,
            height: 36.0,
            needs_focus: false,
        })
    }
}

impl AtomicIslandBounds {
    pub fn new(initial: IslandBounds) -> Self {
        Self {
            x_bits: AtomicU64::new(initial.x.to_bits()),
            y_bits: AtomicU64::new(initial.y.to_bits()),
            width_bits: AtomicU64::new(initial.width.to_bits()),
            height_bits: AtomicU64::new(initial.height.to_bits()),
            needs_focus: AtomicBool::new(initial.needs_focus),
        }
    }

    pub fn update(&self, bounds: IslandBounds) -> Result<(), CoreError> {
        validate_bounds(&bounds)?;
        self.x_bits.store(bounds.x.to_bits(), Ordering::Relaxed);
        self.y_bits.store(bounds.y.to_bits(), Ordering::Relaxed);
        self.width_bits
            .store(bounds.width.to_bits(), Ordering::Relaxed);
        self.height_bits
            .store(bounds.height.to_bits(), Ordering::Relaxed);
        self.needs_focus
            .store(bounds.needs_focus, Ordering::Release);
        Ok(())
    }

    pub fn snapshot(&self) -> IslandBounds {
        let needs_focus = self.needs_focus.load(Ordering::Acquire);
        IslandBounds {
            x: f64::from_bits(self.x_bits.load(Ordering::Relaxed)),
            y: f64::from_bits(self.y_bits.load(Ordering::Relaxed)),
            width: f64::from_bits(self.width_bits.load(Ordering::Relaxed)),
            height: f64::from_bits(self.height_bits.load(Ordering::Relaxed)),
            needs_focus,
        }
    }
}

pub fn validate_bounds(bounds: &IslandBounds) -> Result<(), CoreError> {
    if !bounds.x.is_finite()
        || !bounds.y.is_finite()
        || !bounds.width.is_finite()
        || !bounds.height.is_finite()
    {
        return Err(CoreError::Validation(
            "Island bounds coordinates and dimensions must be finite".to_owned(),
        ));
    }
    if bounds.x < 0.0 || bounds.y < 0.0 || bounds.width < 0.0 || bounds.height < 0.0 {
        return Err(CoreError::Validation(
            "Island bounds coordinates and dimensions must be non-negative".to_owned(),
        ));
    }
    if bounds.x + bounds.width > ISLAND_WINDOW_LOGICAL_WIDTH + 0.5
        || bounds.y + bounds.height > ISLAND_WINDOW_LOGICAL_HEIGHT + 0.5
    {
        return Err(CoreError::Validation(format!(
            "Island bounds ({}x{} at {},{}) exceed fixed {}x{} window envelope",
            bounds.width,
            bounds.height,
            bounds.x,
            bounds.y,
            ISLAND_WINDOW_LOGICAL_WIDTH,
            ISLAND_WINDOW_LOGICAL_HEIGHT
        )));
    }
    Ok(())
}

/// Pure-Rust DPI-aware point-in-pill hit test.
/// Returns `false` for zero/negative pill sizes (e.g. `IslandState::Hidden`).
pub fn is_cursor_inside_pill(
    cursor_phys_x: i32,
    cursor_phys_y: i32,
    win_origin_x: i32,
    win_origin_y: i32,
    dpi_scale: f64,
    bounds: &IslandBounds,
    margin_logical_px: f64,
) -> bool {
    if !bounds.width.is_finite()
        || !bounds.height.is_finite()
        || bounds.width <= 0.0
        || bounds.height <= 0.0
    {
        return false;
    }

    let scale = if dpi_scale.is_finite() && dpi_scale > 0.0 {
        dpi_scale
    } else {
        1.0
    };
    let margin = if margin_logical_px.is_finite() && margin_logical_px >= 0.0 {
        margin_logical_px
    } else {
        0.0
    };

    let left = f64::from(win_origin_x) + (bounds.x - margin) * scale;
    let top = f64::from(win_origin_y) + (bounds.y - margin) * scale;
    let right = f64::from(win_origin_x) + (bounds.x + bounds.width + margin) * scale;
    let bottom = f64::from(win_origin_y) + (bounds.y + bounds.height + margin) * scale;

    let cx = f64::from(cursor_phys_x);
    let cy = f64::from(cursor_phys_y);

    cx >= left && cx <= right && cy >= top && cy <= bottom
}

/// Generous top-edge OS drag-and-drop catch zone (`HOTFIX-3.9.1`):
/// Active ONLY while the left mouse button is held during an external Explorer/Desktop drag.
/// Expands the drop target horizontally by `±40px` around the active pill and down to at least
/// `52px` from the top edge so collapsed `thin_line` (`8px`) and `Silent Bar` (`10px`) states
/// reliably catch dropped files and clear `WS_EX_TRANSPARENT` for WebView2 `IDropTarget`.
pub fn is_cursor_in_drag_drop_catch_zone(
    cursor_phys_x: i32,
    cursor_phys_y: i32,
    win_origin_x: i32,
    win_origin_y: i32,
    dpi_scale: f64,
    bounds: &IslandBounds,
) -> bool {
    if !bounds.width.is_finite()
        || !bounds.height.is_finite()
        || bounds.width <= 0.0
        || bounds.height <= 0.0
    {
        return false;
    }

    let scale = if dpi_scale.is_finite() && dpi_scale > 0.0 {
        dpi_scale
    } else {
        1.0
    };

    let expanded_left_logical = (bounds.x - DRAG_DROP_MARGIN_X_LOGICAL_PX).max(0.0);
    let expanded_right_logical =
        (bounds.x + bounds.width + DRAG_DROP_MARGIN_X_LOGICAL_PX).min(ISLAND_WINDOW_LOGICAL_WIDTH);
    let expanded_bottom_logical = (bounds.y + bounds.height + 16.0).clamp(
        DRAG_DROP_MIN_HEIGHT_LOGICAL_PX,
        ISLAND_WINDOW_LOGICAL_HEIGHT,
    );

    let left = f64::from(win_origin_x) + expanded_left_logical * scale;
    let top = f64::from(win_origin_y);
    let right = f64::from(win_origin_x) + expanded_right_logical * scale;
    let bottom = f64::from(win_origin_y) + expanded_bottom_logical * scale;

    let cx = f64::from(cursor_phys_x);
    let cy = f64::from(cursor_phys_y);

    cx >= left && cx <= right && cy >= top && cy <= bottom
}

#[cfg(target_os = "windows")]
pub fn spawn_hit_test_worker(
    hwnd_raw: isize,
    bounds: Arc<AtomicIslandBounds>,
    runtime_flags: Arc<PlatformRuntimeFlags>,
    cancel: CancellationToken,
) -> Result<std::thread::JoinHandle<()>, CoreError> {
    let _ = SUBCLASS_HIT_TEST_STATE.set((Arc::clone(&bounds), Arc::clone(&runtime_flags)));

    std::thread::Builder::new()
        .name("island-hit-test".to_owned())
        .spawn(move || {
            let hwnd = hwnd_from_raw(hwnd_raw);
            let mut last_poll_had_error = false;

            debug!("Island 16ms hit-test sensor worker started");

            while !cancel.is_cancelled() {
                if runtime_flags.should_hide_island() {
                    std::thread::sleep(Duration::from_millis(HIT_TEST_POLL_INTERVAL_MS));
                    continue;
                }

                let snapshot = bounds.snapshot();

                match (get_cursor_pos(), get_window_rect_and_dpi(hwnd)) {
                    (Ok((cx, cy)), Ok((win_x, win_y, dpi_scale))) => {
                        last_poll_had_error = false;
                        let inside = is_cursor_inside_pill(
                            cx,
                            cy,
                            win_x,
                            win_y,
                            dpi_scale,
                            &snapshot,
                            HIT_TEST_MARGIN_LOGICAL_PX,
                        );
                        let in_os_drag_zone = is_left_mouse_button_down()
                            && is_cursor_in_drag_drop_catch_zone(
                                cx, cy, win_x, win_y, dpi_scale, &snapshot,
                            );
                        let ghost_mode = runtime_flags.is_ghost_mode();
                        let desired_click_through = compute_desired_click_through_with_drag(
                            ghost_mode,
                            inside,
                            in_os_drag_zone,
                        );

                        // `set_click_through` inspects the live `GWL_EXSTYLE` bit directly,
                        // eliminating any possibility of stale local state desync after
                        // ghost-mode or focus transitions.
                        if let Err(err) = set_click_through(hwnd, desired_click_through) {
                            warn!(error = %err, "Failed to toggle island click-through style");
                        }
                    }
                    (Err(err), _) | (_, Err(err)) => {
                        if !last_poll_had_error {
                            warn!(error = %err, "Hit-test sensor poll error");
                            last_poll_had_error = true;
                        }
                    }
                }

                std::thread::sleep(Duration::from_millis(HIT_TEST_POLL_INTERVAL_MS));
            }

            debug!("Island 16ms hit-test sensor worker stopped");
        })
        .map_err(|err| CoreError::Win32(format!("Failed to spawn hit-test sensor thread: {err}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn compact_bounds() -> IslandBounds {
        IslandBounds {
            x: 170.0,
            y: 8.0,
            width: 220.0,
            height: 36.0,
            needs_focus: false,
        }
    }

    #[test]
    fn hit_test_works_across_100_150_and_200_dpi() {
        let b = compact_bounds();

        // 100% DPI: window at (680, 8), pill spans x=[850..1070], y=[16..52], margin=2 => [848..1072], [14..54]
        assert!(is_cursor_inside_pill(960, 30, 680, 8, 1.0, &b, 2.0));
        assert!(is_cursor_inside_pill(848, 14, 680, 8, 1.0, &b, 2.0));
        assert!(!is_cursor_inside_pill(847, 30, 680, 8, 1.0, &b, 2.0));
        assert!(!is_cursor_inside_pill(960, 55, 680, 8, 1.0, &b, 2.0));

        // 150% DPI: window at (860, 12), pill x=[860+255..860+585]=[1115..1445], margin=3 => [1112..1448]
        assert!(is_cursor_inside_pill(1112, 24, 860, 12, 1.5, &b, 2.0));
        assert!(!is_cursor_inside_pill(1111, 24, 860, 12, 1.5, &b, 2.0));

        // 200% DPI: window at (1360, 16), pill x=[1700..2140], margin=4 => [1696..2144]
        assert!(is_cursor_inside_pill(2144, 50, 1360, 16, 2.0, &b, 2.0));
        assert!(!is_cursor_inside_pill(2145, 50, 1360, 16, 2.0, &b, 2.0));
    }

    #[test]
    fn hit_test_handles_hidden_zero_size_and_negative_monitor_origin() {
        let hidden = IslandBounds {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
            needs_focus: false,
        };
        assert!(!is_cursor_inside_pill(0, 0, 0, 0, 1.0, &hidden, 2.0));

        // Secondary monitor at negative origin (-1240, -92)
        let b = compact_bounds();
        assert!(is_cursor_inside_pill(-1000, -70, -1240, -92, 1.0, &b, 2.0));
        assert!(!is_cursor_inside_pill(-1200, -70, -1240, -92, 1.0, &b, 2.0));
    }

    #[test]
    fn atomic_island_bounds_validates_and_updates_safely() {
        let store = AtomicIslandBounds::default();

        let expanded = IslandBounds {
            x: 70.0,
            y: 8.0,
            width: 420.0,
            height: 180.0,
            needs_focus: true,
        };
        store.update(expanded).expect("valid expanded bounds");
        let snap = store.snapshot();
        assert_eq!(snap, expanded);
        assert!(snap.needs_focus);

        // Reject out-of-envelope width
        let too_wide = IslandBounds {
            x: 150.0,
            y: 0.0,
            width: 500.0,
            height: 40.0,
            needs_focus: false,
        };
        assert!(matches!(
            store.update(too_wide),
            Err(CoreError::Validation(_))
        ));

        // Reject NaN
        let nan_bounds = IslandBounds {
            x: f64::NAN,
            y: 8.0,
            width: 220.0,
            height: 36.0,
            needs_focus: false,
        };
        assert!(matches!(
            store.update(nan_bounds),
            Err(CoreError::Validation(_))
        ));

        // Reject negative coordinates
        let neg_bounds = IslandBounds {
            x: -5.0,
            y: 8.0,
            width: 220.0,
            height: 36.0,
            needs_focus: false,
        };
        assert!(matches!(
            store.update(neg_bounds),
            Err(CoreError::Validation(_))
        ));
    }

    #[test]
    fn transparent_void_below_pill_is_always_click_through_even_when_focusable_or_after_ghost() {
        // Compact pill (172x32 at top-center of 600x360 window positioned at x=660, y=0)
        let compact = IslandBounds {
            x: 214.0,
            y: 0.0,
            width: 172.0,
            height: 32.0,
            needs_focus: true, // Even if a focusable panel flag is true, outside area must pass clicks
        };

        // Point at y=200 inside the 600x360 transparent void (where a centered dialog's Close X sits)
        let inside_void = is_cursor_inside_pill(960, 200, 660, 0, 1.0, &compact, 2.0);
        assert!(!inside_void);
        assert!(compute_desired_click_through(false, inside_void));
        assert!(compute_desired_click_through(true, inside_void));

        // Tucked pill (132x10 at top-center)
        let tucked = IslandBounds {
            x: 234.0,
            y: 0.0,
            width: 132.0,
            height: 10.0,
            needs_focus: false,
        };
        assert!(!is_cursor_inside_pill(960, 200, 660, 0, 1.25, &tucked, 2.0));
        assert!(compute_desired_click_through(false, false));

        // Inside pill with ghost_mode off -> interactive; ghost_mode on -> click-through
        let inside_pill = is_cursor_inside_pill(960, 16, 660, 0, 1.0, &compact, 2.0);
        assert!(inside_pill);
        assert!(!compute_desired_click_through(false, inside_pill));
        assert!(compute_desired_click_through(true, inside_pill));

        // Negative secondary-monitor LPARAM coordinate unpacking
        let neg_x = (-120i16 as u16) as isize;
        let neg_y = (-40i16 as u16) as isize;
        let packed = (neg_y << 16) | neg_x;
        assert_eq!(unpack_lparam_screen_point(packed), (-120, -40));
    }

    #[test]
    fn stale_or_stripped_win32_ex_style_triggers_click_through_reapply() {
        const LAYERED: isize = 0x0008_0000;
        const TRANSPARENT: isize = 0x0000_0020;

        // Desired click-through ON, but OS stripped WS_EX_TRANSPARENT (e.g. after show/focus) -> must reapply!
        assert!(needs_click_through_reapply(
            LAYERED,
            true,
            LAYERED,
            TRANSPARENT
        ));
        // Desired click-through ON, but WS_EX_LAYERED was stripped -> must reapply!
        assert!(needs_click_through_reapply(
            TRANSPARENT,
            true,
            LAYERED,
            TRANSPARENT
        ));
        // Desired click-through ON and both bits already set -> no-op
        assert!(!needs_click_through_reapply(
            LAYERED | TRANSPARENT,
            true,
            LAYERED,
            TRANSPARENT
        ));

        // Desired click-through OFF, but WS_EX_TRANSPARENT is still set -> must reapply!
        assert!(needs_click_through_reapply(
            LAYERED | TRANSPARENT,
            false,
            LAYERED,
            TRANSPARENT
        ));
        // Desired click-through OFF and only WS_EX_LAYERED is set -> no-op
        assert!(!needs_click_through_reapply(
            LAYERED,
            false,
            LAYERED,
            TRANSPARENT
        ));
    }

    #[test]
    fn focusable_false_preserves_interactivity_inside_pill_and_enables_click_through_outside() {
        const LAYERED: isize = 0x0008_0000;
        const NOACTIVATE: isize = 0x0800_0000;
        const TRANSPARENT: isize = 0x0000_0020;

        // Switching from focusable tab to non-focusable tab while cursor is INSIDE notch:
        // must restore WS_EX_NOACTIVATE but keep WS_EX_TRANSPARENT OFF!
        let inside_style =
            compute_focusable_ex_style(LAYERED, false, true, LAYERED, NOACTIVATE, TRANSPARENT);
        assert_eq!(inside_style & LAYERED, LAYERED);
        assert_eq!(inside_style & NOACTIVATE, NOACTIVATE);
        assert_eq!(inside_style & TRANSPARENT, 0);

        // Leaving focusable tab while cursor is OUTSIDE notch:
        // must immediately enable WS_EX_TRANSPARENT for 100% click-through around the Island!
        let outside_style =
            compute_focusable_ex_style(LAYERED, false, false, LAYERED, NOACTIVATE, TRANSPARENT);
        assert_eq!(outside_style & LAYERED, LAYERED);
        assert_eq!(outside_style & NOACTIVATE, NOACTIVATE);
        assert_eq!(outside_style & TRANSPARENT, TRANSPARENT);

        // Entering focusable tab clears both NOACTIVATE and TRANSPARENT while preserving LAYERED
        let focused_style = compute_focusable_ex_style(
            LAYERED | NOACTIVATE | TRANSPARENT,
            true,
            true,
            LAYERED,
            NOACTIVATE,
            TRANSPARENT,
        );
        assert_eq!(focused_style & LAYERED, LAYERED);
        assert_eq!(focused_style & NOACTIVATE, 0);
        assert_eq!(focused_style & TRANSPARENT, 0);
    }

    #[test]
    fn os_drag_drop_catch_zone_clears_click_through_over_thin_bar_without_normal_regression() {
        // Collapsed thin_line / Silent Bar (132x8 at top-center of 600x360 window at x=660, y=0)
        let thin_bar = IslandBounds {
            x: 234.0,
            y: 0.0,
            width: 132.0,
            height: 8.0,
            needs_focus: false,
        };

        // Cursor at y=28px below monitor top, horizontally centered (x=960)
        let normal_inside = is_cursor_inside_pill(960, 28, 660, 0, 1.0, &thin_bar, 2.0);
        assert!(!normal_inside);

        // Normal non-drag cursor at y=28px remains click-through (HOTFIX-3.6.1 preserved!)
        assert!(compute_desired_click_through_with_drag(
            false,
            normal_inside,
            false
        ));

        // Active Explorer file drag entering y=28px is caught by the drop zone and clears
        // WS_EX_TRANSPARENT even when Ghost Dodge was active!
        let in_drag_zone = is_cursor_in_drag_drop_catch_zone(960, 28, 660, 0, 1.0, &thin_bar);
        assert!(in_drag_zone);
        assert!(!compute_desired_click_through_with_drag(
            true,
            normal_inside,
            in_drag_zone
        ));

        // Far below the drop-catch zone (y=120px) stays click-through even while dragging
        let far_below = is_cursor_in_drag_drop_catch_zone(960, 120, 660, 0, 1.0, &thin_bar);
        assert!(!far_below);
        assert!(compute_desired_click_through_with_drag(
            true, false, far_below
        ));
    }
}
