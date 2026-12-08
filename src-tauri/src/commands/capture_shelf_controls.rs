use std::time::Duration;

use tauri::{AppHandle, Emitter};

use crate::core::{
    AppError, AppResult, CoreError, EventSeverity, IslandSystemEvent, SystemEventType,
    EVENT_ISLAND_SYSTEM,
};
use crate::platform::windows::capture::{
    capture_screen_and_save, open_folder_in_explorer, sample_cursor_pixel, screenshots_folder_path,
    SampledColor, ScreenshotResult,
};
use crate::platform::windows::notification_monitor::{
    get_notification_access_status, request_notification_access,
};
use crate::platform::windows::ocr::{
    ocr_extract_from_clipboard, ocr_extract_from_file, ocr_pick_and_extract_image, OcrResult,
};
use crate::platform::windows::pc_telemetry::{
    get_pc_telemetry, set_screen_brightness, PcTelemetry,
};
use crate::platform::windows::shelf::{
    copy_files_to_clipboard_hdrop, inspect_shelf_files, open_file_with_shell,
    pick_files_native_dialog, reveal_file_in_explorer, ShelfFileItem,
};
use crate::platform::windows::system_controls::{
    get_notch_environment, get_pet_telemetry, get_system_idle_ms, get_system_volume,
    lock_workstation, open_ms_settings_uri, set_system_volume, sleep_system, toggle_system_mute,
    turn_display_off, NotchEnvironment, PetTelemetry, SystemVolumeState,
};

// ============================================================================
// Screen Capture & Live Color Eyedropper
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub async fn capture_screenshot(
    mode: String,
    delay_ms: u64,
    app: AppHandle,
) -> AppResult<ScreenshotResult> {
    let active_window = mode.trim().eq_ignore_ascii_case("active_window");
    let clamped_delay = delay_ms.min(10_000);
    if clamped_delay > 0 {
        tokio::time::sleep(Duration::from_millis(clamped_delay)).await;
    }

    let result = tokio::task::spawn_blocking(move || capture_screen_and_save(active_window))
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "Screenshot task join failed: {err}"
            )))
        })?
        .map_err(AppError::from)?;

    let _ = app.emit(
        EVENT_ISLAND_SYSTEM,
        IslandSystemEvent {
            kind: SystemEventType::SplitPillToast,
            message: Some("Screenshot copied & saved".to_owned()),
            severity: Some(EventSeverity::Info),
        },
    );

    Ok(result)
}

#[tauri::command(rename_all = "snake_case")]
pub fn open_screenshot_folder() -> AppResult<()> {
    let folder = screenshots_folder_path().map_err(AppError::from)?;
    open_folder_in_explorer(&folder).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn eyedropper_sample_cursor() -> AppResult<SampledColor> {
    sample_cursor_pixel().map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn capture_ocr_file(path: String) -> AppResult<String> {
    tokio::task::spawn_blocking(move || ocr_extract_from_file(&path))
        .await
        .map_err(|err| AppError::from(CoreError::Internal(format!("OCR task join failed: {err}"))))?
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn capture_ocr_pick_image() -> AppResult<Option<OcrResult>> {
    tokio::task::spawn_blocking(ocr_pick_and_extract_image)
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "OCR picker join failed: {err}"
            )))
        })?
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn capture_ocr_clipboard() -> AppResult<String> {
    tokio::task::spawn_blocking(ocr_extract_from_clipboard)
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "OCR clipboard join failed: {err}"
            )))
        })?
        .map_err(AppError::from)
}

// ============================================================================
// Drag-and-Drop File Shelf
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn shelf_inspect_files(paths: Vec<String>) -> AppResult<Vec<ShelfFileItem>> {
    Ok(inspect_shelf_files(&paths))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn shelf_pick_files() -> AppResult<Vec<ShelfFileItem>> {
    let paths = tokio::task::spawn_blocking(pick_files_native_dialog)
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "File picker join failed: {err}"
            )))
        })?
        .map_err(AppError::from)?;
    Ok(inspect_shelf_files(&paths))
}

#[tauri::command(rename_all = "snake_case")]
pub fn shelf_copy_files_to_clipboard(paths: Vec<String>) -> AppResult<usize> {
    copy_files_to_clipboard_hdrop(&paths).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn shelf_open_file(path: String) -> AppResult<()> {
    open_file_with_shell(&path).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn shelf_reveal_file(path: String) -> AppResult<()> {
    reveal_file_in_explorer(&path).map_err(AppError::from)
}

// ============================================================================
// System Control Center
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn system_volume_get() -> AppResult<SystemVolumeState> {
    Ok(get_system_volume())
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_volume_set(volume_pct: u8) -> AppResult<SystemVolumeState> {
    set_system_volume(volume_pct).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_volume_toggle_mute() -> AppResult<SystemVolumeState> {
    toggle_system_mute().map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_lock_pc() -> AppResult<()> {
    lock_workstation().map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_display_off() -> AppResult<()> {
    turn_display_off().map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_sleep() -> AppResult<()> {
    sleep_system().map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_open_settings_uri(uri: String) -> AppResult<()> {
    open_ms_settings_uri(&uri).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_get_idle_ms() -> AppResult<u64> {
    Ok(get_system_idle_ms())
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_get_pet_telemetry(window: tauri::WebviewWindow) -> AppResult<PetTelemetry> {
    #[cfg(target_os = "windows")]
    let hwnd_raw = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_raw: isize = {
        let _ = window;
        0
    };
    Ok(get_pet_telemetry(hwnd_raw))
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_get_notch_environment(window: tauri::WebviewWindow) -> AppResult<NotchEnvironment> {
    #[cfg(target_os = "windows")]
    let hwnd_raw = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let hwnd_raw: isize = {
        let _ = window;
        0
    };
    Ok(get_notch_environment(hwnd_raw))
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_get_pc_telemetry() -> AppResult<PcTelemetry> {
    Ok(get_pc_telemetry())
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_set_brightness(percent: u8) -> AppResult<u8> {
    set_screen_brightness(percent).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_get_notification_access_status() -> AppResult<String> {
    Ok(get_notification_access_status())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn system_request_notification_access() -> AppResult<String> {
    tokio::task::spawn_blocking(request_notification_access)
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "Notification access request failed: {err}"
            )))
        })
}
