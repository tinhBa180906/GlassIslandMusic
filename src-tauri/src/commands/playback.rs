use std::sync::Arc;

use tauri::State;

use crate::core::ipc::ToggleLikeTrackResponse;
use crate::core::{
    AppError, AppResult, CoreError, PlayTrackResponse, PlaybackAction, PlaybackSnapshot,
    QueueUpdatedEvent, UnifiedTrack,
};
use crate::storage::repositories::playlists::PlaylistsRepository;
use crate::AppState;

#[tauri::command(rename_all = "snake_case")]
pub async fn playback_play_track(
    track_id: String,
    track: Option<UnifiedTrack>,
    replace_queue: Option<bool>,
    force_cross_match: Option<bool>,
    state: State<'_, AppState>,
) -> AppResult<PlayTrackResponse> {
    let _ = force_cross_match; // CrossMatcher hook wired in WBS-3.4
    let queue_item_id = state
        .orchestrator
        .play_track(track_id, track, replace_queue.unwrap_or(false))
        .await
        .map_err(AppError::from)?;
    Ok(PlayTrackResponse { queue_item_id })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn playback_control(
    action: PlaybackAction,
    position_ms: Option<u64>,
    volume_pct: Option<u8>,
    state: State<'_, AppState>,
) -> AppResult<()> {
    state
        .orchestrator
        .control(action, position_ms, volume_pct)
        .await
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn queue_reorder(
    from_index: u32,
    to_index: u32,
    state: State<'_, AppState>,
) -> AppResult<()> {
    state
        .orchestrator
        .reorder_queue(from_index, to_index)
        .await
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn queue_remove(queue_item_id: String, state: State<'_, AppState>) -> AppResult<()> {
    state
        .orchestrator
        .remove_queue_item(queue_item_id)
        .await
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn playback_get_snapshot(state: State<'_, AppState>) -> AppResult<PlaybackSnapshot> {
    state.orchestrator.snapshot().map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn queue_get(state: State<'_, AppState>) -> AppResult<QueueUpdatedEvent> {
    state.orchestrator.queue_snapshot().map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn queue_play_item(queue_item_id: String, state: State<'_, AppState>) -> AppResult<()> {
    state
        .orchestrator
        .play_queue_item(queue_item_id)
        .await
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn toggle_like_track(
    track_id: String,
    state: State<'_, AppState>,
) -> AppResult<ToggleLikeTrackResponse> {
    let db = Arc::clone(&state.db);
    let tid = track_id.clone();
    let is_liked =
        tokio::task::spawn_blocking(move || PlaylistsRepository::new(&db).toggle_like_track(&tid))
            .await
            .map_err(|err| {
                AppError::from(CoreError::Internal(format!(
                    "toggle_like_track join: {err}"
                )))
            })?
            .map_err(AppError::from)?;

    Ok(ToggleLikeTrackResponse { track_id, is_liked })
}
