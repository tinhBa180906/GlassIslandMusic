use std::sync::atomic::{AtomicBool, Ordering};

/// Lock-free runtime visibility and power/session state shared across Win32 workers,
/// hit-testing, and future DXGI capture (`FR-A04`, `FR-B05`, `NFR-05`).
#[derive(Debug)]
pub struct PlatformRuntimeFlags {
    is_fullscreen_hidden: AtomicBool,
    fullscreen_hide_enabled: AtomicBool,
    is_user_hidden: AtomicBool,
    is_session_locked: AtomicBool,
    is_display_off: AtomicBool,
    is_battery_saver: AtomicBool,
    is_ghost_mode: AtomicBool,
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
