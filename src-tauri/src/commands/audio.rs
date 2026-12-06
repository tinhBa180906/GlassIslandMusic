use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

use crate::core::AppResult;
use crate::AppState;

/// Subscribes the frontend to the 64-byte little-endian 16-band `fft_channel` binary stream.
#[tauri::command(rename_all = "snake_case")]
pub fn subscribe_fft_channel(
    channel: Channel<InvokeResponseBody>,
    fps: Option<u32>,
    state: State<'_, AppState>,
) -> AppResult<()> {
    if let Some(target_fps) = fps {
        state.fft_analyzer.set_target_fps(target_fps);
    }
    state.fft_analyzer.subscribe_channel(channel);
    Ok(())
}
