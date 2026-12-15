use std::sync::RwLock;

use tauri::{AppHandle, Emitter, Manager, State};
use tracing::warn;

use crate::core::{
    AppError, AppResult, CoreError, EffectiveGlassMode, EventSeverity, GlassMode, IslandBounds,
    IslandSystemEvent, MonitorInfo, SetGlassModeResponse, SettingCategory, SystemEventType,
    EVENT_ISLAND_SYSTEM,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::hit_test::{is_cursor_inside_pill, HIT_TEST_MARGIN_LOGICAL_PX};
use crate::platform::windows::runtime_flags::PlatformRuntimeFlags;
use crate::platform::windows::win32_window::DEFAULT_TOP_MARGIN_PX;
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{
    configure_island_window_for_monitor, configure_settings_window_chrome, get_cursor_pos,
    get_window_rect_and_dpi, hwnd_from_raw, move_island_top_edge_horizontal, set_focusable,
    set_ghost_click_through,
};
use crate::storage::repositories::settings::SettingsRepository;
use crate::storage::Database;
use crate::{tray, AppState};

pub const MIN_TOP_MARGIN_PX: i32 = 0;
pub const MAX_TOP_MARGIN_PX: i32 = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartupPreferences {
    pub top_margin_px: i32,
    pub docked_mode: bool,
    pub glass_mode: GlassMode,
    pub auto_start: bool,
    pub target_monitor_id: String,
}

/// Returns `0` when Docked Notch mode is active, or the clamped `saved_top_margin_px`
/// when Floating Pill mode is active.
pub fn effective_top_margin_px(docked_mode: bool, saved_top_margin_px: i32) -> i32 {
    if docked_mode {
        0
    } else {
        saved_top_margin_px.clamp(MIN_TOP_MARGIN_PX, MAX_TOP_MARGIN_PX)
    }
}

pub fn glass_mode_to_str(mode: GlassMode) -> &'static str {
    match mode {
        GlassMode::Auto => "AUTO",
        GlassMode::Liquid => "LIQUID",
        GlassMode::Eco => "ECO",
    }
}

pub fn parse_glass_mode(raw: &str) -> GlassMode {
    let cleaned = raw.trim().trim_matches('"').to_ascii_uppercase();
    match cleaned.as_str() {
        "LIQUID" => GlassMode::Liquid,
        "ECO" => GlassMode::Eco,
        _ => GlassMode::Auto,
    }
}

/// Hydrates startup preferences (`top_margin_px`, `glass_mode`, `auto_start`) from SQLite.
pub fn hydrate_startup_preferences(db: &Database) -> StartupPreferences {
    let repo = SettingsRepository::new(db);

    let top_margin_px = repo
        .get_by_key("top_margin_px")
        .ok()
        .flatten()
        .and_then(|s| s.value.trim().trim_matches('"').parse::<i32>().ok())
        .map_or(DEFAULT_TOP_MARGIN_PX, |v| {
            v.clamp(MIN_TOP_MARGIN_PX, MAX_TOP_MARGIN_PX)
        });

    let docked_mode = repo
        .get_by_key("docked_mode")
        .ok()
        .flatten()
        .map(|s| {
            !s.value
                .trim()
                .trim_matches('"')
                .eq_ignore_ascii_case("false")
        })
        .unwrap_or(true);

    let glass_mode = repo
        .get_by_key("glass_mode")
        .ok()
        .flatten()
        .map_or(GlassMode::Auto, |s| parse_glass_mode(&s.value));

    let auto_start = repo
        .get_by_key("auto_start")
        .ok()
        .flatten()
        .map(|s| {
            s.value
                .trim()
                .trim_matches('"')
                .eq_ignore_ascii_case("true")
        })
        .unwrap_or(false);

    let target_monitor_id = repo
        .get_by_key("target_monitor_id")
        .ok()
        .flatten()
        .map(|s| s.value.trim().trim_matches('"').to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "PRIMARY".to_owned());

    StartupPreferences {
        top_margin_px,
        docked_mode,
        glass_mode,
        auto_start,
        target_monitor_id,
    }
}

/// Persists `glass_mode` in SQLite, updates shared state, and computes effective Liquid vs Eco mode.
pub fn apply_glass_mode(
    db: &Database,
    current_mode: &RwLock<GlassMode>,
    runtime_flags: &PlatformRuntimeFlags,
    new_mode: GlassMode,
) -> Result<SetGlassModeResponse, CoreError> {
    SettingsRepository::new(db).upsert(
        "glass_mode",
        glass_mode_to_str(new_mode),
        SettingCategory::Ui,
    )?;

    {
        let mut guard = current_mode
            .write()
            .map_err(|err| CoreError::Internal(format!("glass_mode lock poisoned: {err}")))?;
        *guard = new_mode;
    }

    let (effective, reason) = match new_mode {
        GlassMode::Eco => (
            EffectiveGlassMode::Eco,
            Some("Eco Mode selected by user".to_owned()),
        ),
        GlassMode::Auto if runtime_flags.is_battery_saver() => (
            EffectiveGlassMode::Eco,
            Some("Windows Battery Saver active".to_owned()),
        ),
        GlassMode::Auto | GlassMode::Liquid => (EffectiveGlassMode::Liquid, None),
    };

    Ok(SetGlassModeResponse {
        requested: new_mode,
        effective,
        reason,
    })
}

/// Toggles the user-initiated Island hide flag and returns whether the Island should now be visible.
pub fn toggle_user_island_visibility(runtime_flags: &PlatformRuntimeFlags) -> bool {
    let next_hidden = !runtime_flags.is_user_hidden();
    runtime_flags.set_user_hidden(next_hidden);
    !runtime_flags.should_hide_island()
}

pub fn emit_glass_mode_event(app: &AppHandle, response: &SetGlassModeResponse) {
    let is_eco = response.effective == EffectiveGlassMode::Eco;
    let payload = IslandSystemEvent {
        kind: SystemEventType::GlassModeFallback,
        message: response.reason.clone().or_else(|| {
            Some(if is_eco {
                "Eco Glass Mode active".to_owned()
            } else {
                "Liquid Glass Mode active".to_owned()
            })
        }),
        severity: Some(if is_eco {
            EventSeverity::Warn
        } else {
            EventSeverity::Info
        }),
    };
    if let Err(err) = app.emit(EVENT_ISLAND_SYSTEM, payload) {
        warn!(error = %err, "Failed to emit glass mode system event");
    }
}

#[tauri::command(rename_all = "snake_case")]
pub fn update_island_bounds(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    needs_focus: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let prev_needs_focus = state.island_bounds.snapshot().needs_focus;
    let bounds = IslandBounds {
        x,
        y,
        width,
        height,
        needs_focus,
    };
    state.island_bounds.update(bounds).map_err(AppError::from)?;

    if needs_focus {
        state.runtime_flags.set_ghost_mode(false);
    }

    #[cfg(target_os = "windows")]
    if prev_needs_focus != needs_focus {
        if let Some(island) = app.get_webview_window("island") {
            if let Ok(hwnd) = island.hwnd() {
                let native_hwnd = hwnd_from_raw(hwnd.0 as isize);
                let cursor_inside = if needs_focus {
                    true
                } else {
                    match (get_cursor_pos(), get_window_rect_and_dpi(native_hwnd)) {
                        (Ok((cx, cy)), Ok((win_x, win_y, dpi_scale))) => is_cursor_inside_pill(
                            cx,
                            cy,
                            win_x,
                            win_y,
                            dpi_scale,
                            &bounds,
                            HIT_TEST_MARGIN_LOGICAL_PX,
                        ),
                        _ => false,
                    }
                };
                if let Err(err) = set_focusable(native_hwnd, needs_focus, cursor_inside) {
                    warn!(error = %err, "Failed to update island focusable state");
                }
            }
            if needs_focus {
                if let Err(err) = island.set_focus() {
                    warn!(error = %err, "Failed to focus island webview window");
                }
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (&app, prev_needs_focus);

    Ok(())
}

/// Persists `docked_mode` in SQLite and repositions the Island HWND flush at `y = 0`
/// (`monitor_top`) when `docked == true`, or restores it to `monitor_top + saved_top_margin_px`
/// when `docked == false`, leaving the persisted `top_margin_px` setting untouched.
#[tauri::command(rename_all = "snake_case")]
pub fn window_set_docked_mode(
    docked: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<()> {
    SettingsRepository::new(&state.db)
        .upsert(
            "docked_mode",
            if docked { "true" } else { "false" },
            SettingCategory::Ui,
        )
        .map_err(AppError::from)?;

    let prefs = hydrate_startup_preferences(&state.db);
    state.runtime_flags.set_saved_docked_mode(docked);
    state
        .runtime_flags
        .set_saved_top_margin_px(prefs.top_margin_px);
    let effective_margin = effective_top_margin_px(docked, prefs.top_margin_px);
    let active_mon = state.runtime_flags.active_monitor_id();

    #[cfg(target_os = "windows")]
    if let Some(island) = app.get_webview_window("island") {
        if let Ok(hwnd) = island.hwnd() {
            configure_island_window_for_monitor(
                hwnd_from_raw(hwnd.0 as isize),
                &active_mon,
                effective_margin,
            )
            .map_err(AppError::from)?;
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (&app, effective_margin, active_mon);

    Ok(())
}

/// Repositions the Island HWND strictly horizontally along the top edge (`monitor_top`)
/// with monitor-edge clamping, center-snap (`±12px`), and `SWP_NOACTIVATE` (`FEAT-3.7.3`).
/// Returns the final clamped & snapped logical `offset_x`.
#[tauri::command(rename_all = "snake_case")]
pub fn set_island_top_edge_offset(
    offset_x: f64,
    visible_width: f64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<f64> {
    let active_mon = state.runtime_flags.active_monitor_id();
    #[cfg(target_os = "windows")]
    if let Some(island) = app.get_webview_window("island") {
        if let Ok(hwnd) = island.hwnd() {
            let applied = move_island_top_edge_horizontal(
                hwnd_from_raw(hwnd.0 as isize),
                &active_mon,
                offset_x,
                visible_width,
            )
            .map_err(AppError::from)?;
            state.runtime_flags.set_saved_top_edge_offset_x(applied);
            return Ok(applied);
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (&app, &active_mon, visible_width);

    let safe = if offset_x.is_finite() { offset_x } else { 0.0 };
    state.runtime_flags.set_saved_top_edge_offset_x(safe);
    Ok(safe)
}

/// Toggles Ghost Click-Through mode (`WS_EX_TRANSPARENT | WS_EX_NOACTIVATE`) on the Island HWND,
/// synchronized with `PlatformRuntimeFlags` so the 16ms hit-test worker respects ghost state.
#[tauri::command(rename_all = "snake_case")]
pub fn window_set_ghost_mode(
    enabled: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let effective = enabled && !state.island_bounds.snapshot().needs_focus;
    state.runtime_flags.set_ghost_mode(effective);

    #[cfg(target_os = "windows")]
    if let Some(island) = app.get_webview_window("island") {
        if let Ok(hwnd) = island.hwnd() {
            let native_hwnd = hwnd_from_raw(hwnd.0 as isize);
            let cursor_inside = if effective {
                false
            } else {
                match (get_cursor_pos(), get_window_rect_and_dpi(native_hwnd)) {
                    (Ok((cx, cy)), Ok((win_x, win_y, dpi_scale))) => is_cursor_inside_pill(
                        cx,
                        cy,
                        win_x,
                        win_y,
                        dpi_scale,
                        &state.island_bounds.snapshot(),
                        HIT_TEST_MARGIN_LOGICAL_PX,
                    ),
                    _ => false,
                }
            };
            set_ghost_click_through(native_hwnd, effective, cursor_inside)
                .map_err(AppError::from)?;
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (&app, effective);

    Ok(())
}

/// Configures the on-demand Windows `WH_KEYBOARD_LL` OSD replacement hook (`FEAT-3.8.0`).
/// When both flags are `false`, the hook is completely uninstalled with zero keyboard interception.
#[tauri::command(rename_all = "snake_case")]
pub fn set_native_osd_replacement(
    replace_volume_osd: bool,
    brightness_hotkey_enabled: bool,
    app: AppHandle,
) -> AppResult<()> {
    #[cfg(target_os = "windows")]
    {
        crate::platform::windows::osd_key_hook::configure(
            &app,
            replace_volume_osd,
            brightness_hotkey_enabled,
        )
        .map_err(AppError::from)?;
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (&app, replace_volume_osd, brightness_hotkey_enabled);

    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn set_glass_mode(
    mode: GlassMode,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<SetGlassModeResponse> {
    let response = apply_glass_mode(&state.db, &state.glass_mode, &state.runtime_flags, mode)
        .map_err(AppError::from)?;
    emit_glass_mode_event(&app, &response);
    tray::sync_eco_menu_checked(&app, mode == GlassMode::Eco);
    Ok(response)
}

async fn enumerate_monitors_dto() -> AppResult<Vec<MonitorInfo>> {
    #[cfg(target_os = "windows")]
    {
        let descriptors = tokio::task::spawn_blocking(
            crate::platform::windows::monitors::enumerate_physical_monitors,
        )
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!("spawn_blocking failed: {err}")))
        })?
        .map_err(AppError::from)?;
        Ok(descriptors.into_iter().map(|d| d.info).collect())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(Vec::new())
    }
}

/// Lists all connected physical monitors with Per-Monitor DPI v2 scale factors (`FR-A06`).
#[tauri::command(rename_all = "snake_case")]
pub async fn list_monitors() -> AppResult<Vec<MonitorInfo>> {
    enumerate_monitors_dto().await
}

/// Alias for `list_monitors` matching `get_monitors` callers.
#[tauri::command(rename_all = "snake_case")]
pub async fn get_monitors() -> AppResult<Vec<MonitorInfo>> {
    enumerate_monitors_dto().await
}

/// Switches multi-monitor routing between `"fixed"` (pinned to `monitor_id` with Primary fallback)
/// and `"follow_cursor"` (gliding with 350ms dwell hysteresis) (`FEAT-3.9.0`).
#[tauri::command(rename_all = "snake_case")]
pub async fn set_monitor_routing(
    mode: String,
    monitor_id: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<MonitorInfo> {
    let normalized_mode = if mode.trim().eq_ignore_ascii_case("follow_cursor") {
        "follow_cursor"
    } else {
        "fixed"
    };
    state.runtime_flags.set_monitor_mode(normalized_mode);

    let requested_id = monitor_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("PRIMARY")
        .to_owned();

    if normalized_mode == "fixed" {
        let _ = SettingsRepository::new(&state.db).upsert(
            "target_monitor_id",
            &requested_id,
            SettingCategory::Ui,
        );
    }

    let prefs = hydrate_startup_preferences(&state.db);
    state.runtime_flags.set_saved_docked_mode(prefs.docked_mode);
    state
        .runtime_flags
        .set_saved_top_margin_px(prefs.top_margin_px);
    let effective_margin = effective_top_margin_px(prefs.docked_mode, prefs.top_margin_px);

    #[cfg(target_os = "windows")]
    {
        let descriptors = tokio::task::spawn_blocking(
            crate::platform::windows::monitors::enumerate_physical_monitors,
        )
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!("spawn_blocking failed: {err}")))
        })?
        .map_err(AppError::from)?;

        let target_lookup = if normalized_mode == "follow_cursor" {
            crate::platform::windows::monitors::get_cursor_monitor_id()
                .unwrap_or_else(|| requested_id.clone())
        } else {
            requested_id.clone()
        };

        let resolved = crate::platform::windows::monitors::resolve_target_monitor(
            &descriptors,
            &target_lookup,
        )
        .cloned()
        .ok_or_else(|| AppError::from(CoreError::Win32("No displays detected".to_owned())))?;

        state
            .runtime_flags
            .set_active_monitor_id(resolved.info.monitor_id.clone());

        if let Some(island) = app.get_webview_window("island") {
            if let Ok(hwnd) = island.hwnd() {
                let native_hwnd = hwnd_from_raw(hwnd.0 as isize);
                configure_island_window_for_monitor(
                    native_hwnd,
                    &resolved.info.monitor_id,
                    effective_margin,
                )
                .map_err(AppError::from)?;
                let saved_offset = state.runtime_flags.saved_top_edge_offset_x();
                if saved_offset.abs() > 0.5 {
                    let _ = move_island_top_edge_horizontal(
                        native_hwnd,
                        &resolved.info.monitor_id,
                        saved_offset,
                        280.0,
                    );
                }
            }
        }
        Ok(resolved.info)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (&app, effective_margin);
        Ok(MonitorInfo {
            monitor_id: requested_id,
            name: "Display 1 (Primary)".to_owned(),
            width_px: 1920,
            height_px: 1080,
            dpi_scale: 1.0,
            is_primary: true,
        })
    }
}

/// Updates live context-aware auto rules (`autoHideOnFullscreen` and `ideProcessNames`) (`FEAT-3.9.0`).
#[tauri::command(rename_all = "snake_case")]
pub fn set_context_rules(
    auto_hide_on_fullscreen: bool,
    ide_process_names: Vec<String>,
    state: State<'_, AppState>,
) -> AppResult<()> {
    state
        .runtime_flags
        .set_fullscreen_hide_enabled(auto_hide_on_fullscreen);
    state.runtime_flags.set_ide_process_names(ide_process_names);
    let _ = SettingsRepository::new(&state.db).upsert(
        "fullscreen_hide",
        if auto_hide_on_fullscreen {
            "true"
        } else {
            "false"
        },
        SettingCategory::Ui,
    );
    Ok(())
}

/// Pauses `follow_cursor` monitor switching while the Island is expanded or being dragged (`FEAT-3.9.0`).
#[tauri::command(rename_all = "snake_case")]
pub fn set_island_interaction_busy(busy: bool, state: State<'_, AppState>) -> AppResult<()> {
    state.runtime_flags.set_interaction_busy(busy);
    Ok(())
}

/// Shows, unminimizes, and focuses the Settings window cleanly from the Dynamic Island.
#[tauri::command(rename_all = "snake_case")]
pub fn open_settings(app: AppHandle) -> AppResult<()> {
    if let Some(settings) = app.get_webview_window("settings") {
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = settings.hwnd() {
            configure_settings_window_chrome(hwnd_from_raw(hwnd.0 as isize));
        }
        let _ = settings.unminimize();
        settings.show().map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "Failed to show settings: {err}"
            )))
        })?;
        let _ = settings.set_focus();
    }
    Ok(())
}

const MAX_ARTWORK_BYTES: usize = 2 * 1024 * 1024;
const ALLOWED_ARTWORK_HOST_SUFFIXES: &[&str] = &[
    "ggpht.com",
    "googleusercontent.com",
    "ytimg.com",
    "sndcdn.com",
    "scdn.co",
    "spotifycdn.com",
    "youtube.com",
];

fn is_allowed_artwork_url(raw: &str) -> Result<url::Url, CoreError> {
    let parsed = url::Url::parse(raw.trim())
        .map_err(|_| CoreError::Validation("Invalid artwork URL".to_owned()))?;
    if parsed.scheme() != "https" {
        return Err(CoreError::Validation(
            "Artwork URL must use https".to_owned(),
        ));
    }
    let host = parsed
        .host_str()
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let allowed = ALLOWED_ARTWORK_HOST_SUFFIXES
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")));
    if !allowed {
        return Err(CoreError::Validation(
            "Artwork host is not in music CDN allowlist".to_owned(),
        ));
    }
    Ok(parsed)
}

/// CORS-safe artwork byte proxy for dynamic palette extraction (`<= 2 MB`, music CDN allowlist).
#[tauri::command(rename_all = "snake_case")]
pub async fn fetch_artwork_bytes(url: String) -> AppResult<Vec<u8>> {
    let parsed = is_allowed_artwork_url(&url).map_err(AppError::from)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|err| AppError::from(CoreError::Network(format!("HTTP client error: {err}"))))?;

    let resp = client.get(parsed).send().await.map_err(|err| {
        AppError::from(CoreError::Network(format!("Artwork fetch failed: {err}")))
    })?;

    if !resp.status().is_success() {
        return Err(AppError::from(CoreError::Network(format!(
            "Artwork HTTP {}",
            resp.status().as_u16()
        ))));
    }

    if let Some(len) = resp.content_length() {
        if len as usize > MAX_ARTWORK_BYTES {
            return Err(AppError::from(CoreError::Validation(
                "Artwork exceeds 2 MB limit".to_owned(),
            )));
        }
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|err| AppError::from(CoreError::Network(format!("Artwork read failed: {err}"))))?;
    if bytes.len() > MAX_ARTWORK_BYTES {
        return Err(AppError::from(CoreError::Validation(
            "Artwork exceeds 2 MB limit".to_owned(),
        )));
    }
    Ok(bytes.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apply_glass_mode_persists_and_evaluates_battery_saver() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let mode_lock = RwLock::new(GlassMode::Auto);
        let flags = PlatformRuntimeFlags::new();

        // ECO mode forces Eco regardless of battery saver
        let eco_res = apply_glass_mode(&db, &mode_lock, &flags, GlassMode::Eco).expect("set ECO");
        assert_eq!(eco_res.requested, GlassMode::Eco);
        assert_eq!(eco_res.effective, EffectiveGlassMode::Eco);
        assert_eq!(
            SettingsRepository::new(&db)
                .get_by_key("glass_mode")
                .expect("read")
                .expect("exists")
                .value,
            "ECO"
        );

        // AUTO without battery saver -> Liquid
        let auto_ac = apply_glass_mode(&db, &mode_lock, &flags, GlassMode::Auto).expect("set AUTO");
        assert_eq!(auto_ac.effective, EffectiveGlassMode::Liquid);

        // AUTO with battery saver -> Eco
        flags.set_battery_saver(true);
        let auto_bat =
            apply_glass_mode(&db, &mode_lock, &flags, GlassMode::Auto).expect("set AUTO bat");
        assert_eq!(auto_bat.effective, EffectiveGlassMode::Eco);

        // LIQUID overrides battery saver
        let liq_bat =
            apply_glass_mode(&db, &mode_lock, &flags, GlassMode::Liquid).expect("set LIQUID");
        assert_eq!(liq_bat.effective, EffectiveGlassMode::Liquid);
    }

    #[test]
    fn toggle_user_island_visibility_respects_fullscreen_flag() {
        let flags = PlatformRuntimeFlags::new();

        // Hide by user -> should not be visible
        assert!(!toggle_user_island_visibility(&flags));
        assert!(flags.is_user_hidden());

        // Enter fullscreen while hidden; then user toggles Show -> still hidden due to fullscreen
        flags.set_fullscreen_hidden(true);
        assert!(!toggle_user_island_visibility(&flags));
        assert!(!flags.is_user_hidden());
        assert!(flags.should_hide_island());

        // Exit fullscreen -> now visible
        flags.set_fullscreen_hidden(false);
        assert!(!flags.should_hide_island());
    }

    #[test]
    fn hydrates_and_clamps_startup_preferences() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let defaults = hydrate_startup_preferences(&db);
        assert_eq!(defaults.top_margin_px, 8);
        assert!(defaults.docked_mode);
        assert_eq!(
            effective_top_margin_px(defaults.docked_mode, defaults.top_margin_px),
            0
        );
        assert_eq!(effective_top_margin_px(false, defaults.top_margin_px), 8);
        assert_eq!(defaults.glass_mode, GlassMode::Auto);
        assert!(!defaults.auto_start);

        let repo = SettingsRepository::new(&db);
        repo.upsert("top_margin_px", "999", SettingCategory::Ui)
            .expect("set high margin");
        repo.upsert("docked_mode", "false", SettingCategory::Ui)
            .expect("set floating mode");
        repo.upsert("glass_mode", "\"ECO\"", SettingCategory::Ui)
            .expect("set quoted ECO");
        repo.upsert("auto_start", "true", SettingCategory::Sys)
            .expect("set auto_start");

        let hydrated = hydrate_startup_preferences(&db);
        assert_eq!(hydrated.top_margin_px, MAX_TOP_MARGIN_PX);
        assert!(!hydrated.docked_mode);
        assert_eq!(
            effective_top_margin_px(hydrated.docked_mode, hydrated.top_margin_px),
            MAX_TOP_MARGIN_PX
        );
        assert_eq!(hydrated.glass_mode, GlassMode::Eco);
        assert!(hydrated.auto_start);

        repo.upsert("top_margin_px", "-10", SettingCategory::Ui)
            .expect("set negative margin");
        assert_eq!(
            hydrate_startup_preferences(&db).top_margin_px,
            MIN_TOP_MARGIN_PX
        );
    }
}
