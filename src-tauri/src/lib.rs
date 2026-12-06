pub mod audio;
pub mod commands;
pub mod core;
pub mod graphics;
pub mod platform;
pub mod playback;
pub mod providers;
pub mod storage;

use tauri::WindowEvent;
use tracing::{error, info};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .try_init();

    let builder = tauri::Builder::default()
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
        .invoke_handler(tauri::generate_handler![commands::ping]);

    match builder.run(tauri::generate_context!()) {
        Ok(()) => info!("GlassIsland Music exited cleanly"),
        Err(err) => error!(error = %err, "Error while running GlassIsland Music"),
    }
}

#[cfg(test)]
mod tests {
    use super::commands::ping;

    #[test]
    fn ping_returns_ok_and_package_version() {
        let response = ping();
        assert_eq!(response.status, "ok");
        assert_eq!(response.app_version, env!("CARGO_PKG_VERSION"));
    }
}
