//! System-wide Global Hotkeys manager (`FR-D02`, `ASM-02`).
//!
//! Backed by `tauri-plugin-global-shortcut` and persisted in SQLite `hotkey_bindings`.
//! Validates modifier + key combinations, detects both SQLite duplicate bindings and OS-level
//! registration collisions, and rolls back to the previous working binding on failure.

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tracing::{debug, info, warn};

use crate::commands::window::toggle_user_island_visibility;
use crate::core::{
    CoreError, EventSeverity, HotkeyBinding, IslandSystemEvent, PlaybackAction, SystemEventType,
    EVENT_ISLAND_SYSTEM,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{hwnd_from_raw, set_window_visible_no_activate};
use crate::storage::repositories::settings::SettingsRepository;
use crate::storage::Database;
use crate::{tray, AppState};

pub const VALID_HOTKEY_ACTIONS: &[&str] = &[
    "SEARCH",
    "COMMAND",
    "NEXT",
    "PREV",
    "TOGGLE_ISLAND",
    "TOGGLE_LYRICS",
];

pub const DEFAULT_HOTKEYS: &[(&str, &str)] = &[
    ("SEARCH", "Ctrl+Shift+Space"),
    ("COMMAND", "Alt+Space"),
    ("NEXT", "Ctrl+Alt+Right"),
    ("PREV", "Ctrl+Alt+Left"),
    ("TOGGLE_ISLAND", "Ctrl+Alt+H"),
    ("TOGGLE_LYRICS", "Ctrl+Alt+L"),
];

/// Normalizes a shortcut string into canonical `Ctrl+Alt+Shift+Key` ordering and validates
/// that it contains at least one modifier plus a valid Tauri `Shortcut` key.
pub fn normalize_hotkey_string(raw: &str) -> Result<String, CoreError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(
            "Hotkey combination must not be empty".to_owned(),
        ));
    }

    let mut has_ctrl = false;
    let mut has_alt = false;
    let mut has_shift = false;
    let mut has_super = false;
    let mut key_token: Option<String> = None;

    for part in trimmed.split('+').map(str::trim).filter(|p| !p.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" | "commandorcontrol" | "cmdorctrl" => has_ctrl = true,
            "alt" | "option" => has_alt = true,
            "shift" => has_shift = true,
            "super" | "meta" | "win" | "cmd" | "command" => has_super = true,
            _ => {
                if key_token.is_some() {
                    return Err(CoreError::Validation(format!(
                        "Hotkey '{raw}' contains multiple primary keys"
                    )));
                }
                key_token = Some(canonicalize_key_token(part));
            }
        }
    }

    if !(has_ctrl || has_alt || has_shift || has_super) {
        return Err(CoreError::Validation(
            "Global hotkeys must include at least one modifier (Ctrl, Alt, or Shift)".to_owned(),
        ));
    }

    let Some(key) = key_token else {
        return Err(CoreError::Validation(
            "Global hotkey is missing a primary key".to_owned(),
        ));
    };

    let mut parts = Vec::new();
    if has_ctrl {
        parts.push("Ctrl".to_owned());
    }
    if has_alt {
        parts.push("Alt".to_owned());
    }
    if has_shift {
        parts.push("Shift".to_owned());
    }
    if has_super {
        parts.push("Super".to_owned());
    }
    parts.push(key);

    let normalized = parts.join("+");
    let _ = parse_tauri_shortcut(&normalized)?;
    Ok(normalized)
}

fn canonicalize_key_token(raw: &str) -> String {
    match raw.to_ascii_lowercase().as_str() {
        "space" | " " | "spacebar" => "Space".to_owned(),
        "arrowright" | "right" => "Right".to_owned(),
        "arrowleft" | "left" => "Left".to_owned(),
        "arrowup" | "up" => "Up".to_owned(),
        "arrowdown" | "down" => "Down".to_owned(),
        "enter" | "return" => "Enter".to_owned(),
        "tab" => "Tab".to_owned(),
        "backspace" => "Backspace".to_owned(),
        "delete" | "del" => "Delete".to_owned(),
        "home" => "Home".to_owned(),
        "end" => "End".to_owned(),
        "pageup" => "PageUp".to_owned(),
        "pagedown" => "PageDown".to_owned(),
        other if other.len() == 1 => other.to_ascii_uppercase(),
        other if other.starts_with('f') && other[1..].parse::<u8>().is_ok() => {
            other.to_ascii_uppercase()
        }
        _ => raw.to_owned(),
    }
}

/// Parses a normalized hotkey string into a `tauri_plugin_global_shortcut::Shortcut`.
pub fn parse_tauri_shortcut(normalized: &str) -> Result<Shortcut, CoreError> {
    Shortcut::from_str(normalized).map_err(|err| {
        CoreError::Validation(format!("Unsupported global shortcut '{normalized}': {err}"))
    })
}

/// Manages active OS global hotkey registrations and maps shortcut IDs to action codes.
#[derive(Default)]
pub struct HotkeyManager {
    /// Maps registered `Shortcut::id()` -> `action_id` (e.g. `"SEARCH"`).
    shortcut_to_action: Mutex<HashMap<u32, String>>,
    /// Maps `action_id` -> currently registered `Shortcut`.
    action_to_shortcut: Mutex<HashMap<String, Shortcut>>,
}

impl HotkeyManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Registers all enabled hotkeys from SQLite `hotkey_bindings` during startup.
    /// Individual OS registration collisions log a warning without crashing startup.
    pub fn register_all_from_db(&self, app: &AppHandle, db: &Database) {
        let bindings = match SettingsRepository::new(db).list_hotkeys() {
            Ok(list) => list,
            Err(err) => {
                warn!(error = %err, "Failed to load hotkey_bindings on startup");
                return;
            }
        };

        let gs = app.global_shortcut();
        let mut saw_command_binding = false;
        for binding in bindings {
            if binding.action_id.eq_ignore_ascii_case("COMMAND") {
                saw_command_binding = true;
            }
            if !binding.enabled {
                continue;
            }
            let Ok(normalized) = normalize_hotkey_string(&binding.shortcut) else {
                warn!(
                    action = %binding.action_id,
                    shortcut = %binding.shortcut,
                    "Skipping invalid persisted hotkey"
                );
                continue;
            };
            let Ok(shortcut) = parse_tauri_shortcut(&normalized) else {
                continue;
            };
            if let Err(err) = gs.register(shortcut) {
                warn!(
                    action = %binding.action_id,
                    shortcut = %normalized,
                    error = %err,
                    "Failed to register global hotkey (may conflict with another app)"
                );
                continue;
            }
            self.record_registration(&binding.action_id, shortcut);
            debug!(action = %binding.action_id, shortcut = %normalized, "Registered global hotkey");
        }
        if !saw_command_binding {
            if let Ok(shortcut) = parse_tauri_shortcut("Alt+Space") {
                match gs.register(shortcut) {
                    Ok(()) => {
                        self.record_registration("COMMAND", shortcut);
                        debug!("Registered default Alt+Space Quick Command Bar hotkey");
                    }
                    Err(err) => {
                        warn!(
                            error = %err,
                            "Alt+Space already in use by another app; continuing without global Command Bar hotkey"
                        );
                    }
                }
            }
        }
        info!("Global hotkeys hydrated from SQLite");
    }

    /// Updates a hotkey binding with duplicate detection and automatic rollback on OS collision.
    pub fn update_binding(
        &self,
        app: &AppHandle,
        db: &Database,
        action_id: &str,
        key_combination: &str,
        enabled: bool,
    ) -> Result<HotkeyBinding, CoreError> {
        let action = action_id.trim().to_ascii_uppercase();
        if !VALID_HOTKEY_ACTIONS.contains(&action.as_str()) {
            return Err(CoreError::Validation(format!(
                "Unknown hotkey action '{action_id}'"
            )));
        }

        let normalized = normalize_hotkey_string(key_combination)?;
        let new_shortcut = parse_tauri_shortcut(&normalized)?;

        let existing = SettingsRepository::new(db).list_hotkeys()?;
        if existing.iter().any(|b| {
            b.action_id != action
                && normalize_hotkey_string(&b.shortcut)
                    .map(|n| n.eq_ignore_ascii_case(&normalized))
                    .unwrap_or(false)
        }) {
            return Err(CoreError::HotkeyConflict(format!(
                "Shortcut '{normalized}' is already assigned to another action"
            )));
        }

        let gs = app.global_shortcut();
        let prev_shortcut = self.remove_registration(&action);
        if let Some(prev) = prev_shortcut {
            let _ = gs.unregister(prev);
        }

        if enabled {
            if let Err(err) = gs.register(new_shortcut) {
                warn!(
                    action = %action,
                    shortcut = %normalized,
                    error = %err,
                    "OS rejected global hotkey registration; rolling back"
                );
                if let Some(prev) = prev_shortcut {
                    if gs.register(prev).is_ok() {
                        self.record_registration(&action, prev);
                    }
                }
                return Err(CoreError::HotkeyConflict(format!(
                    "Shortcut '{normalized}' is already in use by another application"
                )));
            }
            self.record_registration(&action, new_shortcut);
        }

        let updated = HotkeyBinding {
            action_id: action,
            shortcut: normalized,
            enabled,
        };
        SettingsRepository::new(db).upsert_hotkey(&updated)?;
        Ok(updated)
    }

    /// Unregisters all active hotkeys, restores `ASM-02` defaults in SQLite, and re-registers.
    pub fn reset_defaults(
        &self,
        app: &AppHandle,
        db: &Database,
    ) -> Result<Vec<HotkeyBinding>, CoreError> {
        let gs = app.global_shortcut();
        let _ = gs.unregister_all();
        if let Ok(mut map) = self.shortcut_to_action.lock() {
            map.clear();
        }
        if let Ok(mut map) = self.action_to_shortcut.lock() {
            map.clear();
        }

        let repo = SettingsRepository::new(db);
        // Clear hotkey_bindings first via temporary unique pass to avoid swap collisions
        db.with_conn(|conn| {
            conn.execute("DELETE FROM hotkey_bindings", [])
                .map_err(|err| CoreError::Database(format!("Failed to clear hotkeys: {err}")))?;
            Ok(())
        })?;

        let mut defaults = Vec::with_capacity(DEFAULT_HOTKEYS.len());
        for &(action_id, shortcut) in DEFAULT_HOTKEYS {
            let binding = HotkeyBinding {
                action_id: action_id.to_owned(),
                shortcut: shortcut.to_owned(),
                enabled: true,
            };
            repo.upsert_hotkey(&binding)?;
            defaults.push(binding);
        }

        self.register_all_from_db(app, db);
        Ok(defaults)
    }

    pub fn lookup_action(&self, shortcut: &Shortcut) -> Option<String> {
        self.shortcut_to_action
            .lock()
            .ok()
            .and_then(|map| map.get(&shortcut.id()).cloned())
    }

    fn record_registration(&self, action_id: &str, shortcut: Shortcut) {
        if let Ok(mut map) = self.shortcut_to_action.lock() {
            map.insert(shortcut.id(), action_id.to_owned());
        }
        if let Ok(mut map) = self.action_to_shortcut.lock() {
            map.insert(action_id.to_owned(), shortcut);
        }
    }

    fn remove_registration(&self, action_id: &str) -> Option<Shortcut> {
        let prev = self
            .action_to_shortcut
            .lock()
            .ok()
            .and_then(|mut map| map.remove(action_id));
        if let Some(sc) = prev {
            if let Ok(mut map) = self.shortcut_to_action.lock() {
                map.remove(&sc.id());
            }
        }
        prev
    }
}

/// Dispatches an OS-level `ShortcutState::Pressed` event into playback, Island UI, or visibility.
pub fn handle_global_shortcut_event(app: &AppHandle, shortcut: &Shortcut, state: ShortcutState) {
    if state != ShortcutState::Pressed {
        return;
    }

    let Some(app_state) = app.try_state::<AppState>() else {
        return;
    };
    let Some(action) = app_state.hotkeys.lookup_action(shortcut) else {
        return;
    };

    debug!(action = %action, "Global hotkey pressed");

    match action.as_str() {
        "SEARCH" => {
            ensure_island_unhidden_by_user(app, &app_state);
            let _ = app.emit(
                EVENT_ISLAND_SYSTEM,
                IslandSystemEvent {
                    kind: SystemEventType::FocusSearch,
                    message: Some("SEARCH".to_owned()),
                    severity: Some(EventSeverity::Info),
                },
            );
        }
        "COMMAND" => {
            ensure_island_unhidden_by_user(app, &app_state);
            let _ = app.emit(
                EVENT_ISLAND_SYSTEM,
                IslandSystemEvent {
                    kind: SystemEventType::FocusCommand,
                    message: Some("COMMAND".to_owned()),
                    severity: Some(EventSeverity::Info),
                },
            );
        }
        "TOGGLE_LYRICS" => {
            ensure_island_unhidden_by_user(app, &app_state);
            let _ = app.emit(
                EVENT_ISLAND_SYSTEM,
                IslandSystemEvent {
                    kind: SystemEventType::ToggleLyrics,
                    message: Some("TOGGLE_LYRICS".to_owned()),
                    severity: Some(EventSeverity::Info),
                },
            );
        }
        "NEXT" => {
            let orch = std::sync::Arc::clone(&app_state.orchestrator);
            tauri::async_runtime::spawn(async move {
                let _ = orch.control(PlaybackAction::Next, None, None).await;
            });
        }
        "PREV" => {
            let orch = std::sync::Arc::clone(&app_state.orchestrator);
            tauri::async_runtime::spawn(async move {
                let _ = orch.control(PlaybackAction::Prev, None, None).await;
            });
        }
        "TOGGLE_ISLAND" => {
            let should_be_visible = toggle_user_island_visibility(&app_state.runtime_flags);
            let user_wants_shown = !app_state.runtime_flags.is_user_hidden();
            tray::sync_island_visible_menu_checked(app, user_wants_shown);
            #[cfg(target_os = "windows")]
            if let Some(island) = app.get_webview_window("island") {
                if let Ok(hwnd) = island.hwnd() {
                    let _ = set_window_visible_no_activate(
                        hwnd_from_raw(hwnd.0 as isize),
                        should_be_visible,
                    );
                }
            }
        }
        _ => {}
    }
}

fn ensure_island_unhidden_by_user(app: &AppHandle, state: &AppState) {
    if state.runtime_flags.is_user_hidden() {
        state.runtime_flags.set_user_hidden(false);
        tray::sync_island_visible_menu_checked(app, true);
        #[cfg(target_os = "windows")]
        if !state.runtime_flags.should_hide_island() {
            if let Some(island) = app.get_webview_window("island") {
                if let Ok(hwnd) = island.hwnd() {
                    let _ = set_window_visible_no_activate(hwnd_from_raw(hwnd.0 as isize), true);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_validates_global_hotkey_strings() {
        // Reorders modifiers into canonical Ctrl+Alt+Shift+Key
        assert_eq!(
            normalize_hotkey_string("shift + ctrl + space").expect("normalize"),
            "Ctrl+Shift+Space"
        );
        assert_eq!(
            normalize_hotkey_string("Alt+Control+ArrowRight").expect("normalize"),
            "Ctrl+Alt+Right"
        );
        assert_eq!(
            normalize_hotkey_string("ctrl+alt+h").expect("normalize"),
            "Ctrl+Alt+H"
        );

        // All ASM-02 defaults parse cleanly as Tauri Shortcuts
        for &(_action, sc) in DEFAULT_HOTKEYS {
            let norm = normalize_hotkey_string(sc).expect("default valid");
            parse_tauri_shortcut(&norm).expect("default parses as Shortcut");
        }

        // Bare key without modifiers rejected
        assert!(matches!(
            normalize_hotkey_string("A"),
            Err(CoreError::Validation(_))
        ));
        // Empty string rejected
        assert!(matches!(
            normalize_hotkey_string("   "),
            Err(CoreError::Validation(_))
        ));
        // Modifier-only without primary key rejected
        assert!(matches!(
            normalize_hotkey_string("Ctrl+Shift"),
            Err(CoreError::Validation(_))
        ));
    }
}
