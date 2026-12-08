use tauri::State;

use crate::core::AppResult;
use crate::platform::windows::media_session::{MediaCommand, SystemMediaState};
use crate::AppState;

#[tauri::command(rename_all = "snake_case")]
pub fn media_get_state(state: State<'_, AppState>) -> AppResult<SystemMediaState> {
    Ok(state.system_media.snapshot())
}

#[tauri::command(rename_all = "snake_case")]
pub fn media_toggle_play_pause(state: State<'_, AppState>) -> AppResult<()> {
    state
        .system_media
        .send_command(MediaCommand::TogglePlayPause);
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn media_next_track(state: State<'_, AppState>) -> AppResult<()> {
    state.system_media.send_command(MediaCommand::Next);
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn media_prev_track(state: State<'_, AppState>) -> AppResult<()> {
    state.system_media.send_command(MediaCommand::Prev);
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn media_seek(position_ms: u64, state: State<'_, AppState>) -> AppResult<()> {
    state
        .system_media
        .send_command(MediaCommand::Seek(position_ms));
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn media_seek_relative(delta_ms: i64, state: State<'_, AppState>) -> AppResult<()> {
    state
        .system_media
        .send_command(MediaCommand::SeekRelative(delta_ms));
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn media_toggle_shuffle(state: State<'_, AppState>) -> AppResult<()> {
    state.system_media.send_command(MediaCommand::ToggleShuffle);
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn media_cycle_repeat(state: State<'_, AppState>) -> AppResult<()> {
    state.system_media.send_command(MediaCommand::CycleRepeat);
    Ok(())
}
