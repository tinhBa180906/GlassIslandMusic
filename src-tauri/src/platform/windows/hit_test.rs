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
                if flags.is_ghost_mode() {
                    return LRESULT(HT_TRANSPARENT);
                }
                let (cx, cy) = unpack_lparam_screen_point(lparam.0);
                if let Ok((win_x, win_y, dpi_scale)) = get_window_rect_and_dpi(hwnd) {
                    let inside = is_cursor_inside_pill(
                        cx,
                        cy,
                        win_x,
                        win_y,
                        dpi_scale,
                        &bounds.snapshot(),
                        HIT_TEST_MARGIN_LOGICAL_PX,
                    );
                    if !inside {
                        return LRESULT(HT_TRANSPARENT);
                    }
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
                        let ghost_mode = runtime_flags.is_ghost_mode();
                        let desired_click_through =
                            compute_desired_click_through(ghost_mode, inside);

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
    fn bottom_taskbar_pill_keeps_surrounding_void_and_6px_auto_hide_wake_strip_click_through() {
        // 600x360 overlay anchored at bottom-right (x=1308, y=720 on 1920x1080 @ 100% DPI).
        // Compact pill (220x36) sits at bottom-right with 6px bottom auto-hide wake strip:
        // logical y = 360 - 6 - 36 = 318 .. 354, x = 600 - 220 = 380 .. 600.
        let bottom_right_pill = IslandBounds {
            x: 380.0,
            y: 318.0,
            width: 220.0,
            height: 36.0,
            needs_focus: false,
        };
        let win_x = 1308;
        let win_y = 720;

        // Cursor inside pill -> NOT click-through
        let inside = is_cursor_inside_pill(
            win_x + 480,
            win_y + 335,
            win_x,
            win_y,
            1.0,
            &bottom_right_pill,
            HIT_TEST_MARGIN_LOGICAL_PX,
        );
        assert!(inside);
        assert!(!compute_desired_click_through(false, inside));

        // Cursor in transparent void above pill (y=200) -> click-through
        let above = is_cursor_inside_pill(
            win_x + 480,
            win_y + 200,
            win_x,
            win_y,
            1.0,
            &bottom_right_pill,
            HIT_TEST_MARGIN_LOGICAL_PX,
        );
        assert!(!above);
        assert!(compute_desired_click_through(false, above));

        // Cursor in transparent void to the left of pill (x=120, y=335) -> click-through
        let left_void = is_cursor_inside_pill(
            win_x + 120,
            win_y + 335,
            win_x,
            win_y,
            1.0,
            &bottom_right_pill,
            HIT_TEST_MARGIN_LOGICAL_PX,
        );
        assert!(!left_void);
        assert!(compute_desired_click_through(false, left_void));

        // Cursor at very bottom 2px edge (y=359 -> screen y=1079) inside 6px auto-hide wake strip
        // Must be strictly click-through so hovering the bottom screen edge wakes Windows Taskbar!
        let bottom_wake_strip = is_cursor_inside_pill(
            win_x + 480,
            win_y + 359,
            win_x,
            win_y,
            1.0,
            &bottom_right_pill,
            HIT_TEST_MARGIN_LOGICAL_PX,
        );
        assert!(!bottom_wake_strip);
        assert!(compute_desired_click_through(false, bottom_wake_strip));

        // Sync-hide empty rect (0,0,0,0) -> 100% click-through everywhere
        let empty = IslandBounds {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
            needs_focus: false,
        };
        assert!(!is_cursor_inside_pill(
            win_x + 1,
            win_y + 1,
            win_x,
            win_y,
            1.0,
            &empty,
            HIT_TEST_MARGIN_LOGICAL_PX
        ));
    }

    #[test]
    fn side_edge_vertical_pill_and_silent_bar_keep_surrounding_void_click_through() {
        // Left-edge vertical music pill (44x148) vertically centered in 600x360: x=0..44, y=106..254
        let left_pill = IslandBounds {
            x: 0.0,
            y: 106.0,
            width: 44.0,
            height: 148.0,
            needs_focus: false,
        };
        assert!(is_cursor_inside_pill(
            20,
            180,
            0,
            0,
            1.0,
            &left_pill,
            HIT_TEST_MARGIN_LOGICAL_PX
        ));
        // Transparent void to the right of left-edge pill -> click-through
        assert!(!is_cursor_inside_pill(
            120,
            180,
            0,
            0,
            1.0,
            &left_pill,
            HIT_TEST_MARGIN_LOGICAL_PX
        ));

        // Right-edge vertical Silent Bar (8x132) flush right: x=592..600, y=114..246
        let right_bar = IslandBounds {
            x: 592.0,
            y: 114.0,
            width: 8.0,
            height: 132.0,
            needs_focus: false,
        };
        assert!(is_cursor_inside_pill(
            1320 + 596,
            360 + 180,
            1320,
            360,
            1.0,
            &right_bar,
            HIT_TEST_MARGIN_LOGICAL_PX
        ));
        assert!(!is_cursor_inside_pill(
            1320 + 540,
            360 + 180,
            1320,
            360,
            1.0,
            &right_bar,
            HIT_TEST_MARGIN_LOGICAL_PX
        ));
    }
}
