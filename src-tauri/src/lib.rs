pub mod audio;
pub mod commands;
pub mod core;
pub mod graphics;
pub mod platform;
pub mod playback;
pub mod providers;
pub mod storage;

use std::sync::Arc;

use tauri::{Manager, RunEvent, WindowEvent};
use tokio_util::sync::CancellationToken;
use tracing::{error, info};

#[cfg(target_os = "windows")]
use crate::platform::windows::fullscreen::spawn_fullscreen_watcher;
#[cfg(target_os = "windows")]
use crate::platform::windows::hit_test::spawn_hit_test_worker;
use crate::platform::windows::hit_test::AtomicIslandBounds;
#[cfg(target_os = "windows")]
use crate::platform::windows::power::spawn_power_session_watcher;
use crate::platform::windows::runtime_flags::PlatformRuntimeFlags;
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{
    configure_island_window, hwnd_from_raw, DEFAULT_TOP_MARGIN_PX,
};

pub struct AppState {
    pub island_bounds: Arc<AtomicIslandBounds>,
    pub runtime_flags: Arc<PlatformRuntimeFlags>,
    pub shutdown_token: CancellationToken,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            island_bounds: Arc::new(AtomicIslandBounds::default()),
            runtime_flags: Arc::new(PlatformRuntimeFlags::new()),
            shutdown_token: CancellationToken::new(),
        }
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    core::logging::init_logging();

    let app_state = AppState::new();
    let builder = tauri::Builder::default()
        .manage(app_state)
        .setup(|app| {
            #[cfg(target_os = "windows")]
            if let Some(island_window) = app.get_webview_window("island") {
                let settings_hwnd_raw = app
                    .get_webview_window("settings")
                    .and_then(|w| w.hwnd().ok())
                    .map(|h| h.0 as isize);

                match island_window.hwnd() {
                    Ok(hwnd) => {
                        let hwnd_raw = hwnd.0 as isize;
                        if let Err(err) =
                            configure_island_window(hwnd_from_raw(hwnd_raw), DEFAULT_TOP_MARGIN_PX)
                        {
                            error!(error = %err, "Failed to configure island Win32 styles");
                        }
                        let state = app.state::<AppState>();
                        if let Err(err) = spawn_hit_test_worker(
                            hwnd_raw,
                            Arc::clone(&state.island_bounds),
                            Arc::clone(&state.runtime_flags),
                            state.shutdown_token.clone(),
                        ) {
                            error!(error = %err, "Failed to start island hit-test worker");
                        }
                        if let Err(err) = spawn_fullscreen_watcher(
                            app.handle().clone(),
                            hwnd_raw,
                            settings_hwnd_raw,
                            Arc::clone(&state.runtime_flags),
                            state.shutdown_token.clone(),
                        ) {
                            error!(error = %err, "Failed to start fullscreen auto-hide watcher");
                        }
                        if let Err(err) = spawn_power_session_watcher(
                            app.handle().clone(),
                            hwnd_raw,
                            Arc::clone(&state.runtime_flags),
                            state.shutdown_token.clone(),
                        ) {
                            error!(error = %err, "Failed to start power/session watcher");
                        }
                    }
                    Err(err) => {
                        error!(error = %err, "Failed to acquire island HWND during setup");
                    }
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "settings" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    if let Err(err) = window.hide() {
                        error!(error = %err, "Failed to hide settings window on close");
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            commands::window::update_island_bounds
        ]);

    match builder.build(tauri::generate_context!()) {
        Ok(app) => {
            app.run(|app_handle, event| {
                if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
                    app_handle.state::<AppState>().shutdown_token.cancel();
                }
            });
            info!("GlassIsland Music exited cleanly");
        }
        Err(err) => error!(error = %err, "Error while building GlassIsland Music"),
    }
}

#[cfg(test)]
mod tests {
    use super::commands::ping;

    #[test]
    fn ping_returns_ok_and_package_version() {
        let response = ping().expect("ping command should succeed");
        assert_eq!(response.status, "ok");
        assert_eq!(response.app_version, env!("CARGO_PKG_VERSION"));
    }
}
