use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_autostart::ManagerExt;
use tracing::{info, warn};

use crate::commands::window::{
    apply_glass_mode, effective_top_margin_px, emit_glass_mode_event, hydrate_startup_preferences,
    parse_glass_mode, MAX_TOP_MARGIN_PX, MIN_TOP_MARGIN_PX,
};
use crate::core::ipc::StorageClearCacheResponse;
use crate::core::{
    AppError, AppResult, CoreError, EventSeverity, GlassMode, HotkeyBinding, IslandSystemEvent,
    ProviderKind, SettingCategory, SystemEventType, EVENT_ISLAND_SYSTEM,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{
    configure_island_window_for_monitor, hwnd_from_raw, DEFAULT_TOP_MARGIN_PX,
};
use crate::storage::maintenance::{clear_cache, factory_reset, LAST_CLEANUP_SETTING_KEY};
use crate::storage::repositories::settings::SettingsRepository;
use crate::storage::{Database, SecretVault};
use crate::updater::{check_for_updates, install_available_update, UpdateCheckResult};
use crate::{tray, AppState};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SettingsBundleResponse {
    pub settings: HashMap<String, String>,
    pub hotkeys: Vec<HotkeyBinding>,
    pub dxgi_supported: bool,
}

/// Validates and normalizes a setting value before persisting to SQLite.
pub fn validate_and_normalize_setting(key: &str, value: &str) -> Result<String, CoreError> {
    let trimmed = value.trim();
    match key {
        "top_margin_px" => {
            let parsed = trimmed.parse::<i32>().map_err(|_| {
                CoreError::Validation("top_margin_px must be an integer".to_owned())
            })?;
            Ok(parsed
                .clamp(MIN_TOP_MARGIN_PX, MAX_TOP_MARGIN_PX)
                .to_string())
        }
        "glass_mode" => {
            let upper = trimmed.to_ascii_uppercase();
            match upper.as_str() {
                "AUTO" | "LIQUID" | "ECO" => Ok(upper),
                _ => Err(CoreError::Validation(format!(
                    "Invalid glass_mode '{value}' (expected AUTO, LIQUID, or ECO)"
                ))),
            }
        }
        "fullscreen_hide" | "auto_start" | "sc_preview_auto_crossmatch" => {
            if trimmed.eq_ignore_ascii_case("true") {
                Ok("true".to_owned())
            } else if trimmed.eq_ignore_ascii_case("false") {
                Ok("false".to_owned())
            } else {
                Err(CoreError::Validation(format!(
                    "Boolean setting '{key}' must be 'true' or 'false'"
                )))
            }
        }
        "target_monitor_id" => {
            if trimmed.is_empty() || trimmed.len() > 128 {
                return Err(CoreError::Validation(
                    "target_monitor_id must be between 1 and 128 characters".to_owned(),
                ));
            }
            Ok(trimmed.to_owned())
        }
        "spotify_custom_client_id" => Ok(trimmed.to_owned()),
        _ => Ok(trimmed.to_owned()),
    }
}

/// Core factory-reset helper decoupled from `AppHandle` for deterministic unit testing.
pub fn execute_factory_reset_core(
    db: &Database,
    vault: &dyn SecretVault,
    confirm: bool,
) -> Result<(), CoreError> {
    if !confirm {
        return Err(CoreError::Validation(
            "Factory reset requires explicit confirmation (confirm: true)".to_owned(),
        ));
    }
    for provider in [ProviderKind::Sp, ProviderKind::Ytm, ProviderKind::Sc] {
        if let Err(err) = vault.delete_provider_secret(provider) {
            warn!(?provider, error = %err, "Failed to delete vault secret during factory reset");
        }
    }
    factory_reset(db)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn settings_get_all(state: State<'_, AppState>) -> AppResult<SettingsBundleResponse> {
    let db = Arc::clone(&state.db);
    let dxgi_supported = state.dxgi_capture.is_supported();

    let (settings_list, hotkeys) = tokio::task::spawn_blocking(move || {
        let repo = SettingsRepository::new(&db);
        let settings = repo.get_all()?;
        let hotkeys = repo.list_hotkeys()?;
        Ok::<_, CoreError>((settings, hotkeys))
    })
    .await
    .map_err(|err| AppError::from(CoreError::Internal(format!("spawn_blocking failed: {err}"))))?
    .map_err(AppError::from)?;

    let mut settings_map = HashMap::with_capacity(settings_list.len());
    for item in settings_list {
        settings_map.insert(item.setting_key, item.value);
    }

    Ok(SettingsBundleResponse {
        settings: settings_map,
        hotkeys,
        dxgi_supported,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn settings_update(
    key: String,
    value: String,
    category: SettingCategory,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let normalized = validate_and_normalize_setting(&key, &value).map_err(AppError::from)?;

    // Apply live side effects and persist cleanly
    match key.as_str() {
        "glass_mode" => {
            let mode = parse_glass_mode(&normalized);
            let response =
                apply_glass_mode(&state.db, &state.glass_mode, &state.runtime_flags, mode)
                    .map_err(AppError::from)?;
            emit_glass_mode_event(&app, &response);
            tray::sync_eco_menu_checked(&app, mode == GlassMode::Eco);
            return Ok(());
        }
        "fullscreen_hide" => {
            let enabled = normalized == "true";
            state.runtime_flags.set_fullscreen_hide_enabled(enabled);
        }
        "auto_start" => {
            let enabled = normalized == "true";
            let autolaunch = app.autolaunch();
            let res = if enabled {
                autolaunch.enable()
            } else {
                autolaunch.disable()
            };
            if let Err(err) = res {
                warn!(error = %err, "Failed to update Windows auto-start");
            }
            tray::sync_auto_start_menu_checked(&app, enabled);
        }
        "top_margin_px" =>
        {
            #[cfg(target_os = "windows")]
            if let Ok(margin) = normalized.parse::<i32>() {
                let prefs = hydrate_startup_preferences(&state.db);
                let effective_margin = effective_top_margin_px(prefs.docked_mode, margin);
                if let Some(island) = app.get_webview_window("island") {
                    if let Ok(hwnd) = island.hwnd() {
                        if let Err(err) = configure_island_window_for_monitor(
                            hwnd_from_raw(hwnd.0 as isize),
                            &prefs.target_monitor_id,
                            effective_margin,
                        ) {
                            warn!(error = %err, "Failed to reposition island top margin");
                        }
                    }
                }
            }
        }
        "target_monitor_id" => {
            #[cfg(target_os = "windows")]
            {
                let prefs = hydrate_startup_preferences(&state.db);
                let top_margin_px = effective_top_margin_px(prefs.docked_mode, prefs.top_margin_px);
                if let Some(island) = app.get_webview_window("island") {
                    if let Ok(hwnd) = island.hwnd() {
                        match configure_island_window_for_monitor(
                            hwnd_from_raw(hwnd.0 as isize),
                            &normalized,
                            top_margin_px,
                        ) {
                            Ok(resolved_id) => {
                                info!(
                                    requested = %normalized,
                                    resolved = %resolved_id,
                                    "Moved Dynamic Island to target monitor"
                                );
                                let _ = app.emit(
                                    EVENT_ISLAND_SYSTEM,
                                    IslandSystemEvent {
                                        kind: SystemEventType::GlassModeFallback,
                                        severity: Some(EventSeverity::Info),
                                        message: Some(
                                            "Moved Dynamic Island to selected monitor".to_owned(),
                                        ),
                                    },
                                );
                            }
                            Err(err) => {
                                warn!(error = %err, "Failed to move Dynamic Island to selected monitor");
                            }
                        }
                    }
                }
            }
        }
        _ => {}
    }

    let db = Arc::clone(&state.db);
    let key_owned = key.clone();
    let val_owned = normalized;
    tokio::task::spawn_blocking(move || {
        SettingsRepository::new(&db).upsert(&key_owned, &val_owned, category)
    })
    .await
    .map_err(|err| AppError::from(CoreError::Internal(format!("spawn_blocking failed: {err}"))))?
    .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn hotkey_update(
    action_id: String,
    shortcut: String,
    enabled: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<HotkeyBinding> {
    state
        .hotkeys
        .update_binding(&app, &state.db, &action_id, &shortcut, enabled)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn hotkeys_reset_defaults(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<Vec<HotkeyBinding>> {
    state
        .hotkeys
        .reset_defaults(&app, &state.db)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn storage_clear_cache(
    state: State<'_, AppState>,
) -> AppResult<StorageClearCacheResponse> {
    let db = Arc::clone(&state.db);
    let report = tokio::task::spawn_blocking(move || {
        let report = clear_cache(&db)?;
        let now_rfc3339 = chrono::Utc::now().to_rfc3339();
        SettingsRepository::new(&db).upsert(
            LAST_CLEANUP_SETTING_KEY,
            &now_rfc3339,
            SettingCategory::Sys,
        )?;
        Ok::<_, CoreError>(report)
    })
    .await
    .map_err(|err| AppError::from(CoreError::Internal(format!("spawn_blocking failed: {err}"))))?
    .map_err(AppError::from)?;

    Ok(StorageClearCacheResponse {
        tracks_removed: report.tracks_removed,
        lyrics_removed: report.lyrics_removed,
        bytes_reclaimed: 0,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn app_check_updates(app: AppHandle) -> AppResult<UpdateCheckResult> {
    Ok(check_for_updates(&app).await)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn app_install_update(app: AppHandle) -> AppResult<UpdateCheckResult> {
    install_available_update(&app).await.map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn storage_factory_reset(
    confirm: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<()> {
    if !confirm {
        return Err(AppError::from(CoreError::Validation(
            "Factory reset requires confirm: true".to_owned(),
        )));
    }

    state.orchestrator.reset_in_memory_state();

    let db = Arc::clone(&state.db);
    let vault = Arc::clone(&state.vault);
    tokio::task::spawn_blocking(move || execute_factory_reset_core(&db, vault.as_ref(), true))
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!("spawn_blocking failed: {err}")))
        })?
        .map_err(AppError::from)?;

    // Restore live runtime flags, glass mode, tray checkboxes, and default hotkeys
    state.runtime_flags.set_fullscreen_hide_enabled(true);
    if let Ok(resp) = apply_glass_mode(
        &state.db,
        &state.glass_mode,
        &state.runtime_flags,
        GlassMode::Auto,
    ) {
        emit_glass_mode_event(&app, &resp);
    }
    tray::sync_eco_menu_checked(&app, false);
    tray::sync_auto_start_menu_checked(&app, false);
    let _ = app.autolaunch().disable();

    #[cfg(target_os = "windows")]
    if let Some(island) = app.get_webview_window("island") {
        if let Ok(hwnd) = island.hwnd() {
            let _ = configure_island_window_for_monitor(
                hwnd_from_raw(hwnd.0 as isize),
                "PRIMARY",
                DEFAULT_TOP_MARGIN_PX,
            );
        }
    }

    let _ = state.hotkeys.reset_defaults(&app, &state.db);
    info!("Factory reset completed cleanly");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::RedactedSecret;
    use crate::storage::repositories::accounts::{AccountsRepository, UpsertAccountInput};
    use crate::storage::repositories::playlists::{PlaylistsRepository, LOCAL_LIKED_PLAYLIST_ID};
    use crate::storage::{InMemoryVault, VaultKey};

    #[test]
    fn validates_and_clamps_settings_cleanly() {
        assert_eq!(
            validate_and_normalize_setting("top_margin_px", "128").expect("clamp high"),
            MAX_TOP_MARGIN_PX.to_string()
        );
        assert_eq!(
            validate_and_normalize_setting("top_margin_px", "-5").expect("clamp low"),
            MIN_TOP_MARGIN_PX.to_string()
        );
        assert_eq!(
            validate_and_normalize_setting("glass_mode", "eco").expect("glass mode"),
            "ECO"
        );
        assert!(matches!(
            validate_and_normalize_setting("glass_mode", "INVALID"),
            Err(CoreError::Validation(_))
        ));
        assert_eq!(
            validate_and_normalize_setting("fullscreen_hide", "FALSE").expect("bool"),
            "false"
        );
        assert_eq!(
            validate_and_normalize_setting("sc_preview_auto_crossmatch", "true").expect("asm06"),
            "true"
        );
        assert_eq!(
            validate_and_normalize_setting("spotify_custom_client_id", "  cid_123 ").expect("cid"),
            "cid_123"
        );
    }

    #[test]
    fn factory_reset_requires_confirm_and_wipes_vault_and_db_to_v1_defaults() {
        let db = Database::open_in_memory().expect("open db");
        let vault = InMemoryVault::new();

        // Seed account + vault secret + custom setting
        vault
            .set_provider_secret(ProviderKind::Sp, &RedactedSecret::new("secret_tok"))
            .expect("set secret");
        AccountsRepository::new(&db)
            .upsert(&UpsertAccountInput {
                provider: ProviderKind::Sp,
                external_user_id: "u1".to_owned(),
                display_name: "Test".to_owned(),
                avatar_url: None,
                account_tier: crate::core::AccountTier::Premium,
                credential_ref: VaultKey::SpotifyOAuthTokens.as_str().to_owned(),
            })
            .expect("upsert account");
        SettingsRepository::new(&db)
            .upsert("glass_mode", "ECO", SettingCategory::Ui)
            .expect("set ECO");

        // confirm: false must fail without touching data
        assert!(matches!(
            execute_factory_reset_core(&db, &vault, false),
            Err(CoreError::Validation(_))
        ));
        assert!(vault
            .get_provider_secret(ProviderKind::Sp)
            .expect("vault")
            .is_some());

        // confirm: true purges vault + accounts and restores V1 defaults
        execute_factory_reset_core(&db, &vault, true).expect("factory reset");
        assert!(vault
            .get_provider_secret(ProviderKind::Sp)
            .expect("vault cleared")
            .is_none());
        assert!(AccountsRepository::new(&db)
            .list_all()
            .expect("accounts")
            .is_empty());
        assert_eq!(
            SettingsRepository::new(&db)
                .get_by_key("glass_mode")
                .expect("read")
                .expect("exists")
                .value,
            "AUTO"
        );
        let playlists = PlaylistsRepository::new(&db)
            .list_all(false)
            .expect("playlists");
        assert!(playlists
            .iter()
            .any(|p| p.playlist_id == LOCAL_LIKED_PLAYLIST_ID));
    }
}
