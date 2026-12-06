use std::time::Duration;

use tauri::menu::{CheckMenuItem, MenuBuilder, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_autostart::ManagerExt;
use tracing::{info, warn};

use crate::commands::window::{
    apply_glass_mode, emit_glass_mode_event, toggle_user_island_visibility, StartupPreferences,
};
use crate::core::{
    CoreError, EventSeverity, GlassMode, IslandSystemEvent, SettingCategory, SystemEventType,
    EVENT_ISLAND_SYSTEM,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{hwnd_from_raw, set_window_visible_no_activate};
use crate::storage::repositories::settings::SettingsRepository;
use crate::AppState;

pub const TRAY_ID: &str = "main-tray";
const ID_OPEN_SETTINGS: &str = "tray_open_settings";
const ID_TOGGLE_ECO: &str = "tray_toggle_eco";
const ID_TOGGLE_ISLAND: &str = "tray_toggle_island";
const ID_AUTO_START: &str = "tray_auto_start";
const ID_CHECK_UPDATES: &str = "tray_check_updates";
const ID_QUIT: &str = "tray_quit";

pub struct TrayMenuState {
    pub eco_item: CheckMenuItem<Wry>,
    pub show_island_item: CheckMenuItem<Wry>,
    pub auto_start_item: CheckMenuItem<Wry>,
}

pub fn sync_eco_menu_checked(app: &AppHandle, checked: bool) {
    if let Some(tray_state) = app.try_state::<TrayMenuState>() {
        if let Err(err) = tray_state.eco_item.set_checked(checked) {
            warn!(error = %err, "Failed to sync Eco Mode tray checkbox");
        }
    }
}

pub fn sync_island_visible_menu_checked(app: &AppHandle, checked: bool) {
    if let Some(tray_state) = app.try_state::<TrayMenuState>() {
        if let Err(err) = tray_state.show_island_item.set_checked(checked) {
            warn!(error = %err, "Failed to sync Show Island tray checkbox");
        }
    }
}

pub fn sync_auto_start_menu_checked(app: &AppHandle, checked: bool) {
    if let Some(tray_state) = app.try_state::<TrayMenuState>() {
        if let Err(err) = tray_state.auto_start_item.set_checked(checked) {
            warn!(error = %err, "Failed to sync Auto-Start tray checkbox");
        }
    }
}

fn open_settings_window(app: &AppHandle) {
    if let Some(settings) = app.get_webview_window("settings") {
        if let Err(err) = settings.unminimize() {
            warn!(error = %err, "Failed to unminimize settings window");
        }
        if let Err(err) = settings.show() {
            warn!(error = %err, "Failed to show settings window");
        }
        if let Err(err) = settings.set_focus() {
            warn!(error = %err, "Failed to focus settings window");
        }
    }
}

pub fn setup_system_tray(app: &AppHandle, prefs: &StartupPreferences) -> Result<(), CoreError> {
    let icon = app.default_window_icon().cloned().ok_or_else(|| {
        CoreError::Internal("Default window icon not bundled for tray".to_owned())
    })?;

    let open_settings =
        MenuItem::with_id(app, ID_OPEN_SETTINGS, "Open Settings", true, None::<&str>).map_err(
            |err| CoreError::Internal(format!("Failed to create Open Settings item: {err}")),
        )?;

    let eco_item = CheckMenuItem::with_id(
        app,
        ID_TOGGLE_ECO,
        "Eco Glass Mode",
        true,
        prefs.glass_mode == GlassMode::Eco,
        None::<&str>,
    )
    .map_err(|err| CoreError::Internal(format!("Failed to create Eco Mode item: {err}")))?;

    let show_island_item = CheckMenuItem::with_id(
        app,
        ID_TOGGLE_ISLAND,
        "Show Dynamic Island",
        true,
        true,
        None::<&str>,
    )
    .map_err(|err| CoreError::Internal(format!("Failed to create Show Island item: {err}")))?;

    let auto_start_item = CheckMenuItem::with_id(
        app,
        ID_AUTO_START,
        "Start with Windows",
        true,
        prefs.auto_start,
        None::<&str>,
    )
    .map_err(|err| CoreError::Internal(format!("Failed to create Auto-Start item: {err}")))?;

    let check_updates = MenuItem::with_id(
        app,
        ID_CHECK_UPDATES,
        "Check for Updates...",
        true,
        None::<&str>,
    )
    .map_err(|err| CoreError::Internal(format!("Failed to create Check Updates item: {err}")))?;

    let separator = PredefinedMenuItem::separator(app)
        .map_err(|err| CoreError::Internal(format!("Failed to create separator: {err}")))?;

    let quit_item =
        MenuItem::with_id(app, ID_QUIT, "Quit GlassIsland Music", true, None::<&str>)
            .map_err(|err| CoreError::Internal(format!("Failed to create Quit item: {err}")))?;

    let menu = MenuBuilder::new(app)
        .item(&open_settings)
        .item(&eco_item)
        .item(&show_island_item)
        .item(&auto_start_item)
        .item(&check_updates)
        .item(&separator)
        .item(&quit_item)
        .build()
        .map_err(|err| CoreError::Internal(format!("Failed to build tray menu: {err}")))?;

    app.manage(TrayMenuState {
        eco_item,
        show_island_item,
        auto_start_item,
    });

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("GlassIsland Music")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app_handle, event| handle_menu_event(app_handle, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                open_settings_window(tray.app_handle());
            }
        })
        .build(app)
        .map_err(|err| CoreError::Internal(format!("Failed to build system tray icon: {err}")))?;

    Ok(())
}

fn handle_menu_event(app: &AppHandle, item_id: &str) {
    match item_id {
        ID_OPEN_SETTINGS => open_settings_window(app),
        ID_TOGGLE_ECO => {
            if let Some(state) = app.try_state::<AppState>() {
                let current = state
                    .glass_mode
                    .read()
                    .map(|g| *g)
                    .unwrap_or(GlassMode::Auto);
                let next_mode = if current == GlassMode::Eco {
                    GlassMode::Auto
                } else {
                    GlassMode::Eco
                };
                match apply_glass_mode(
                    &state.db,
                    &state.glass_mode,
                    &state.runtime_flags,
                    next_mode,
                ) {
                    Ok(response) => {
                        sync_eco_menu_checked(app, next_mode == GlassMode::Eco);
                        emit_glass_mode_event(app, &response);
                    }
                    Err(err) => warn!(error = %err, "Failed to toggle Eco Mode from tray"),
                }
            }
        }
        ID_TOGGLE_ISLAND => {
            if let Some(state) = app.try_state::<AppState>() {
                let should_be_visible = toggle_user_island_visibility(&state.runtime_flags);
                let user_wants_shown = !state.runtime_flags.is_user_hidden();
                if let Some(tray_state) = app.try_state::<TrayMenuState>() {
                    let _ = tray_state.show_island_item.set_checked(user_wants_shown);
                }
                #[cfg(target_os = "windows")]
                if let Some(island) = app.get_webview_window("island") {
                    if let Ok(hwnd) = island.hwnd() {
                        if let Err(err) = set_window_visible_no_activate(
                            hwnd_from_raw(hwnd.0 as isize),
                            should_be_visible,
                        ) {
                            warn!(error = %err, "Failed to toggle island visibility from tray");
                        }
                    }
                }
            }
        }
        ID_AUTO_START => {
            if let Some(state) = app.try_state::<AppState>() {
                let autolaunch = app.autolaunch();
                let currently_enabled = autolaunch.is_enabled().unwrap_or(false);
                let target_enabled = !currently_enabled;
                let op_result = if target_enabled {
                    autolaunch.enable()
                } else {
                    autolaunch.disable()
                };
                match op_result {
                    Ok(()) => {
                        if let Err(err) = SettingsRepository::new(&state.db).upsert(
                            "auto_start",
                            if target_enabled { "true" } else { "false" },
                            SettingCategory::Sys,
                        ) {
                            warn!(error = %err, "Failed to persist auto_start setting");
                        }
                        if let Some(tray_state) = app.try_state::<TrayMenuState>() {
                            let _ = tray_state.auto_start_item.set_checked(target_enabled);
                        }
                    }
                    Err(err) => {
                        warn!(error = %err, "Failed to toggle Windows auto-start");
                        if let Some(tray_state) = app.try_state::<TrayMenuState>() {
                            let _ = tray_state.auto_start_item.set_checked(currently_enabled);
                        }
                    }
                }
            }
        }
        ID_CHECK_UPDATES => {
            info!("Check for Updates triggered from system tray");
            let app_handle = app.clone();
            tauri::async_runtime::spawn(async move {
                let result = crate::updater::check_for_updates(&app_handle).await;
                let severity = match result.status {
                    crate::updater::UpdateCheckStatus::Error => EventSeverity::Warn,
                    _ => EventSeverity::Info,
                };
                let payload = IslandSystemEvent {
                    kind: SystemEventType::SplitPillToast,
                    message: Some(result.message),
                    severity: Some(severity),
                };
                if let Err(err) = app_handle.emit(EVENT_ISLAND_SYSTEM, payload) {
                    warn!(error = %err, "Failed to emit check-for-updates toast");
                }
            });
        }
        ID_QUIT => {
            info!("Quit requested from system tray; initiating graceful shutdown");
            if let Some(state) = app.try_state::<AppState>() {
                state.orchestrator.shutdown_flush();
                state.shutdown_token.cancel();
            }
            std::thread::sleep(Duration::from_millis(60));
            app.exit(0);
        }
        _ => {}
    }
}
