use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

use crate::core::AppResult;
use crate::graphics::DxgiSubscribeStatus;
use crate::AppState;

/// Subscribes the frontend to the `156,808`-byte `dxgi_frame_channel` binary stream
/// (`8`-byte LE header + `280x140` RGBA8 pixels).
#[tauri::command(rename_all = "snake_case")]
pub fn subscribe_dxgi_channel(
    channel: Channel<InvokeResponseBody>,
    state: State<'_, AppState>,
) -> AppResult<DxgiSubscribeStatus> {
    Ok(state.dxgi_capture.subscribe_channel(channel))
}

/// Detaches the frontend subscriber so the DXGI worker immediately pauses at 0% GPU.
#[tauri::command(rename_all = "snake_case")]
pub fn unsubscribe_dxgi_channel(state: State<'_, AppState>) -> AppResult<()> {
    state.dxgi_capture.unsubscribe();
    Ok(())
}
