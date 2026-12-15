use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::RwLock;

pub const DEFAULT_IDE_PROCESS_NAMES: &[&str] = &[
    "Code.exe",
    "Cursor.exe",
    "idea64.exe",
    "rider64.exe",
    "pycharm64.exe",
    "webstorm64.exe",
    "clion64.exe",
    "devenv.exe",
    "zed.exe",
    "antigravity.exe",
];

/// Lock-free runtime visibility, context rules, and multi-monitor routing state shared across
/// Win32 workers, hit-testing, and DXGI capture (`FR-A04`, `FR-B05`, `NFR-05`, `FEAT-3.9.0`).
#[derive(Debug)]
pub struct PlatformRuntimeFlags {
    is_fullscreen_hidden: AtomicBool,
    fullscreen_hide_enabled: AtomicBool,
    is_user_hidden: AtomicBool,
    is_session_locked: AtomicBool,
    is_display_off: AtomicBool,
    is_battery_saver: AtomicBool,
    is_ghost_mode: AtomicBool,
    is_interaction_busy: AtomicBool,
    saved_docked_mode: AtomicBool,
    saved_top_margin_px: AtomicI32,
    monitor_mode: RwLock<String>,
    active_monitor_id: RwLock<String>,
    ide_process_names: RwLock<Vec<String>>,
    saved_top_edge_offset_x: RwLock<f64>,
}

impl Default for PlatformRuntimeFlags {
    fn default() -> Self {
        Self::new()
    }
}

impl PlatformRuntimeFlags {
    pub fn new() -> Self {
        Self {
            is_fullscreen_hidden: AtomicBool::new(false),
            fullscreen_hide_enabled: AtomicBool::new(true),
            is_user_hidden: AtomicBool::new(false),
            is_session_locked: AtomicBool::new(false),
            is_display_off: AtomicBool::new(false),
            is_battery_saver: AtomicBool::new(false),
            is_ghost_mode: AtomicBool::new(false),
            is_interaction_busy: AtomicBool::new(false),
            saved_docked_mode: AtomicBool::new(true),
            saved_top_margin_px: AtomicI32::new(8),
            monitor_mode: RwLock::new("fixed".to_owned()),
            active_monitor_id: RwLock::new("PRIMARY".to_owned()),
            ide_process_names: RwLock::new(
                DEFAULT_IDE_PROCESS_NAMES
                    .iter()
                    .map(|s| (*s).to_owned())
                    .collect(),
            ),
            saved_top_edge_offset_x: RwLock::new(0.0),
        }
    }

    pub fn set_fullscreen_hide_enabled(&self, enabled: bool) {
        self.fullscreen_hide_enabled
            .store(enabled, Ordering::Release);
    }

    pub fn is_fullscreen_hide_enabled(&self) -> bool {
        self.fullscreen_hide_enabled.load(Ordering::Acquire)
    }

    pub fn set_fullscreen_hidden(&self, hidden: bool) {
        self.is_fullscreen_hidden.store(hidden, Ordering::Release);
    }

    pub fn is_fullscreen_hidden(&self) -> bool {
        self.is_fullscreen_hidden.load(Ordering::Acquire)
    }

    pub fn set_user_hidden(&self, hidden: bool) {
        self.is_user_hidden.store(hidden, Ordering::Release);
    }

    pub fn is_user_hidden(&self) -> bool {
        self.is_user_hidden.load(Ordering::Acquire)
    }

    pub fn set_session_locked(&self, locked: bool) {
        self.is_session_locked.store(locked, Ordering::Release);
    }

    pub fn is_session_locked(&self) -> bool {
        self.is_session_locked.load(Ordering::Acquire)
    }

    pub fn set_display_off(&self, off: bool) {
        self.is_display_off.store(off, Ordering::Release);
    }

    pub fn is_display_off(&self) -> bool {
        self.is_display_off.load(Ordering::Acquire)
    }

    pub fn set_battery_saver(&self, active: bool) {
        self.is_battery_saver.store(active, Ordering::Release);
    }

    pub fn is_battery_saver(&self) -> bool {
        self.is_battery_saver.load(Ordering::Acquire)
    }

    pub fn set_ghost_mode(&self, active: bool) {
        self.is_ghost_mode.store(active, Ordering::Release);
    }

    pub fn is_ghost_mode(&self) -> bool {
        self.is_ghost_mode.load(Ordering::Acquire)
    }

    pub fn set_interaction_busy(&self, busy: bool) {
        self.is_interaction_busy.store(busy, Ordering::Release);
    }

    pub fn is_interaction_busy(&self) -> bool {
        self.is_interaction_busy.load(Ordering::Acquire)
    }

    pub fn set_saved_docked_mode(&self, docked: bool) {
        self.saved_docked_mode.store(docked, Ordering::Release);
    }

    pub fn saved_docked_mode(&self) -> bool {
        self.saved_docked_mode.load(Ordering::Acquire)
    }

    pub fn set_saved_top_margin_px(&self, margin_px: i32) {
        self.saved_top_margin_px.store(margin_px, Ordering::Release);
    }

    pub fn saved_top_margin_px(&self) -> i32 {
        self.saved_top_margin_px.load(Ordering::Acquire)
    }

    pub fn set_monitor_mode(&self, mode: &str) {
        let normalized = if mode.eq_ignore_ascii_case("follow_cursor") {
            "follow_cursor"
        } else {
            "fixed"
        };
        if let Ok(mut guard) = self.monitor_mode.write() {
            *guard = normalized.to_owned();
        }
    }

    pub fn monitor_mode(&self) -> String {
        self.monitor_mode
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "fixed".to_owned())
    }

    pub fn set_active_monitor_id(&self, id: String) {
        let clean = id.trim();
        if let Ok(mut guard) = self.active_monitor_id.write() {
            *guard = if clean.is_empty() {
                "PRIMARY".to_owned()
            } else {
                clean.to_owned()
            };
        }
    }

    pub fn active_monitor_id(&self) -> String {
        self.active_monitor_id
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "PRIMARY".to_owned())
    }

    pub fn set_ide_process_names(&self, names: Vec<String>) {
        let clean: Vec<String> = names
            .into_iter()
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .collect();
        if let Ok(mut guard) = self.ide_process_names.write() {
            *guard = clean;
        }
    }

    pub fn ide_process_names(&self) -> Vec<String> {
        self.ide_process_names
            .read()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn set_saved_top_edge_offset_x(&self, offset_x: f64) {
        if let Ok(mut guard) = self.saved_top_edge_offset_x.write() {
            *guard = if offset_x.is_finite() { offset_x } else { 0.0 };
        }
    }

    pub fn saved_top_edge_offset_x(&self) -> f64 {
        self.saved_top_edge_offset_x
            .read()
            .map(|g| *g)
            .unwrap_or(0.0)
    }

    /// Returns `true` whenever the Island window must remain hidden and hit-testing should pause.
    pub fn should_hide_island(&self) -> bool {
        self.is_fullscreen_hidden()
            || self.is_user_hidden()
            || self.is_session_locked()
            || self.is_display_off()
    }

    /// Returns `true` whenever DXGI Desktop Duplication capture (`WBS-3.1`) must pause.
    pub fn should_pause_dxgi(&self) -> bool {
        self.should_hide_island() || self.is_battery_saver()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_hide_and_dxgi_pause_truth_table() {
        let flags = PlatformRuntimeFlags::new();
        assert!(!flags.should_hide_island());
        assert!(!flags.should_pause_dxgi());

        // Battery saver pauses DXGI without hiding the Island
        flags.set_battery_saver(true);
        assert!(!flags.should_hide_island());
        assert!(flags.should_pause_dxgi());
        flags.set_battery_saver(false);

        // Fullscreen hides Island and pauses DXGI
        flags.set_fullscreen_hidden(true);
        assert!(flags.should_hide_island());
        assert!(flags.should_pause_dxgi());
        flags.set_fullscreen_hidden(false);

        // User-hidden hides Island and pauses DXGI
        flags.set_user_hidden(true);
        assert!(flags.should_hide_island());
        assert!(flags.should_pause_dxgi());
        flags.set_user_hidden(false);

        // Session lock hides Island and pauses DXGI
        flags.set_session_locked(true);
        assert!(flags.should_hide_island());
        assert!(flags.should_pause_dxgi());
        flags.set_session_locked(false);

        // Display off hides Island and pauses DXGI
        flags.set_display_off(true);
        assert!(flags.should_hide_island());
        assert!(flags.should_pause_dxgi());
        flags.set_display_off(false);

        assert!(!flags.should_hide_island());
        assert!(!flags.should_pause_dxgi());
    }
}
