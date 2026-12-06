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
