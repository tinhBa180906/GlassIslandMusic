use tauri::State;

use crate::core::{AppError, AppResult, LyricsData};
use crate::AppState;

/// Fetches synced or plain lyrics for `track_id` via SQLite LRU cache -> LRCLIB API (`FR-D04`).
#[tauri::command(rename_all = "snake_case")]
pub async fn lyrics_fetch(track_id: String, state: State<'_, AppState>) -> AppResult<LyricsData> {
    state
        .lrclib
        .fetch_for_track(&track_id)
        .await
        .map_err(AppError::from)
}

/// Fetches synced or plain lyrics directly by GSMTC track metadata (`title`, `artist`, `album`, `duration_ms`).
#[tauri::command(rename_all = "snake_case")]
pub async fn lyrics_fetch_by_metadata(
    track_key: String,
    title: String,
    artist: String,
    album: Option<String>,
    duration_ms: u64,
    state: State<'_, AppState>,
) -> AppResult<LyricsData> {
    state
        .lrclib
        .fetch_by_metadata(&track_key, &title, &artist, album.as_deref(), duration_ms)
        .await
        .map_err(AppError::from)
}
