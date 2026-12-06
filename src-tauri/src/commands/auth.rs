use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tracing::warn;

use crate::core::{AppError, AppResult, CoreError, ProviderAccount, ProviderKind, UnifiedPlaylist};
use crate::providers::{
    build_spotify_authorize_url, generate_pkce_challenge, OAuthLoopbackServer,
    DEFAULT_OAUTH_TIMEOUT, DEFAULT_SPOTIFY_LOOPBACK_PORT,
};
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
