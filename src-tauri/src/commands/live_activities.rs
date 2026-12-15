use tauri::State;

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
