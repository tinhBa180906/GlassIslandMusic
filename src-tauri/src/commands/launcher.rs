use crate::core::{AppError, AppResult, CoreError};
use crate::platform::windows::launcher::{
    extract_shell_icon_data_url, launch_app_path, pick_app_native_dialog,
    scan_installed_start_menu_apps, DiscoveredApp, PinnedAppCandidate,
};

#[tauri::command(rename_all = "snake_case")]
pub async fn launcher_pick_app() -> AppResult<Option<PinnedAppCandidate>> {
    tokio::task::spawn_blocking(pick_app_native_dialog)
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "App picker join failed: {err}"
            )))
        })?
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn launcher_scan_installed_apps() -> AppResult<Vec<DiscoveredApp>> {
    tokio::task::spawn_blocking(scan_installed_start_menu_apps)
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "Start Menu scan failed: {err}"
            )))
        })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn launcher_extract_icon(path: String) -> AppResult<Option<String>> {
    tokio::task::spawn_blocking(move || extract_shell_icon_data_url(&path))
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "Icon extraction failed: {err}"
            )))
        })
}

#[tauri::command(rename_all = "snake_case")]
pub fn launcher_open_app(path: String) -> AppResult<()> {
    launch_app_path(&path).map_err(AppError::from)
}
