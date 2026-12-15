pub mod audio;
pub mod auth;
pub mod capture_shelf_controls;
pub mod graphics;
pub mod launcher;
pub mod live_activities;
pub mod lyrics;
pub mod media;
pub mod playback;
pub mod productivity_v2;
pub mod search;
pub mod settings;
pub mod smart_drop;
pub mod todos;
pub mod weather;
pub mod window;

use crate::core::{AppResult, PingResponse};

#[tauri::command]
pub fn ping() -> AppResult<PingResponse> {
    Ok(PingResponse {
        status: "ok".to_owned(),
        app_version: env!("CARGO_PKG_VERSION").to_owned(),
    })
}
