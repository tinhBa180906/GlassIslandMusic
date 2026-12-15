use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};

use crate::core::{AppError, AppResult, CoreError};
use crate::platform::windows::live_activity_server::{
    LiveActivitiesStateSnapshot, LiveActivityItem, LiveActivityUpsertInput,
};
use crate::platform::windows::system_probes::SystemProbesConfig;
use crate::AppState;

#[tauri::command(rename_all = "snake_case")]
pub fn live_activities_get_state(
    state: State<'_, AppState>,
) -> AppResult<LiveActivitiesStateSnapshot> {
    Ok(state.live_activities.snapshot())
}

#[tauri::command(rename_all = "snake_case")]
pub fn live_activities_set_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> AppResult<LiveActivitiesStateSnapshot> {
    Ok(state.live_activities.set_enabled(enabled))
}

#[tauri::command(rename_all = "snake_case")]
pub fn live_activities_upsert(
    payload: LiveActivityUpsertInput,
    state: State<'_, AppState>,
) -> AppResult<LiveActivityItem> {
    state
        .live_activities
        .upsert(payload)
        .map_err(|msg| AppError::from(CoreError::Validation(msg)))
}

#[tauri::command(rename_all = "snake_case")]
pub fn live_activities_dismiss(id: String, state: State<'_, AppState>) -> AppResult<bool> {
    Ok(state.live_activities.dismiss(&id))
}

#[tauri::command(rename_all = "snake_case")]
pub fn live_activities_clear_all(state: State<'_, AppState>) -> AppResult<bool> {
    Ok(state.live_activities.clear_all())
}

#[tauri::command(rename_all = "snake_case")]
pub fn live_activities_set_probes_config(
    config: SystemProbesConfig,
    state: State<'_, AppState>,
) -> AppResult<SystemProbesConfig> {
    Ok(state.system_probes.set_config(config))
}

#[tauri::command(rename_all = "snake_case")]
pub fn live_activities_get_probes_config(
    state: State<'_, AppState>,
) -> AppResult<SystemProbesConfig> {
    Ok(state.system_probes.get_config())
}

fn resolve_integration_dir(app: &AppHandle, subfolder: &str) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("integrations").join(subfolder));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("integrations").join(subfolder));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors().take(6) {
            candidates.push(ancestor.join("integrations").join(subfolder));
        }
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("integrations").join(subfolder));
    }
    candidates.into_iter().find(|p| p.is_dir())
}

#[tauri::command(rename_all = "snake_case")]
pub fn live_activities_open_integration_folder(
    target: String,
    app: AppHandle,
) -> AppResult<String> {
    let subfolder = match target.trim().to_ascii_lowercase().as_str() {
        "vscode" => "vscode-glassisland",
        "browser" => "browser-glassisland",
        _ => {
            return Err(AppError::from(CoreError::Validation(
                "Integration target must be 'vscode' or 'browser'".to_owned(),
            )));
        }
    };

    let folder = resolve_integration_dir(&app, subfolder).ok_or_else(|| {
        AppError::from(CoreError::NotFound(format!(
            "Could not locate integrations/{subfolder} folder in this build directory."
        )))
    })?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&folder)
            .spawn()
            .map_err(|err| {
                AppError::from(CoreError::Internal(format!(
                    "Failed to open Explorer for {}: {err}",
                    folder.display()
                )))
            })?;
    }

    Ok(folder.to_string_lossy().into_owned())
}
