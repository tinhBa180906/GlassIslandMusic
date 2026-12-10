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
use crate::platform::windows::taskbar::{
    clamp_horizontal_offset, clamp_ratio, CursorAndMonitorGeometry, DockEdge, IslandAnchorConfig,
    IslandPlacementConfig, IslandPosition, TaskbarState,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::taskbar::{
    query_cursor_and_monitor_geometry, query_live_taskbar_state,
};
use crate::platform::windows::win32_window::DEFAULT_TOP_MARGIN_PX;
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{
    configure_island_window_with_anchor, configure_island_window_with_placement,
    configure_settings_window_chrome, get_cursor_pos, get_window_rect_and_dpi, hwnd_from_raw,
    set_focusable, set_ghost_click_through,
};
use crate::storage::repositories::settings::SettingsRepository;
use crate::storage::Database;
use crate::{tray, AppState};

pub const MIN_TOP_MARGIN_PX: i32 = 0;
pub const MAX_TOP_MARGIN_PX: i32 = 64;

#[derive(Debug, Clone, PartialEq)]
pub struct StartupPreferences {
    pub top_margin_px: i32,
    pub docked_mode: bool,
    pub glass_mode: GlassMode,
    pub auto_start: bool,
    pub target_monitor_id: String,
    pub island_position: IslandPosition,
    pub island_horizontal_offset_px: f64,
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

    let island_position = repo
        .get_by_key("island_position")
        .ok()
        .flatten()
        .map(|s| IslandPosition::parse(&s.value))
        .unwrap_or(IslandPosition::TopCenter);

    let island_horizontal_offset_px = repo
        .get_by_key("island_horizontal_offset_px")
        .ok()
        .flatten()
        .and_then(|s| s.value.trim().trim_matches('"').parse::<f64>().ok())
        .map(clamp_horizontal_offset)
        .unwrap_or(0.0);

    StartupPreferences {
        top_margin_px,
        docked_mode,
        glass_mode,
        auto_start,
        target_monitor_id,
        island_position,
        island_horizontal_offset_px,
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
    let effective_margin = effective_top_margin_px(docked, prefs.top_margin_px);

    #[cfg(target_os = "windows")]
    if let Some(island) = app.get_webview_window("island") {
        if let Ok(hwnd) = island.hwnd() {
            let placement = state
                .island_placement
                .read()
                .map(|p| *p)
                .unwrap_or_default();
            configure_island_window_with_placement(
                hwnd_from_raw(hwnd.0 as isize),
                &prefs.target_monitor_id,
                effective_margin,
                placement.position,
                placement.horizontal_offset_px,
            )
            .map_err(AppError::from)?;
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (&app, effective_margin);

    Ok(())
}

/// Persists `island_position` & `island_horizontal_offset_px`, updates the live taskbar monitor,
/// repositions the `600x360` overlay envelope cleanly without stealing focus, and returns current `TaskbarState`.
#[tauri::command(rename_all = "snake_case")]
pub fn set_island_position(
    position: String,
    horizontal_offset_px: f64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<TaskbarState> {
    let parsed_pos = IslandPosition::parse(&position);
    let clamped_offset = clamp_horizontal_offset(horizontal_offset_px);

    let repo = SettingsRepository::new(&state.db);
    repo.upsert("island_position", parsed_pos.as_str(), SettingCategory::Ui)
        .map_err(AppError::from)?;
    repo.upsert(
        "island_horizontal_offset_px",
        &format!("{clamped_offset:.0}"),
        SettingCategory::Ui,
    )
    .map_err(AppError::from)?;

    if let Ok(mut guard) = state.island_placement.write() {
        *guard = IslandPlacementConfig {
            position: parsed_pos,
            horizontal_offset_px: clamped_offset,
            anchor: None,
        };
    }

    let prefs = hydrate_startup_preferences(&state.db);
    let effective_margin = effective_top_margin_px(prefs.docked_mode, prefs.top_margin_px);

    #[cfg(target_os = "windows")]
    {
        if let Some(island) = app.get_webview_window("island") {
            if let Ok(hwnd) = island.hwnd() {
                let native_hwnd = hwnd_from_raw(hwnd.0 as isize);
                configure_island_window_with_placement(
                    native_hwnd,
                    &prefs.target_monitor_id,
                    effective_margin,
                    parsed_pos,
                    clamped_offset,
                )
                .map_err(AppError::from)?;
                return Ok(query_live_taskbar_state(native_hwnd));
            }
        }
        Ok(TaskbarState::default())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (&app, effective_margin);
        Ok(TaskbarState::default())
    }
}

/// Returns the live Windows Taskbar auto-hide & thickness state for the Island's monitor.
#[tauri::command(rename_all = "snake_case")]
pub fn get_taskbar_state(app: AppHandle) -> AppResult<TaskbarState> {
    #[cfg(target_os = "windows")]
    {
        if let Some(island) = app.get_webview_window("island") {
            if let Ok(hwnd) = island.hwnd() {
                return Ok(query_live_taskbar_state(hwnd_from_raw(hwnd.0 as isize)));
            }
        }
        Ok(TaskbarState::default())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Ok(TaskbarState::default())
    }
}

/// Returns live screen cursor coordinates & active monitor bounds for smooth drag-to-move (`FEAT-3.9.0`).
#[tauri::command(rename_all = "snake_case")]
pub fn get_cursor_and_monitor_geometry(app: AppHandle) -> AppResult<CursorAndMonitorGeometry> {
    #[cfg(target_os = "windows")]
    {
        if let Some(island) = app.get_webview_window("island") {
            if let Ok(hwnd) = island.hwnd() {
                return Ok(query_cursor_and_monitor_geometry(hwnd_from_raw(
                    hwnd.0 as isize,
                )));
            }
        }
        Ok(CursorAndMonitorGeometry {
            cursor_x: 0,
            cursor_y: 0,
            monitor_left: 0,
            monitor_top: 0,
            monitor_right: 1920,
            monitor_bottom: 1080,
            dpi_scale: 1.0,
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Ok(CursorAndMonitorGeometry {
            cursor_x: 0,
            cursor_y: 0,
            monitor_left: 0,
            monitor_top: 0,
            monitor_right: 1920,
            monitor_bottom: 1080,
            dpi_scale: 1.0,
        })
    }
}

/// Repositions the Island HWND smoothly to any 4-edge anchor (`top`, `bottom`, `left`, `right`)
/// or free-floating coordinate ratio (`FEAT-3.9.0`) without stealing focus or breaking `HOTFIX-1.3.2`.
#[tauri::command(rename_all = "snake_case")]
pub fn set_island_anchor(
    dock_edge: String,
    edge_offset_ratio: f64,
    is_floating_free: bool,
    x_ratio: f64,
    y_ratio: f64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<TaskbarState> {
    let parsed_edge = DockEdge::parse(&dock_edge);
    let anchor = IslandAnchorConfig {
        dock_edge: parsed_edge,
        edge_offset_ratio: clamp_ratio(edge_offset_ratio, 0.0, 1.0),
        is_floating_free,
        x_ratio: clamp_ratio(x_ratio, 0.0, 1.0),
        y_ratio: clamp_ratio(y_ratio, 0.0, 1.0),
    };

    if let Ok(mut guard) = state.island_placement.write() {
        guard.anchor = Some(anchor);
    }

    let prefs = hydrate_startup_preferences(&state.db);
    let effective_margin = effective_top_margin_px(prefs.docked_mode, prefs.top_margin_px);

    #[cfg(target_os = "windows")]
    {
        if let Some(island) = app.get_webview_window("island") {
            if let Ok(hwnd) = island.hwnd() {
                let native_hwnd = hwnd_from_raw(hwnd.0 as isize);
                configure_island_window_with_anchor(
                    native_hwnd,
                    &prefs.target_monitor_id,
                    effective_margin,
                    anchor,
                )
                .map_err(AppError::from)?;
                return Ok(query_live_taskbar_state(native_hwnd));
            }
        }
        Ok(TaskbarState::default())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (&app, effective_margin);
        Ok(TaskbarState::default())
    }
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
