pub mod audio;
pub mod commands;
pub mod core;
pub mod graphics;
pub mod hotkeys;
pub mod platform;
pub mod playback;
pub mod providers;
pub mod storage;
pub mod tray;
pub mod updater;

use std::sync::{Arc, RwLock};

use reqwest::Client;
use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

use crate::audio::{AudioEngine, AudioSampleTap, FftAnalyzer};
use crate::commands::window::hydrate_startup_preferences;
use crate::core::GlassMode;
use crate::graphics::DxgiCaptureController;
use crate::hotkeys::{handle_global_shortcut_event, HotkeyManager};
use crate::platform::windows::action_hud_monitor::spawn_action_hud_monitor;
#[cfg(target_os = "windows")]
use crate::platform::windows::clipboard::spawn_clipboard_watcher;
use crate::platform::windows::clipboard::ClipboardSelfEchoGuard;
use crate::platform::windows::download_monitor::spawn_download_monitor;
#[cfg(target_os = "windows")]
use crate::platform::windows::fullscreen::spawn_fullscreen_watcher;
#[cfg(target_os = "windows")]
use crate::platform::windows::hit_test::spawn_hit_test_worker;
use crate::platform::windows::hit_test::AtomicIslandBounds;
use crate::platform::windows::live_activity_server::LiveActivitiesService;
use crate::platform::windows::media_session::SystemMediaService;
use crate::platform::windows::notification_monitor::spawn_notification_monitor;
#[cfg(target_os = "windows")]
use crate::platform::windows::power::spawn_power_session_watcher;
use crate::platform::windows::runtime_flags::PlatformRuntimeFlags;
use crate::platform::windows::system_probes::SystemProbesService;
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{
    configure_island_window_for_monitor, configure_settings_window_chrome, hwnd_from_raw,
};
use crate::playback::{PlaybackOrchestrator, TauriPlaybackEventSink};
use crate::providers::{
    AccountService, CrossMatcher, LibrespotPcmStreamer, LrclibClient, ProviderRegistry,
    SoundCloudProvider, SpotifyApiClient, SpotifyHybridProvider, YtDlpFallback, YtmProvider,
};
use crate::storage::{spawn_periodic_maintenance_worker, Database, DpapiVault, SecretVault};

pub struct AppState {
    pub db: Arc<Database>,
    pub vault: Arc<dyn SecretVault>,
    pub accounts: Arc<AccountService>,
    pub providers: Arc<ProviderRegistry>,
    pub lrclib: Arc<LrclibClient>,
    pub audio_engine: Arc<AudioEngine>,
    pub fft_analyzer: Arc<FftAnalyzer>,
    pub dxgi_capture: Arc<DxgiCaptureController>,
    pub orchestrator: Arc<PlaybackOrchestrator>,
    pub island_bounds: Arc<AtomicIslandBounds>,
    pub runtime_flags: Arc<PlatformRuntimeFlags>,
    pub glass_mode: Arc<RwLock<GlassMode>>,
    pub hotkeys: Arc<HotkeyManager>,
    pub clipboard_echo_guard: Arc<ClipboardSelfEchoGuard>,
    pub system_media: Arc<SystemMediaService>,
    pub live_activities: LiveActivitiesService,
    pub system_probes: SystemProbesService,
    pub shutdown_token: CancellationToken,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    core::logging::init_logging();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    handle_global_shortcut_event(app, shortcut, event.state());
                })
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let db_dir = app.path().app_local_data_dir()?;
            let db_path = db_dir.join("app.db");
            info!(path = %db_path.display(), "Opening SQLite WAL database");
            let db = Arc::new(Database::open(&db_path)?);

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
            // Strictly display-only & OS GSMTC remote controller: keep internal audio engine headless
            // with zero hardware playback streams or background internal playback loops.
            let audio_engine = Arc::new(AudioEngine::new_headless(
                48_000,
                shutdown_token.clone(),
                None,
            )?);

            let fft_analyzer = Arc::new(FftAnalyzer::default());
            if let Err(err) = audio_engine
                .set_sample_tap(Some(Arc::clone(&fft_analyzer) as Arc<dyn AudioSampleTap>))
            {
                warn!(error = %err, "Failed to attach FFT analyzer tap to AudioEngine");
            }

            let http_client = Client::builder()
                .user_agent("GlassIslandMusic/0.1")
                .build()
                .unwrap_or_else(|_| Client::new());

            let vault: Arc<dyn SecretVault> = Arc::new(DpapiVault::new());
            let accounts = Arc::new(AccountService::new(
                Arc::clone(&db),
                Arc::clone(&vault),
                http_client.clone(),
                shutdown_token.clone(),
            ));

            let ytdlp = YtDlpFallback::default();
            let ytm_provider = Arc::new(YtmProvider::with_vault(
                http_client.clone(),
                ytdlp.clone(),
                Arc::clone(&vault),
            ));
            let sc_provider = Arc::new(SoundCloudProvider::new(http_client.clone(), ytdlp));
            let cross_matcher = Arc::new(CrossMatcher::new(Arc::clone(&db), ytm_provider.clone()));
            let spotify_api = Arc::new(SpotifyApiClient::new(
                http_client.clone(),
                Arc::clone(&accounts),
            ));
            let spotify_provider = Arc::new(SpotifyHybridProvider::new(
                Arc::clone(&db),
                Arc::clone(&accounts),
                spotify_api,
                Arc::clone(&cross_matcher),
                Arc::new(LibrespotPcmStreamer::new()),
            ));

            let mut registry = ProviderRegistry::new();
            registry.register(ytm_provider);
            registry.register(sc_provider);
            registry.register(spotify_provider);
            let providers = Arc::new(registry);

            let lrclib = Arc::new(LrclibClient::new(Arc::clone(&db), http_client.clone()));

            let event_sink = Arc::new(TauriPlaybackEventSink::new(app.handle().clone()));
            let orchestrator = PlaybackOrchestrator::new(
                Arc::clone(&audio_engine),
                Arc::clone(&providers),
                Arc::clone(&db),
                http_client,
                event_sink,
                shutdown_token.clone(),
            )?;
            orchestrator.set_cross_matcher(cross_matcher);

            let island_bounds = Arc::new(AtomicIslandBounds::default());
            let runtime_flags = Arc::new(PlatformRuntimeFlags::new());
            let fullscreen_hide =
                crate::storage::repositories::settings::SettingsRepository::new(&db)
                    .get_by_key("fullscreen_hide")
                    .ok()
                    .flatten()
                    .map(|s| !s.value.trim().eq_ignore_ascii_case("false"))
                    .unwrap_or(true);
            runtime_flags.set_fullscreen_hide_enabled(fullscreen_hide);
            let glass_mode = Arc::new(RwLock::new(prefs.glass_mode));
            let hotkeys = Arc::new(HotkeyManager::new());
            let clipboard_echo_guard = Arc::new(ClipboardSelfEchoGuard::new());

            #[cfg(target_os = "windows")]
            let dxgi_capture = match app
                .get_webview_window("island")
                .and_then(|w| w.hwnd().ok())
                .map(|h| h.0 as isize)
            {
                Some(hwnd_raw) => DxgiCaptureController::start_windows(
                    app.handle().clone(),
                    hwnd_raw,
                    Arc::clone(&runtime_flags),
                    Arc::clone(&glass_mode),
                    shutdown_token.clone(),
                ),
                None => DxgiCaptureController::new_noop(false, shutdown_token.clone()),
            };

            #[cfg(not(target_os = "windows"))]
            let dxgi_capture = DxgiCaptureController::new_noop(false, shutdown_token.clone());

            let system_media = Arc::new(SystemMediaService::spawn(
                app.handle().clone(),
                shutdown_token.clone(),
            ));
            spawn_action_hud_monitor(app.handle().clone(), shutdown_token.clone());
            spawn_notification_monitor(app.handle().clone(), shutdown_token.clone());
            spawn_download_monitor(app.handle().clone(), shutdown_token.clone());
            let live_activities =
                LiveActivitiesService::spawn(app.handle().clone(), shutdown_token.clone(), true);
            let system_probes =
                SystemProbesService::spawn(live_activities.clone(), shutdown_token.clone());

            let app_state = AppState {
                db: Arc::clone(&db),
                vault,
                accounts,
                providers,
                lrclib,
                audio_engine,
                fft_analyzer,
                dxgi_capture,
                orchestrator,
                island_bounds,
                runtime_flags,
                glass_mode,
                hotkeys: Arc::clone(&hotkeys),
                clipboard_echo_guard: Arc::clone(&clipboard_echo_guard),
                system_media,
                live_activities,
                system_probes,
                shutdown_token: shutdown_token.clone(),
            };
            app.manage(app_state);
            hotkeys.register_all_from_db(app.handle(), &app.state::<AppState>().db);
            #[cfg(target_os = "windows")]
            if let Err(err) = spawn_clipboard_watcher(
                app.handle().clone(),
                Arc::clone(&db),
                clipboard_echo_guard,
                shutdown_token.clone(),
            ) {
                warn!(error = %err, "Failed to start Win32 clipboard watcher");
            }
            spawn_periodic_maintenance_worker(db, shutdown_token);

            if let Err(err) = tray::setup_system_tray(app.handle(), &prefs) {
                error!(error = %err, "Failed to initialize system tray");
            }

            #[cfg(target_os = "windows")]
            if let Some(island_window) = app.get_webview_window("island") {
                let settings_hwnd_raw = app
                    .get_webview_window("settings")
                    .and_then(|w| w.hwnd().ok())
                    .map(|h| h.0 as isize);
                if let Some(shwnd) = settings_hwnd_raw {
                    configure_settings_window_chrome(hwnd_from_raw(shwnd));
                }

                match island_window.hwnd() {
                    Ok(hwnd) => {
                        let hwnd_raw = hwnd.0 as isize;
                        if let Err(err) = configure_island_window_for_monitor(
                            hwnd_from_raw(hwnd_raw),
                            &prefs.target_monitor_id,
                            commands::window::effective_top_margin_px(
                                prefs.docked_mode,
                                prefs.top_margin_px,
                            ),
                        ) {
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
            commands::window::window_set_docked_mode,
            commands::window::set_island_top_edge_offset,
            commands::window::window_set_ghost_mode,
            commands::window::set_glass_mode,
            commands::window::list_monitors,
            commands::window::get_monitors,
            commands::window::set_monitor_routing,
            commands::window::set_context_rules,
            commands::window::set_island_interaction_busy,
            commands::window::set_native_osd_replacement,
            commands::window::open_settings,
            commands::window::fetch_artwork_bytes,
            commands::audio::subscribe_fft_channel,
            commands::graphics::subscribe_dxgi_channel,
            commands::graphics::unsubscribe_dxgi_channel,
            commands::playback::playback_play_track,
            commands::playback::playback_control,
            commands::playback::queue_reorder,
            commands::playback::queue_remove,
            commands::playback::playback_get_snapshot,
            commands::playback::queue_get,
            commands::playback::queue_play_item,
            commands::playback::toggle_like_track,
            commands::search::search_unified,
            commands::lyrics::lyrics_fetch,
            commands::lyrics::lyrics_fetch_by_metadata,
            commands::media::media_get_state,
            commands::media::media_toggle_play_pause,
            commands::media::media_next_track,
            commands::media::media_prev_track,
            commands::media::media_seek,
            commands::media::media_seek_relative,
            commands::media::media_toggle_shuffle,
            commands::media::media_cycle_repeat,
            commands::auth::auth_connect_provider,
            commands::auth::auth_login_ytm_window,
            commands::auth::auth_disconnect,
            commands::auth::auth_list_accounts,
            commands::auth::library_get_playlists,
            commands::auth::library_sync_playlists,
            commands::auth::library_get_playlist_tracks,
            commands::auth::library_play_playlist,
            commands::settings::settings_get_all,
            commands::settings::settings_update,
            commands::settings::hotkey_update,
            commands::settings::hotkeys_reset_defaults,
            commands::settings::storage_clear_cache,
            commands::settings::storage_factory_reset,
            commands::settings::app_check_updates,
            commands::settings::app_install_update,
            commands::todos::todo_list,
            commands::todos::todo_create,
            commands::todos::todo_toggle,
            commands::todos::todo_delete,
            commands::todos::todo_clear_completed,
            commands::weather::weather_get,
            commands::weather::weather_search_city,
            commands::productivity_v2::clipboard_list,
            commands::productivity_v2::clipboard_copy,
            commands::productivity_v2::clipboard_write_text,
            commands::productivity_v2::clipboard_toggle_pin,
            commands::productivity_v2::clipboard_delete,
            commands::productivity_v2::clipboard_clear_unpinned,
            commands::productivity_v2::note_list,
            commands::productivity_v2::note_create,
            commands::productivity_v2::note_update,
            commands::productivity_v2::note_toggle_pin,
            commands::productivity_v2::note_delete,
            commands::productivity_v2::reminder_list,
            commands::productivity_v2::reminder_create,
            commands::productivity_v2::reminder_mark_triggered,
            commands::productivity_v2::reminder_snooze,
            commands::productivity_v2::reminder_delete,
            commands::capture_shelf_controls::capture_screenshot,
            commands::capture_shelf_controls::open_screenshot_folder,
            commands::capture_shelf_controls::eyedropper_sample_cursor,
            commands::capture_shelf_controls::capture_ocr_file,
            commands::capture_shelf_controls::capture_ocr_pick_image,
            commands::capture_shelf_controls::capture_ocr_clipboard,
            commands::capture_shelf_controls::capture_region_screenshot,
            commands::capture_shelf_controls::capture_region_ocr,
            commands::capture_shelf_controls::recording_start_file,
            commands::capture_shelf_controls::recording_append_chunk,
            commands::capture_shelf_controls::recording_finish_file,
            commands::capture_shelf_controls::system_open_path_in_explorer,
            commands::capture_shelf_controls::downloads_get_state,
            commands::capture_shelf_controls::shelf_inspect_files,
            commands::capture_shelf_controls::shelf_pick_files,
            commands::capture_shelf_controls::shelf_copy_files_to_clipboard,
            commands::capture_shelf_controls::shelf_open_file,
            commands::capture_shelf_controls::shelf_reveal_file,
            commands::capture_shelf_controls::system_volume_get,
            commands::capture_shelf_controls::system_volume_set,
            commands::capture_shelf_controls::system_volume_toggle_mute,
            commands::capture_shelf_controls::system_lock_pc,
            commands::capture_shelf_controls::system_display_off,
            commands::capture_shelf_controls::system_sleep,
            commands::capture_shelf_controls::system_open_settings_uri,
            commands::capture_shelf_controls::system_get_idle_ms,
            commands::capture_shelf_controls::system_get_pet_telemetry,
            commands::capture_shelf_controls::system_get_notch_environment,
            commands::capture_shelf_controls::system_get_pc_telemetry,
            commands::capture_shelf_controls::system_set_brightness,
            commands::capture_shelf_controls::system_get_notification_access_status,
            commands::capture_shelf_controls::system_request_notification_access,
            commands::launcher::launcher_pick_app,
            commands::launcher::launcher_scan_installed_apps,
            commands::launcher::launcher_extract_icon,
            commands::launcher::launcher_open_app,
            commands::live_activities::live_activities_get_state,
            commands::live_activities::live_activities_set_enabled,
            commands::live_activities::live_activities_upsert,
            commands::live_activities::live_activities_dismiss,
            commands::live_activities::live_activities_clear_all,
            commands::live_activities::live_activities_set_probes_config,
            commands::live_activities::live_activities_get_probes_config,
            commands::live_activities::live_activities_open_integration_folder,
            commands::smart_drop::smart_drop_inspect_files,
            commands::smart_drop::smart_drop_compress_images,
            commands::smart_drop::smart_drop_convert_images,
            commands::smart_drop::smart_drop_merge_images_to_pdf,
            commands::smart_drop::smart_drop_reveal_in_explorer
        ]);

    match builder.build(tauri::generate_context!()) {
        Ok(app) => {
            app.run(|app_handle, event| {
                if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
                    #[cfg(target_os = "windows")]
                    crate::platform::windows::osd_key_hook::shutdown();
                    if let Some(state) = app_handle.try_state::<AppState>() {
                        state.orchestrator.shutdown_flush();
                        state.shutdown_token.cancel();
                        state.dxgi_capture.join_for_shutdown();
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
