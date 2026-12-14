use tauri::{AppHandle, State};

use crate::core::{AppError, AppResult, CoreError};
use crate::platform::windows::live_activity_server::{
    LiveActivitiesStateSnapshot, LiveActivityItem, LiveActivityUpsertInput,
};
use crate::platform::windows::privacy_monitor::{
    get_privacy_state_snapshot, set_system_mic_mute, toggle_system_mic_mute, PrivacyStateSnapshot,
};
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
pub fn privacy_get_state() -> AppResult<PrivacyStateSnapshot> {
    Ok(get_privacy_state_snapshot())
}

#[tauri::command(rename_all = "snake_case")]
pub fn privacy_toggle_mic_mute(app: AppHandle) -> AppResult<PrivacyStateSnapshot> {
    Ok(toggle_system_mic_mute(&app))
}

#[tauri::command(rename_all = "snake_case")]
pub fn privacy_set_mic_mute(muted: bool, app: AppHandle) -> AppResult<PrivacyStateSnapshot> {
    Ok(set_system_mic_mute(&app, muted))
}
