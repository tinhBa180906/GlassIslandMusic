pub mod audio;
pub mod commands;
pub mod core;
pub mod graphics;
pub mod platform;
pub mod playback;
pub mod providers;
pub mod storage;
pub mod tray;

use std::sync::{Arc, RwLock};

use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

use crate::audio::{AudioEngine, AudioSampleTap, FftAnalyzer};
use crate::commands::window::hydrate_startup_preferences;
use crate::core::GlassMode;
#[cfg(target_os = "windows")]
use crate::platform::windows::fullscreen::spawn_fullscreen_watcher;
#[cfg(target_os = "windows")]
use crate::platform::windows::hit_test::spawn_hit_test_worker;
use crate::platform::windows::hit_test::AtomicIslandBounds;
#[cfg(target_os = "windows")]
use crate::platform::windows::power::spawn_power_session_watcher;
use crate::platform::windows::runtime_flags::PlatformRuntimeFlags;
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{configure_island_window, hwnd_from_raw};
use crate::storage::{Database, DpapiVault, SecretVault};

pub struct AppState {
    pub db: Arc<Database>,
    pub vault: Arc<dyn SecretVault>,
    pub audio_engine: Arc<AudioEngine>,
    pub fft_analyzer: Arc<FftAnalyzer>,
    pub island_bounds: Arc<AtomicIslandBounds>,
    pub runtime_flags: Arc<PlatformRuntimeFlags>,
    pub glass_mode: Arc<RwLock<GlassMode>>,
    pub shutdown_token: CancellationToken,
}

impl AppState {
    pub fn new(
        db: Database,
        initial_glass_mode: GlassMode,
        audio_engine: AudioEngine,
        fft_analyzer: Arc<FftAnalyzer>,
        shutdown_token: CancellationToken,
    ) -> Self {
        Self {
            db: Arc::new(db),
            vault: Arc::new(DpapiVault::new()),
            audio_engine: Arc::new(audio_engine),
            fft_analyzer,
            island_bounds: Arc::new(AtomicIslandBounds::default()),
            runtime_flags: Arc::new(PlatformRuntimeFlags::new()),
            glass_mode: Arc::new(RwLock::new(initial_glass_mode)),
            shutdown_token,
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    core::logging::init_logging();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .setup(|app| {
            let db_dir = app.path().app_local_data_dir()?;
            let db_path = db_dir.join("app.db");
            info!(path = %db_path.display(), "Opening SQLite WAL database");
            let db = Database::open(&db_path)?;

            let prefs = hydrate_startup_preferences(&db);

            // Reconcile Windows auto-start state with persisted preference without crashing startup.
            let autolaunch = app.autolaunch();
            let reconcile_res = if prefs.auto_start {
                autolaunch.enable()
            } else {
                autolaunch.disable()
            };
            if let Err(err) = reconcile_res {
                warn!(error = %err, "Failed to reconcile Windows auto-start on startup");
            }

            let shutdown_token = CancellationToken::new();
            let audio_engine = match AudioEngine::new(shutdown_token.clone(), None) {
                Ok(engine) => engine,
                Err(err) => {
                    warn!(
                        error = %err,
                        "Hardware audio output unavailable; falling back to headless AudioEngine"
                    );
                    AudioEngine::new_headless(48_000, shutdown_token.clone(), None)?
                }
            };

            let fft_analyzer = Arc::new(FftAnalyzer::default());
            if let Err(err) = audio_engine
                .set_sample_tap(Some(Arc::clone(&fft_analyzer) as Arc<dyn AudioSampleTap>))
            {
                warn!(error = %err, "Failed to attach FFT analyzer tap to AudioEngine");
            }

            let app_state = AppState::new(
                db,
                prefs.glass_mode,
                audio_engine,
                fft_analyzer,
                shutdown_token,
            );
            app.manage(app_state);

            if let Err(err) = tray::setup_system_tray(app.handle(), &prefs) {
                error!(error = %err, "Failed to initialize system tray");
            }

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
                            configure_island_window(hwnd_from_raw(hwnd_raw), prefs.top_margin_px)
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
                            Arc::clone(&state.glass_mode),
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
            commands::window::update_island_bounds,
            commands::window::set_glass_mode,
            commands::audio::subscribe_fft_channel
        ]);

    match builder.build(tauri::generate_context!()) {
        Ok(app) => {
            app.run(|app_handle, event| {
                if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
                    if let Some(state) = app_handle.try_state::<AppState>() {
                        state.shutdown_token.cancel();
                    }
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
