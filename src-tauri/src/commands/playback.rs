use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};
use tracing::warn;

use crate::core::ipc::ToggleLikeTrackResponse;
use crate::core::{
    AppError, AppResult, CoreError, EventSeverity, IslandSystemEvent, PlayTrackResponse,
    PlaybackAction, PlaybackSnapshot, ProviderKind, QueueUpdatedEvent, SystemEventType,
    UnifiedTrack, EVENT_ISLAND_SYSTEM,
};
use crate::storage::repositories::playlists::PlaylistsRepository;
use crate::storage::repositories::tracks::TracksRepository;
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
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<ToggleLikeTrackResponse> {
    let db = Arc::clone(&state.db);
    let tid = track_id.clone();
    let (is_liked, track_opt) = tokio::task::spawn_blocking(move || {
        let liked = PlaylistsRepository::new(&db).toggle_like_track(&tid)?;
        let track = TracksRepository::new(&db).get_by_id(&tid)?;
        Ok::<_, CoreError>((liked, track))
    })
    .await
    .map_err(|err| {
        AppError::from(CoreError::Internal(format!(
            "toggle_like_track join: {err}"
        )))
    })?
    .map_err(AppError::from)?;

    if let Some(track) = track_opt {
        if track.provider == ProviderKind::Ytm {
            if let Some(ytm_provider) = state.providers.get(ProviderKind::Ytm) {
                let video_id = track.provider_track_id;
                let app = app_handle.clone();
                tokio::spawn(async move {
                    match ytm_provider
                        .set_track_like_status(&video_id, is_liked)
                        .await
                    {
                        Ok(true) => {
                            let msg = if is_liked {
                                "Synced Like to YouTube Music"
                            } else {
                                "Removed from YouTube Music Likes"
                            };
                            let _ = app.emit(
                                EVENT_ISLAND_SYSTEM,
                                IslandSystemEvent {
                                    kind: SystemEventType::SplitPillToast,
                                    message: Some(msg.to_owned()),
                                    severity: Some(EventSeverity::Info),
                                },
                            );
                        }
                        Ok(false) => {}
                        Err(err) => {
                            warn!(video_id = %video_id, error = %err, "YTM like sync failed");
                        }
                    }
                });
            }
        }
    }

    Ok(ToggleLikeTrackResponse { track_id, is_liked })
}
