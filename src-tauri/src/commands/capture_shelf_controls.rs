use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::core::{
    AppError, AppResult, CoreError, EventSeverity, IslandSystemEvent, SystemEventType,
    EVENT_ISLAND_SYSTEM,
};
use crate::platform::windows::capture::{
    capture_screen_and_save, open_folder_in_explorer, sample_cursor_pixel, screenshots_folder_path,
    SampledColor, ScreenshotResult,
};
use crate::platform::windows::download_monitor::{get_downloads_snapshot, DownloadsSnapshot};
use crate::platform::windows::notification_monitor::{
    get_notification_access_status, request_notification_access,
};
use crate::platform::windows::ocr::{
    ocr_extract_from_clipboard, ocr_extract_from_file, ocr_pick_and_extract_image, OcrResult,
};
use crate::platform::windows::pc_telemetry::{
    get_pc_telemetry, set_screen_brightness, PcTelemetry,
};
use crate::platform::windows::recording_writer::{
    open_path_in_explorer, recording_append_chunk as writer_append_chunk,
    recording_finish_file as writer_finish_file, recording_start_file as writer_start_file,
    RecordingFinishResult, RecordingSessionInfo,
};
use crate::platform::windows::region_snip::{
    capture_region_interactive, RegionCaptureResult, RegionOcrResult,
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
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{
    hwnd_from_raw, set_click_through, set_window_visible_no_activate,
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

#[derive(Debug, Clone, Serialize)]
struct CaptureHudPayload {
    kind: String,
    title: String,
    detail: String,
}

async fn run_region_snip_with_island_hidden(
    app: &AppHandle,
) -> AppResult<Option<RegionCaptureResult>> {
    let island = app.get_webview_window("island");
    let was_visible = island
        .as_ref()
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(true);
    if was_visible {
        if let Some(ref win) = island {
            let _ = win.hide();
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
    }

    let snip_result = tokio::task::spawn_blocking(capture_region_interactive).await;

    // Guaranteed cleanup: always restore island window WITHOUT activating/stealing focus
    // and immediately re-assert WS_EX_TRANSPARENT click-through so transparent margins never block clicks.
    if was_visible {
        if let Some(ref win) = island {
            #[cfg(target_os = "windows")]
            if let Ok(hwnd) = win.hwnd() {
                let native_hwnd = hwnd_from_raw(hwnd.0 as isize);
                let _ = set_click_through(native_hwnd, true);
                let _ = set_window_visible_no_activate(native_hwnd, true);
                let _ = set_click_through(native_hwnd, true);
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = win.show();
            }
        }
    }

    snip_result
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "Region snip task join failed: {err}"
            )))
        })?
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn capture_region_screenshot(app: AppHandle) -> AppResult<Option<RegionCaptureResult>> {
    let captured = run_region_snip_with_island_hidden(&app).await?;
    if let Some(ref res) = captured {
        let _ = app.emit(
            "notch:hud-event",
            CaptureHudPayload {
                kind: "capture".to_owned(),
                title: "Region Saved".to_owned(),
                detail: format!("Region {}×{} copied", res.width, res.height),
            },
        );
    }
    Ok(captured)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn capture_region_ocr(app: AppHandle) -> AppResult<Option<RegionOcrResult>> {
    let Some(captured) = run_region_snip_with_island_hidden(&app).await? else {
        return Ok(None);
    };
    let file_path = captured.file_path.clone();
    let ocr_path = file_path.clone();
    let text = tokio::task::spawn_blocking(move || ocr_extract_from_file(&ocr_path))
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!(
                "Region OCR task join failed: {err}"
            )))
        })?
        .map_err(AppError::from)?;
    let line_count = if text.trim().is_empty() {
        0
    } else {
        text.lines().count()
    };
    Ok(Some(RegionOcrResult {
        text,
        file_path,
        line_count,
    }))
}

// ============================================================================
// Chunked Recording Writer & Real-Time Downloads Tracker
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn recording_start_file(kind: String, extension: String) -> AppResult<RecordingSessionInfo> {
    writer_start_file(&kind, &extension).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn recording_append_chunk(session_id: String, chunk: Vec<u8>) -> AppResult<u64> {
    writer_append_chunk(&session_id, &chunk).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn recording_finish_file(
    session_id: String,
    discard: bool,
) -> AppResult<RecordingFinishResult> {
    writer_finish_file(&session_id, discard).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn system_open_path_in_explorer(path: String) -> AppResult<()> {
    open_path_in_explorer(&path).map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn downloads_get_state() -> AppResult<DownloadsSnapshot> {
    Ok(get_downloads_snapshot())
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
