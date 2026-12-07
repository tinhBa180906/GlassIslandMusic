use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use tracing::{info, warn};
use url::Url;

use crate::core::{
    AppError, AppResult, CoreError, PlaybackSnapshot, ProviderAccount, ProviderKind,
    UnifiedPlaylist, UnifiedTrack,
};
use crate::providers::account_service::build_ytm_cookie_header_from_pairs;
use crate::providers::{
    build_spotify_authorize_url, generate_pkce_challenge, OAuthLoopbackServer,
    DEFAULT_OAUTH_TIMEOUT, DEFAULT_SPOTIFY_LOOPBACK_PORT,
};
use crate::storage::repositories::playlists::PlaylistsRepository;
use crate::AppState;

/// Connects a music provider account (`FR-C06`, `NFR-04`, `ASM-05`, `RSK-08`).
///
/// - `SP`: Opens the system browser for Spotify OAuth 2.0 PKCE loopback (supports BYOK `custom_client_id`).
/// - `YTM`: Sanitizes and stores essential YouTube Music auth cookies in DPAPI.
/// - `SC`: Connects via SoundCloud profile URL/username or optional OAuth token.
#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)]
pub async fn auth_connect_provider(
    provider: ProviderKind,
    custom_client_id: Option<String>,
    session_cookie: Option<String>,
    profile_url: Option<String>,
    oauth_token: Option<String>,
    display_name: Option<String>,
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<ProviderAccount> {
    let account = match provider {
        ProviderKind::Sp => {
            let client_id = state
                .accounts
                .resolve_spotify_client_id(custom_client_id.as_deref())
                .await
                .map_err(AppError::from)?;

            let pkce = generate_pkce_challenge();
            let (listener, redirect_uri) =
                match OAuthLoopbackServer::bind_loopback(Some(DEFAULT_SPOTIFY_LOOPBACK_PORT)).await
                {
                    Ok(bound) => bound,
                    Err(_) => OAuthLoopbackServer::bind_loopback(None)
                        .await
                        .map_err(AppError::from)?,
                };

            let authorize_url = build_spotify_authorize_url(
                &state.accounts.endpoints().spotify_authorize_url,
                &client_id,
                &redirect_uri,
                &pkce,
            )
            .map_err(AppError::from)?;

            app_handle
                .opener()
                .open_url(&authorize_url, None::<&str>)
                .map_err(|err| {
                    AppError::from(CoreError::Internal(format!(
                        "Failed to open system browser for OAuth: {err}"
                    )))
                })?;

            let auth_code = OAuthLoopbackServer::wait_for_callback(
                listener,
                &pkce.csrf_state,
                DEFAULT_OAUTH_TIMEOUT,
                state.accounts.cancel_token(),
            )
            .await
            .map_err(AppError::from)?;

            state
                .accounts
                .exchange_spotify_code_and_connect(
                    &client_id,
                    &auth_code,
                    &pkce.code_verifier,
                    &redirect_uri,
                )
                .await
                .map_err(AppError::from)?
        }
        ProviderKind::Ytm => {
            let cookie = session_cookie.as_deref().ok_or_else(|| {
                AppError::from(CoreError::Validation(
                    "YouTube Music session_cookie is required".to_owned(),
                ))
            })?;
            state
                .accounts
                .connect_ytm_cookie(cookie, display_name.as_deref())
                .await
                .map_err(AppError::from)?
        }
        ProviderKind::Sc => state
            .accounts
            .connect_soundcloud(profile_url.as_deref(), oauth_token.as_deref())
            .await
            .map_err(AppError::from)?,
    };

    // Initial playlist sync is best-effort so transient upstream errors never undo a valid sign-in.
    if let Err(err) = state.accounts.sync_playlists(Some(provider)).await {
        warn!(?provider, error = %err, "Initial playlist sync after connect failed");
    }

    Ok(account)
}

const YTM_LOGIN_WINDOW_LABEL: &str = "ytm-login";
const YTM_LOGIN_URL: &str =
    "https://accounts.google.com/ServiceLogin?service=youtube&continue=https://music.youtube.com/";
const YTM_ORIGIN_URL: &str = "https://music.youtube.com/";
const YTM_LOGIN_EDGE_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const YTM_LOGIN_POLL_INTERVAL: Duration = Duration::from_millis(500);
const YTM_LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

/// Opens an in-app WebView2 sign-in window for YouTube Music, automatically captures
/// essential auth cookies (`SAPISID`/`__Secure-3PAPISID`) once signed in, encrypts them
/// in Windows DPAPI, runs initial library sync, and closes the sign-in window cleanly.
#[tauri::command(rename_all = "snake_case")]
pub async fn auth_login_ytm_window(
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<ProviderAccount> {
    if let Some(existing) = app_handle.get_webview_window(YTM_LOGIN_WINDOW_LABEL) {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Err(AppError::from(CoreError::Validation(
            "YouTube Music sign-in window is already open".to_owned(),
        )));
    }

    let login_url = Url::parse(YTM_LOGIN_URL).map_err(|err| {
        AppError::from(CoreError::Internal(format!("Invalid YTM login URL: {err}")))
    })?;
    let ytm_url = Url::parse(YTM_ORIGIN_URL).map_err(|err| {
        AppError::from(CoreError::Internal(format!(
            "Invalid YTM origin URL: {err}"
        )))
    })?;

    WebviewWindowBuilder::new(
        &app_handle,
        YTM_LOGIN_WINDOW_LABEL,
        WebviewUrl::External(login_url),
    )
    .title("Sign in to YouTube Music")
    .inner_size(520.0, 680.0)
    .center()
    .decorations(true)
    .resizable(true)
    .user_agent(YTM_LOGIN_EDGE_USER_AGENT)
    .build()
    .map_err(|err| {
        AppError::from(CoreError::Internal(format!(
            "Failed to open YouTube Music sign-in window: {err}"
        )))
    })?;

    info!("Opened in-app YouTube Music sign-in window");

    let cancel = state.shutdown_token.clone();
    let deadline = tokio::time::Instant::now() + YTM_LOGIN_TIMEOUT;

    loop {
        tokio::select! {
            _ = cancel.cancelled() => {
                if let Some(win) = app_handle.get_webview_window(YTM_LOGIN_WINDOW_LABEL) {
                    let _ = win.close();
                }
                return Err(AppError::from(CoreError::Validation(
                    "YouTube Music sign-in cancelled on app shutdown".to_owned(),
                )));
            }
            _ = tokio::time::sleep(YTM_LOGIN_POLL_INTERVAL) => {}
        }

        let Some(win) = app_handle.get_webview_window(YTM_LOGIN_WINDOW_LABEL) else {
            return Err(AppError::from(CoreError::Validation(
                "YouTube Music sign-in window was closed before completing login".to_owned(),
            )));
        };

        if tokio::time::Instant::now() >= deadline {
            let _ = win.close();
            return Err(AppError::from(CoreError::Network(
                "YouTube Music sign-in timed out after 5 minutes".to_owned(),
            )));
        }

        let on_ytm_host = win
            .url()
            .ok()
            .and_then(|u| {
                u.host_str()
                    .map(|h| h.eq_ignore_ascii_case("music.youtube.com"))
            })
            .unwrap_or(false);

        if !on_ytm_host {
            continue;
        }

        let Ok(cookies) = win.cookies_for_url(ytm_url.clone()) else {
            continue;
        };
        let pairs: Vec<(String, String)> = cookies
            .into_iter()
            .map(|c| (c.name().to_owned(), c.value().to_owned()))
            .collect();

        if let Ok((sanitized_cookie, _sapisid)) = build_ytm_cookie_header_from_pairs(&pairs) {
            let account = state
                .accounts
                .connect_ytm_cookie(sanitized_cookie.expose(), None)
                .await
                .map_err(AppError::from)?;

            let _ = win.close();

            if let Err(err) = state.accounts.sync_playlists(Some(ProviderKind::Ytm)).await {
                warn!(error = %err, "Initial YTM library sync after in-app login failed");
            }

            return Ok(account);
        }
    }
}

/// Disconnects a provider account by `account_id` (or `provider`), purging its DPAPI secret
/// and cascading deletion of `SYNC` playlists while preserving `LOCAL` playlists (`ASM-01`).
#[tauri::command(rename_all = "snake_case")]
pub async fn auth_disconnect(
    account_id: Option<String>,
    provider: Option<ProviderKind>,
    state: State<'_, AppState>,
) -> AppResult<()> {
    if let Some(kind) = provider {
        state
            .accounts
            .disconnect_provider(kind)
            .await
            .map_err(AppError::from)
    } else if let Some(id) = account_id {
        state
            .accounts
            .disconnect_by_account_id(&id)
            .await
            .map_err(AppError::from)
    } else {
        Err(AppError::from(CoreError::Validation(
            "Either account_id or provider is required to disconnect".to_owned(),
        )))
    }
}

/// Lists all connected provider accounts (metadata only — never returns secrets).
#[tauri::command(rename_all = "snake_case")]
pub async fn auth_list_accounts(state: State<'_, AppState>) -> AppResult<Vec<ProviderAccount>> {
    state.accounts.list_accounts().await.map_err(AppError::from)
}

/// Returns unified playlists (`LOCAL` + `SYNC`), optionally including tracks and filtering by provider.
#[tauri::command(rename_all = "snake_case")]
pub async fn library_get_playlists(
    include_tracks: Option<bool>,
    provider: Option<ProviderKind>,
    state: State<'_, AppState>,
) -> AppResult<Vec<UnifiedPlaylist>> {
    state
        .accounts
        .get_playlists(include_tracks.unwrap_or(false), provider)
        .await
        .map_err(AppError::from)
}

/// Triggers on-demand playlist re-sync for one provider or all connected providers (fault-isolated).
#[tauri::command(rename_all = "snake_case")]
pub async fn library_sync_playlists(
    provider: Option<ProviderKind>,
    state: State<'_, AppState>,
) -> AppResult<u32> {
    let count = state
        .accounts
        .sync_playlists(provider)
        .await
        .map_err(AppError::from)?;
    Ok(u32::try_from(count).unwrap_or(u32::MAX))
}

/// Fetches ordered tracks for `"local-liked"` (`FR-E02`) or any synced playlist.
#[tauri::command(rename_all = "snake_case")]
pub async fn library_get_playlist_tracks(
    playlist_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<UnifiedTrack>> {
    let db = Arc::clone(&state.db);
    tokio::task::spawn_blocking(move || PlaylistsRepository::new(&db).list_tracks(&playlist_id))
        .await
        .map_err(|err| {
            AppError::from(CoreError::Internal(format!("spawn_blocking failed: {err}")))
        })?
        .map_err(AppError::from)
}

/// Replaces the playback queue with all tracks from `playlist_id` (e.g. `"local-liked"`)
/// and starts playing from `start_track_id` or the first track (`FR-E02`).
#[tauri::command(rename_all = "snake_case")]
pub async fn library_play_playlist(
    playlist_id: String,
    start_track_id: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<PlaybackSnapshot> {
    let db = Arc::clone(&state.db);
    let pid = playlist_id.clone();
    let tracks =
        tokio::task::spawn_blocking(move || PlaylistsRepository::new(&db).list_tracks(&pid))
            .await
            .map_err(|err| {
                AppError::from(CoreError::Internal(format!("spawn_blocking failed: {err}")))
            })?
            .map_err(AppError::from)?;

    state
        .orchestrator
        .replace_queue_and_play(tracks, start_track_id.as_deref())
        .await
        .map_err(AppError::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::repositories::playlists::LOCAL_LIKED_PLAYLIST_ID;
    use crate::storage::repositories::tracks::{TracksRepository, UpsertTrackInput};
    use crate::storage::Database;

    #[test]
    fn local_liked_playlist_holds_mixed_platform_tracks_in_order() {
        let db = Database::open_in_memory().expect("open db");
        let tracks_repo = TracksRepository::new(&db);
        let pl_repo = PlaylistsRepository::new(&db);

        let yt_id = tracks_repo
            .upsert(&UpsertTrackInput {
                provider: ProviderKind::Ytm,
                provider_track_id: "yt_1".to_owned(),
                title: "YTM Liked".to_owned(),
                artist: "Artist A".to_owned(),
                album: None,
                duration_ms: 180_000,
                artwork_url: None,
                isrc_code: None,
                is_preview: false,
            })
            .expect("yt");
        let sc_id = tracks_repo
            .upsert(&UpsertTrackInput {
                provider: ProviderKind::Sc,
                provider_track_id: "sc_1".to_owned(),
                title: "SC Liked".to_owned(),
                artist: "Artist B".to_owned(),
                album: None,
                duration_ms: 210_000,
                artwork_url: None,
                isrc_code: None,
                is_preview: false,
            })
            .expect("sc");
        let sp_id = tracks_repo
            .upsert(&UpsertTrackInput {
                provider: ProviderKind::Sp,
                provider_track_id: "sp_1".to_owned(),
                title: "SP Liked".to_owned(),
                artist: "Artist C".to_owned(),
                album: None,
                duration_ms: 200_000,
                artwork_url: None,
                isrc_code: None,
                is_preview: false,
            })
            .expect("sp");

        assert!(pl_repo.toggle_like_track(&yt_id).expect("like yt"));
        assert!(pl_repo.toggle_like_track(&sc_id).expect("like sc"));
        assert!(pl_repo.toggle_like_track(&sp_id).expect("like sp"));

        let liked_tracks = pl_repo
            .list_tracks(LOCAL_LIKED_PLAYLIST_ID)
            .expect("list liked tracks");
        assert_eq!(liked_tracks.len(), 3);
        assert_eq!(liked_tracks[0].provider, ProviderKind::Ytm);
        assert_eq!(liked_tracks[1].provider, ProviderKind::Sc);
        assert_eq!(liked_tracks[2].provider, ProviderKind::Sp);
        assert!(liked_tracks.iter().all(|t| t.is_liked));
    }
}
