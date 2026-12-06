use crate::core::PingResponse;

#[tauri::command]
pub fn ping() -> PingResponse {
    PingResponse {
        status: "ok",
        app_version: env!("CARGO_PKG_VERSION"),
    }
}
