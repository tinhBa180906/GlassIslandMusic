//! 3-Provider Account Management, Token Auto-Refresh & Library Sync (`FR-C06`, `NFR-04`, `RSK-08`).

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use reqwest::Client;
use serde::Deserialize;
use serde_json::Value;
use tokio_util::sync::CancellationToken;
use tracing::{debug, info, warn};

use crate::core::{
    AccountTier, CoreError, ProviderAccount, ProviderKind, RedactedSecret, SettingCategory,
    UnifiedPlaylist,
};
use crate::providers::auth_pkce::{StoredOAuthTokens, DEFAULT_SPOTIFY_AUTHORIZE_URL};
use crate::storage::repositories::accounts::{AccountsRepository, UpsertAccountInput};
use crate::storage::repositories::playlists::{PlaylistsRepository, UpsertSyncPlaylistInput};
use crate::storage::repositories::settings::SettingsRepository;
use crate::storage::repositories::tracks::{TracksRepository, UpsertTrackInput};
use crate::storage::{Database, SecretVault, VaultKey};

pub const SPOTIFY_CLIENT_ID_SETTING_KEY: &str = "spotify_custom_client_id";
/// Safe ASCII ceiling well below Windows Credential Manager's 2,560-byte UTF-16 blob limit (`RSK-08`).
pub const MAX_YTM_COOKIE_BYTES: usize = 1_000;

const YTM_ORIGIN: &str = "https://music.youtube.com";
const YTM_ESSENTIAL_COOKIES: &[&str] = &[
    "SAPISID",
    "__Secure-3PAPISID",
    "SID",
    "HSID",
    "SSID",
    "APISID",
    "__Secure-3PSID",
    "__Secure-1PAPISID",
    "__Secure-1PSID",
    "LOGIN_INFO",
];
const YTM_CORE_COOKIES: &[&str] = &[
    "SAPISID",
    "__Secure-3PAPISID",
    "SID",
    "HSID",
    "SSID",
    "APISID",
    "__Secure-3PSID",
];

#[derive(Debug, Clone)]
pub struct AccountEndpoints {
    pub spotify_authorize_url: String,
    pub spotify_token_url: String,
    pub spotify_api_base: String,
    pub ytm_api_base: String,
    pub soundcloud_api_base: String,
}

impl Default for AccountEndpoints {
    fn default() -> Self {
        Self {
            spotify_authorize_url: DEFAULT_SPOTIFY_AUTHORIZE_URL.to_owned(),
            spotify_token_url: "https://accounts.spotify.com/api/token".to_owned(),
            spotify_api_base: "https://api.spotify.com/v1".to_owned(),
            ytm_api_base: "https://music.youtube.com/youtubei/v1".to_owned(),
            soundcloud_api_base: "https://api-v2.soundcloud.com".to_owned(),
        }
    }
}

/// Builds and sanitizes a YouTube Music cookie header from `(name, value)` pairs captured
/// from the in-app WebView2 sign-in window (`RSK-08`: `<= 1,000` ASCII bytes, auth-only allowlist).
pub fn build_ytm_cookie_header_from_pairs(
    pairs: &[(String, String)],
) -> Result<(RedactedSecret, String), CoreError> {
    let raw = pairs
        .iter()
        .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
        .map(|(k, v)| format!("{}={}", k.trim(), v.trim()))
        .collect::<Vec<_>>()
        .join("; ");
    sanitize_ytm_cookie_header(&raw)
}

/// Parses tracks from an InnerTube `WEB_REMIX` `browse` response (`FEmusic_liked_videos`,
/// `VLLM`, or `VL<playlist_id>`) into SQLite `UpsertTrackInput` rows.
pub fn parse_ytm_browse_tracks(json: &Value, limit: usize) -> Vec<UpsertTrackInput> {
    crate::providers::ytm::parse_ytm_search_response(json, limit)
        .into_iter()
        .map(|t| UpsertTrackInput {
            provider: ProviderKind::Ytm,
            provider_track_id: t.provider_track_id,
            title: t.title,
            artist: t.artist,
            album: t.album,
            duration_ms: t.duration_ms,
            artwork_url: t.artwork_url,
            isrc_code: t.isrc_code,
            is_preview: false,
        })
        .collect()
}

/// Sanitizes a raw browser YouTube Music `Cookie` header by keeping ONLY essential auth cookies
/// and enforcing `<= MAX_YTM_COOKIE_BYTES` (`1,000` bytes) so Windows DPAPI never overflows (`RSK-08`).
///
/// Returns `(sanitized_cookie_header, sapisid_value)`.
pub fn sanitize_ytm_cookie_header(raw_cookie: &str) -> Result<(RedactedSecret, String), CoreError> {
    let mut map: HashMap<&str, String> = HashMap::new();

    for segment in raw_cookie.split(';') {
        let trimmed = segment.trim();
        let Some((name, val)) = trimmed.split_once('=') else {
            continue;
        };
        let key = name.trim();
        let value = val.trim();
        if value.is_empty() {
            continue;
        }
        if let Some(&canonical) = YTM_ESSENTIAL_COOKIES
            .iter()
            .find(|&&allowed| allowed == key)
        {
            map.insert(canonical, value.to_owned());
        }
    }

    let sapisid = map
        .get("SAPISID")
        .or_else(|| map.get("__Secure-3PAPISID"))
        .cloned()
        .ok_or_else(|| {
            CoreError::Validation(
                "YouTube Music cookie must contain SAPISID or __Secure-3PAPISID".to_owned(),
            )
        })?;

    let mut joined = format_cookie_pairs(YTM_ESSENTIAL_COOKIES, &map);
    if joined.len() > MAX_YTM_COOKIE_BYTES {
        // Drop secondary cookies first to stay safely under Windows DPAPI blob limit
        joined = format_cookie_pairs(YTM_CORE_COOKIES, &map);
    }
    if joined.len() > MAX_YTM_COOKIE_BYTES {
        return Err(CoreError::Validation(format!(
            "Sanitized YouTube Music auth cookie ({} bytes) exceeds safe DPAPI limit ({} bytes)",
            joined.len(),
            MAX_YTM_COOKIE_BYTES
        )));
    }

    Ok((RedactedSecret::new(joined), sapisid))
}

fn format_cookie_pairs(order: &[&str], map: &HashMap<&str, String>) -> String {
    let mut parts = Vec::new();
    for &key in order {
        if let Some(val) = map.get(key) {
            parts.push(format!("{key}={val}"));
        }
    }
    parts.join("; ")
}

/// Computes the YouTube InnerTube `SAPISIDHASH` authorization header value (`SHA-1` per RFC 3174).
pub fn compute_sapisidhash(sapisid: &str, origin: &str, unix_secs: i64) -> String {
    let payload = format!("{unix_secs} {sapisid} {origin}");
    let digest = sha1_hex(payload.as_bytes());
    format!("SAPISIDHASH {unix_secs}_{digest}")
}

/// Pure-Rust, zero-unsafe RFC 3174 SHA-1 hex digest used solely for YouTube `SAPISIDHASH`.
pub fn sha1_hex(input: &[u8]) -> String {
    let mut h0: u32 = 0x6745_2301;
    let mut h1: u32 = 0xEFCD_AB89;
    let mut h2: u32 = 0x98BA_DCFE;
    let mut h3: u32 = 0x1032_5476;
    let mut h4: u32 = 0xC3D2_E1F0;

    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(input.len() + 72);
    padded.extend_from_slice(input);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0x00);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 80];
    for chunk in padded.as_chunks::<64>().0 {
        for (i, word) in w.iter_mut().take(16).enumerate() {
            let base = i * 4;
            *word = u32::from_be_bytes([
                chunk[base],
                chunk[base + 1],
                chunk[base + 2],
                chunk[base + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &word) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDCu32),
                _ => (b ^ c ^ d, 0xCA62_C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(word);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }

        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    format!("{h0:08x}{h1:08x}{h2:08x}{h3:08x}{h4:08x}")
}

fn now_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Deserialize)]
struct SpotifyTokenResponse {
    access_token: String,
    token_type: Option<String>,
    scope: Option<String>,
    expires_in: Option<i64>,
    refresh_token: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SpotifyProfileResponse {
    id: String,
    display_name: Option<String>,
    product: Option<String>,
    images: Option<Vec<SpotifyImage>>,
}

#[derive(Debug, Deserialize)]
struct SpotifyImage {
    url: String,
}

#[derive(Debug, Deserialize)]
struct SpotifyPlaylistsResponse {
    items: Vec<SpotifyPlaylistItem>,
}

#[derive(Debug, Deserialize)]
struct SpotifyPlaylistItem {
    id: String,
    name: String,
    images: Option<Vec<SpotifyImage>>,
}

#[derive(Debug, Deserialize)]
struct SpotifyPlaylistTracksResponse {
    items: Vec<SpotifyPlaylistTrackEntry>,
}

#[derive(Debug, Deserialize)]
struct SpotifyPlaylistTrackEntry {
    track: Option<SpotifyTrackObject>,
}

#[derive(Debug, Deserialize)]
struct SpotifyTrackObject {
    id: Option<String>,
    name: Option<String>,
    duration_ms: Option<u64>,
    artists: Option<Vec<SpotifyArtist>>,
    album: Option<SpotifyAlbum>,
    external_ids: Option<SpotifyExternalIds>,
}

#[derive(Debug, Deserialize)]
struct SpotifyArtist {
    name: String,
}

#[derive(Debug, Deserialize)]
struct SpotifyAlbum {
    name: Option<String>,
    images: Option<Vec<SpotifyImage>>,
}

#[derive(Debug, Deserialize)]
struct SpotifyExternalIds {
    isrc: Option<String>,
}

/// Manages 3-provider account connection, token refresh, disconnection, and playlist sync.
pub struct AccountService {
    db: Arc<Database>,
    vault: Arc<dyn SecretVault>,
    http_client: Client,
    endpoints: AccountEndpoints,
    cancel: CancellationToken,
}

impl AccountService {
    pub fn new(
        db: Arc<Database>,
        vault: Arc<dyn SecretVault>,
        http_client: Client,
        cancel: CancellationToken,
    ) -> Self {
        Self::with_endpoints(db, vault, http_client, AccountEndpoints::default(), cancel)
    }

    pub fn with_endpoints(
        db: Arc<Database>,
        vault: Arc<dyn SecretVault>,
        http_client: Client,
        endpoints: AccountEndpoints,
        cancel: CancellationToken,
    ) -> Self {
        Self {
            db,
            vault,
            http_client,
            endpoints,
            cancel,
        }
    }

    pub fn endpoints(&self) -> &AccountEndpoints {
        &self.endpoints
    }

    pub fn cancel_token(&self) -> CancellationToken {
        self.cancel.clone()
    }

    /// Resolves the Spotify Client ID from an optional override (persisting it in `app_settings`
    /// per `ASM-05`) or from the saved `spotify_custom_client_id` setting.
    pub async fn resolve_spotify_client_id(
        &self,
        custom_override: Option<&str>,
    ) -> Result<String, CoreError> {
        let db = Arc::clone(&self.db);
        let override_owned = custom_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);

        tokio::task::spawn_blocking(move || {
            let repo = SettingsRepository::new(&db);
            if let Some(cid) = override_owned {
                repo.upsert(SPOTIFY_CLIENT_ID_SETTING_KEY, &cid, SettingCategory::Sys)?;
                return Ok(cid);
            }
            if let Some(existing) = repo.get_by_key(SPOTIFY_CLIENT_ID_SETTING_KEY)? {
                let trimmed = existing.value.trim();
                if !trimmed.is_empty() {
                    return Ok(trimmed.to_owned());
                }
            }
            Err(CoreError::Validation(
                "Spotify Client ID is required — enter your Client ID in Settings".to_owned(),
            ))
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))?
    }

    /// Completes Spotify OAuth PKCE by exchanging the authorization code for tokens,
    /// detecting `PREMIUM` vs `FREE` tier via `/v1/me`, saving tokens to `SecretVault`,
    /// and upserting the `provider_accounts` row.
    pub async fn exchange_spotify_code_and_connect(
        &self,
        client_id: &str,
        code: &RedactedSecret,
        code_verifier: &RedactedSecret,
        redirect_uri: &str,
    ) -> Result<ProviderAccount, CoreError> {
        let form = [
            ("grant_type", "authorization_code"),
            ("code", code.expose()),
            ("redirect_uri", redirect_uri),
            ("client_id", client_id),
            ("code_verifier", code_verifier.expose()),
        ];

        let resp = self
            .http_client
            .post(&self.endpoints.spotify_token_url)
            .form(&form)
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("Spotify token exchange failed: {err}")))?;

        if !resp.status().is_success() {
            return Err(CoreError::Unauthorized(format!(
                "Spotify token exchange rejected with HTTP {}",
                resp.status().as_u16()
            )));
        }

        let token_payload: SpotifyTokenResponse = resp.json().await.map_err(|err| {
            CoreError::Provider(format!("Invalid Spotify token response payload: {err}"))
        })?;

        let expires_in = token_payload.expires_in.unwrap_or(3_600).max(60);
        let stored = StoredOAuthTokens {
            access_token: token_payload.access_token.clone(),
            refresh_token: token_payload.refresh_token,
            expires_at_epoch_secs: now_epoch_secs() + expires_in,
            token_type: token_payload.token_type.unwrap_or_else(|| "Bearer".into()),
            scope: token_payload.scope,
        };

        let profile_url = format!("{}/me", self.endpoints.spotify_api_base);
        let profile_resp = self
            .http_client
            .get(&profile_url)
            .bearer_auth(&stored.access_token)
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("Spotify /v1/me failed: {err}")))?;

        if !profile_resp.status().is_success() {
            return Err(CoreError::Unauthorized(format!(
                "Spotify /v1/me rejected with HTTP {}",
                profile_resp.status().as_u16()
            )));
        }

        let profile: SpotifyProfileResponse = profile_resp.json().await.map_err(|err| {
            CoreError::Provider(format!("Invalid Spotify profile payload: {err}"))
        })?;

        let account_tier = match profile.product.as_deref() {
            Some(p) if p.eq_ignore_ascii_case("premium") => AccountTier::Premium,
            _ => AccountTier::Free,
        };

        let secret_json = stored.to_redacted_json()?;
        self.vault
            .set_provider_secret(ProviderKind::Sp, &secret_json)?;

        let display_name = profile
            .display_name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| profile.id.clone());
        let avatar_url = profile
            .images
            .and_then(|imgs| imgs.into_iter().next())
            .map(|img| img.url);

        let input = UpsertAccountInput {
            provider: ProviderKind::Sp,
            external_user_id: profile.id,
            display_name,
            avatar_url,
            account_tier,
            credential_ref: VaultKey::SpotifyOAuthTokens.as_str().to_owned(),
        };

        let db = Arc::clone(&self.db);
        let account =
            tokio::task::spawn_blocking(move || AccountsRepository::new(&db).upsert(&input))
                .await
                .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        info!(
            provider = "SP",
            tier = ?account.account_tier,
            "Connected Spotify account via OAuth 2.0 PKCE"
        );
        Ok(account)
    }

    /// Returns a valid Spotify access token from `SecretVault`, transparently refreshing
    /// and persisting rotated tokens when expiring within 60 seconds (`WBS-3.4` seam).
    pub async fn get_valid_spotify_access_token(&self) -> Result<RedactedSecret, CoreError> {
        let Some(raw_secret) = self.vault.get_provider_secret(ProviderKind::Sp)? else {
            return Err(CoreError::Unauthorized(
                "Spotify account is not connected".to_owned(),
            ));
        };

        let mut tokens = StoredOAuthTokens::from_redacted_json(&raw_secret)?;
        if !tokens.is_expiring_soon(now_epoch_secs()) {
            return Ok(RedactedSecret::new(tokens.access_token));
        }

        let Some(refresh_token) = tokens.refresh_token.clone() else {
            return Err(CoreError::Unauthorized(
                "Spotify session expired and no refresh token is available".to_owned(),
            ));
        };

        let client_id = self.resolve_spotify_client_id(None).await?;
        let form = [
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token.as_str()),
            ("client_id", client_id.as_str()),
        ];

        let resp = self
            .http_client
            .post(&self.endpoints.spotify_token_url)
            .form(&form)
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("Spotify token refresh failed: {err}")))?;

        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            if status == 400 && body.contains("invalid_grant") {
                warn!("Spotify refresh token revoked (invalid_grant); disconnecting Spotify only");
                let _ = self.disconnect_provider(ProviderKind::Sp).await;
            }
            return Err(CoreError::Unauthorized(format!(
                "Spotify token refresh rejected with HTTP {status}"
            )));
        }

        let refreshed: SpotifyTokenResponse = resp.json().await.map_err(|err| {
            CoreError::Provider(format!("Invalid Spotify refresh response: {err}"))
        })?;

        let expires_in = refreshed.expires_in.unwrap_or(3_600).max(60);
        tokens.access_token = refreshed.access_token;
        if let Some(rotated_refresh) = refreshed.refresh_token {
            tokens.refresh_token = Some(rotated_refresh);
        }
        tokens.expires_at_epoch_secs = now_epoch_secs() + expires_in;
        if let Some(scope) = refreshed.scope {
            tokens.scope = Some(scope);
        }

        let updated_secret = tokens.to_redacted_json()?;
        self.vault
            .set_provider_secret(ProviderKind::Sp, &updated_secret)?;

        debug!("Refreshed Spotify OAuth access token cleanly");
        Ok(RedactedSecret::new(tokens.access_token))
    }

    /// Syncs the connected Spotify user's playlists and track ISRCs into SQLite.
    pub async fn sync_spotify_playlists(&self) -> Result<usize, CoreError> {
        let db = Arc::clone(&self.db);
        let account = tokio::task::spawn_blocking(move || {
            AccountsRepository::new(&db).get_by_provider(ProviderKind::Sp)
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        let Some(account) = account else {
            return Ok(0);
        };

        let access_token = self.get_valid_spotify_access_token().await?;
        let playlists_url = format!("{}/me/playlists?limit=50", self.endpoints.spotify_api_base);
        let resp = self
            .http_client
            .get(&playlists_url)
            .bearer_auth(access_token.expose())
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("Spotify playlists fetch failed: {err}")))?;

        if !resp.status().is_success() {
            return Err(CoreError::Provider(format!(
                "Spotify playlists request failed with HTTP {}",
                resp.status().as_u16()
            )));
        }

        let list_payload: SpotifyPlaylistsResponse = resp.json().await.map_err(|err| {
            CoreError::Provider(format!("Invalid Spotify playlists payload: {err}"))
        })?;

        let mut synced_count = 0usize;
        for pl in list_payload.items {
            let tracks_url = format!(
                "{}/playlists/{}/tracks?limit=100",
                self.endpoints.spotify_api_base, pl.id
            );
            let tracks_inputs = match self
                .http_client
                .get(&tracks_url)
                .bearer_auth(access_token.expose())
                .send()
                .await
            {
                Ok(tr_resp) if tr_resp.status().is_success() => tr_resp
                    .json::<SpotifyPlaylistTracksResponse>()
                    .await
                    .map(|p| extract_spotify_track_inputs(p.items))
                    .unwrap_or_default(),
                _ => Vec::new(),
            };

            let pl_input = UpsertSyncPlaylistInput {
                account_id: account.account_id.clone(),
                provider_playlist_id: pl.id,
                name: pl.name,
                artwork_url: pl
                    .images
                    .and_then(|imgs| imgs.into_iter().next())
                    .map(|img| img.url),
            };

            let db_clone = Arc::clone(&self.db);
            tokio::task::spawn_blocking(move || {
                let pl_repo = PlaylistsRepository::new(&db_clone);
                let tracks_repo = TracksRepository::new(&db_clone);
                let playlist_id = pl_repo.upsert_sync_playlist(&pl_input)?;
                let mut track_ids = Vec::with_capacity(tracks_inputs.len());
                for t in &tracks_inputs {
                    track_ids.push(tracks_repo.upsert(t)?);
                }
                pl_repo.replace_tracks(&playlist_id, &track_ids)
            })
            .await
            .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

            synced_count += 1;
        }

        info!(synced_count, "Synced Spotify playlists into SQLite");
        Ok(synced_count)
    }

    /// Connects a YouTube Music account using a sanitized browser cookie header (`RSK-08`).
    pub async fn connect_ytm_cookie(
        &self,
        raw_cookie: &str,
        display_name: Option<&str>,
    ) -> Result<ProviderAccount, CoreError> {
        let (sanitized_cookie, _sapisid) = sanitize_ytm_cookie_header(raw_cookie)?;
        self.vault
            .set_provider_secret(ProviderKind::Ytm, &sanitized_cookie)?;

        let label = display_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("YouTube Music Account")
            .to_owned();

        let input = UpsertAccountInput {
            provider: ProviderKind::Ytm,
            external_user_id: "ytm-cookie-user".to_owned(),
            display_name: label,
            avatar_url: None,
            account_tier: AccountTier::Free,
            credential_ref: VaultKey::YtmSessionCookie.as_str().to_owned(),
        };

        let db = Arc::clone(&self.db);
        let account =
            tokio::task::spawn_blocking(move || AccountsRepository::new(&db).upsert(&input))
                .await
                .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        info!(provider = "YTM", "Connected YouTube Music session cookie");
        Ok(account)
    }

    async fn fetch_ytm_browse_json(
        &self,
        cookie: &str,
        sapisid: &str,
        browse_id: &str,
    ) -> Option<Value> {
        let auth_header = compute_sapisidhash(sapisid, YTM_ORIGIN, now_epoch_secs());
        let browse_url = format!("{}/browse?prettyPrint=false", self.endpoints.ytm_api_base);
        let body = serde_json::json!({
            "context": {
                "client": {
                    "clientName": "WEB_REMIX",
                    "clientVersion": "1.20250101.01.00",
                    "hl": "en",
                    "gl": "US"
                }
            },
            "browseId": browse_id
        });

        let resp = match self
            .http_client
            .post(&browse_url)
            .header("Cookie", cookie)
            .header("Authorization", auth_header)
            .header("Origin", YTM_ORIGIN)
            .header("X-Origin", YTM_ORIGIN)
            .header("Referer", "https://music.youtube.com/")
            .json(&body)
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                warn!(
                    browse_id,
                    status = r.status().as_u16(),
                    "YTM browse request returned non-200"
                );
                return None;
            }
            Err(err) => {
                warn!(browse_id, error = %err, "YTM browse request failed");
                return None;
            }
        };

        resp.json::<Value>().await.ok()
    }

    async fn persist_ytm_playlist_with_tracks(
        &self,
        account_id: String,
        provider_playlist_id: String,
        name: String,
        artwork_url: Option<String>,
        tracks_inputs: Vec<UpsertTrackInput>,
    ) -> Result<(), CoreError> {
        let pl_input = UpsertSyncPlaylistInput {
            account_id,
            provider_playlist_id,
            name,
            artwork_url,
        };
        let db_clone = Arc::clone(&self.db);
        tokio::task::spawn_blocking(move || {
            let pl_repo = PlaylistsRepository::new(&db_clone);
            let tracks_repo = TracksRepository::new(&db_clone);
            let playlist_id = pl_repo.upsert_sync_playlist(&pl_input)?;
            let mut track_ids = Vec::with_capacity(tracks_inputs.len());
            for t in &tracks_inputs {
                track_ids.push(tracks_repo.upsert(t)?);
            }
            pl_repo.replace_tracks(&playlist_id, &track_ids)
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))?
    }

    /// Syncs YouTube Music Liked Music (`FEmusic_liked_videos`/`VLLM`) and user playlists
    /// (`FEmusic_liked_playlists`) with their playable tracks into SQLite.
    pub async fn sync_ytm_playlists(&self) -> Result<usize, CoreError> {
        let db = Arc::clone(&self.db);
        let account = tokio::task::spawn_blocking(move || {
            AccountsRepository::new(&db).get_by_provider(ProviderKind::Ytm)
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        let Some(account) = account else {
            return Ok(0);
        };

        let Some(cookie_secret) = self.vault.get_provider_secret(ProviderKind::Ytm)? else {
            return Ok(0);
        };

        let (_sanitized, sapisid) = sanitize_ytm_cookie_header(cookie_secret.expose())?;
        let mut synced = 0usize;

        // 1. Sync YTM Liked Music (`FEmusic_liked_videos`, falling back to `VLLM`)
        let liked_tracks = match self
            .fetch_ytm_browse_json(cookie_secret.expose(), &sapisid, "FEmusic_liked_videos")
            .await
        {
            Some(json) => {
                let parsed = parse_ytm_browse_tracks(&json, 200);
                if parsed.is_empty() {
                    self.fetch_ytm_browse_json(cookie_secret.expose(), &sapisid, "VLLM")
                        .await
                        .map(|fallback| parse_ytm_browse_tracks(&fallback, 200))
                        .unwrap_or_default()
                } else {
                    parsed
                }
            }
            None => self
                .fetch_ytm_browse_json(cookie_secret.expose(), &sapisid, "VLLM")
                .await
                .map(|fallback| parse_ytm_browse_tracks(&fallback, 200))
                .unwrap_or_default(),
        };

        if !liked_tracks.is_empty() {
            let _ = self
                .persist_ytm_playlist_with_tracks(
                    account.account_id.clone(),
                    "LM".to_owned(),
                    "YTM Liked Music".to_owned(),
                    liked_tracks.first().and_then(|t| t.artwork_url.clone()),
                    liked_tracks,
                )
                .await;
            synced += 1;
        }

        // 2. Sync user playlists (`FEmusic_liked_playlists`) and each playlist's tracks
        let Some(playlists_json) = self
            .fetch_ytm_browse_json(cookie_secret.expose(), &sapisid, "FEmusic_liked_playlists")
            .await
        else {
            return Ok(synced);
        };

        let extracted = extract_ytm_playlists(&playlists_json);
        for (pid, name, art) in extracted.into_iter().take(30) {
            if pid == "LM" || pid == "VLLM" {
                continue;
            }
            let browse_id = if pid.starts_with("VL") {
                pid.clone()
            } else {
                format!("VL{pid}")
            };
            let tracks_inputs = self
                .fetch_ytm_browse_json(cookie_secret.expose(), &sapisid, &browse_id)
                .await
                .map(|pl_json| parse_ytm_browse_tracks(&pl_json, 200))
                .unwrap_or_default();

            let _ = self
                .persist_ytm_playlist_with_tracks(
                    account.account_id.clone(),
                    pid,
                    name,
                    art,
                    tracks_inputs,
                )
                .await;
            synced += 1;
        }

        info!(
            synced,
            "Synced YouTube Music playlists and tracks into SQLite"
        );
        Ok(synced)
    }

    /// Connects a SoundCloud profile via profile URL / username or optional OAuth token.
    pub async fn connect_soundcloud(
        &self,
        profile_url_or_username: Option<&str>,
        oauth_token: Option<&str>,
    ) -> Result<ProviderAccount, CoreError> {
        let token_opt = oauth_token.map(str::trim).filter(|s| !s.is_empty());
        let profile_opt = profile_url_or_username
            .map(str::trim)
            .filter(|s| !s.is_empty());

        if token_opt.is_none() && profile_opt.is_none() {
            return Err(CoreError::Validation(
                "Provide a SoundCloud profile URL/username or OAuth token".to_owned(),
            ));
        }

        if let Some(tok) = token_opt {
            self.vault
                .set_provider_secret(ProviderKind::Sc, &RedactedSecret::new(tok))?;
        }

        let (external_id, display_name, avatar_url) = if let Some(tok) = token_opt {
            let me_url = format!("{}/me", self.endpoints.soundcloud_api_base);
            let resp = self
                .http_client
                .get(&me_url)
                .header("Authorization", format!("OAuth {tok}"))
                .send()
                .await
                .map_err(|err| CoreError::Network(format!("SoundCloud /me failed: {err}")))?;
            if !resp.status().is_success() {
                return Err(CoreError::Unauthorized(format!(
                    "SoundCloud OAuth rejected with HTTP {}",
                    resp.status().as_u16()
                )));
            }
            let val: Value = resp.json().await.map_err(|err| {
                CoreError::Provider(format!("Invalid SoundCloud /me response: {err}"))
            })?;
            parse_soundcloud_user(&val, "sc-user")
        } else {
            let raw = profile_opt.unwrap_or_default();
            let username = raw
                .trim_start_matches("https://soundcloud.com/")
                .trim_start_matches("http://soundcloud.com/")
                .trim_matches('/');
            if username.is_empty() {
                return Err(CoreError::Validation(
                    "Invalid SoundCloud profile URL or username".to_owned(),
                ));
            }
            let profile_url = format!("https://soundcloud.com/{username}");
            let resolve_url = format!(
                "{}/resolve?url={}",
                self.endpoints.soundcloud_api_base, profile_url
            );
            match self.http_client.get(&resolve_url).send().await {
                Ok(r) if r.status().is_success() => {
                    let val: Value = r.json().await.unwrap_or(Value::Null);
                    parse_soundcloud_user(&val, username)
                }
                _ => (username.to_owned(), username.to_owned(), None),
            }
        };

        let input = UpsertAccountInput {
            provider: ProviderKind::Sc,
            external_user_id: external_id,
            display_name,
            avatar_url,
            account_tier: AccountTier::Free,
            credential_ref: VaultKey::SoundCloudOAuthTokens.as_str().to_owned(),
        };

        let db = Arc::clone(&self.db);
        let account =
            tokio::task::spawn_blocking(move || AccountsRepository::new(&db).upsert(&input))
                .await
                .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        info!(provider = "SC", "Connected SoundCloud account");
        Ok(account)
    }

    /// Syncs public or authenticated SoundCloud playlists into SQLite.
    pub async fn sync_soundcloud_playlists(&self) -> Result<usize, CoreError> {
        let db = Arc::clone(&self.db);
        let account = tokio::task::spawn_blocking(move || {
            AccountsRepository::new(&db).get_by_provider(ProviderKind::Sc)
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        let Some(account) = account else {
            return Ok(0);
        };

        let url = format!(
            "{}/users/{}/playlists?limit=50",
            self.endpoints.soundcloud_api_base, account.external_user_id
        );
        let mut req = self.http_client.get(&url);
        if let Ok(Some(tok)) = self.vault.get_provider_secret(ProviderKind::Sc) {
            req = req.header("Authorization", format!("OAuth {}", tok.expose()));
        }

        let resp = match req.send().await {
            Ok(r) if r.status().is_success() => r,
            _ => return Ok(0),
        };
        let json: Value = match resp.json().await {
            Ok(v) => v,
            Err(_) => return Ok(0),
        };

        let items = json
            .get("collection")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        let mut synced = 0usize;
        for pl in items {
            let Some(pid) = pl.get("id").and_then(|v| {
                v.as_u64()
                    .map(|n| n.to_string())
                    .or_else(|| v.as_str().map(str::to_owned))
            }) else {
                continue;
            };
            let name = pl
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("SoundCloud Playlist")
                .to_owned();
            let artwork_url = pl
                .get("artwork_url")
                .and_then(Value::as_str)
                .map(str::to_owned);

            let tracks_inputs: Vec<UpsertTrackInput> = pl
                .get("tracks")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|t| {
                            let tid = t.get("id").and_then(Value::as_u64)?.to_string();
                            let title = t.get("title").and_then(Value::as_str)?.to_owned();
                            let artist = t
                                .get("user")
                                .and_then(|u| u.get("username"))
                                .and_then(Value::as_str)
                                .unwrap_or("SoundCloud Artist")
                                .to_owned();
                            let duration_ms =
                                t.get("duration").and_then(Value::as_u64).unwrap_or(0);
                            let art = t
                                .get("artwork_url")
                                .and_then(Value::as_str)
                                .map(str::to_owned);
                            Some(UpsertTrackInput {
                                provider: ProviderKind::Sc,
                                provider_track_id: tid,
                                title,
                                artist,
                                album: None,
                                duration_ms,
                                artwork_url: art,
                                isrc_code: None,
                                is_preview: false,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();

            let pl_input = UpsertSyncPlaylistInput {
                account_id: account.account_id.clone(),
                provider_playlist_id: pid,
                name,
                artwork_url,
            };

            let db_clone = Arc::clone(&self.db);
            let _ = tokio::task::spawn_blocking(move || {
                let pl_repo = PlaylistsRepository::new(&db_clone);
                let tracks_repo = TracksRepository::new(&db_clone);
                let playlist_id = pl_repo.upsert_sync_playlist(&pl_input)?;
                let mut ids = Vec::with_capacity(tracks_inputs.len());
                for t in &tracks_inputs {
                    ids.push(tracks_repo.upsert(t)?);
                }
                pl_repo.replace_tracks(&playlist_id, &ids)
            })
            .await;

            synced += 1;
        }
        Ok(synced)
    }

    /// Fault-isolated disconnect: removes provider secret from `SecretVault` and deletes
    /// `provider_accounts` row (cascading `SYNC` playlists while preserving `LOCAL` playlists).
    pub async fn disconnect_provider(&self, provider: ProviderKind) -> Result<(), CoreError> {
        self.vault.delete_provider_secret(provider)?;
        let db = Arc::clone(&self.db);
        tokio::task::spawn_blocking(move || {
            AccountsRepository::new(&db).delete_by_provider(provider)
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        info!(
            ?provider,
            "Disconnected provider account and purged vault secret"
        );
        Ok(())
    }

    pub async fn disconnect_by_account_id(&self, account_id: &str) -> Result<(), CoreError> {
        let accounts = self.list_accounts().await?;
        let target = accounts
            .into_iter()
            .find(|a| a.account_id == account_id)
            .ok_or_else(|| CoreError::NotFound(format!("Account '{account_id}' not found")))?;
        self.disconnect_provider(target.provider).await
    }

    pub async fn list_accounts(&self) -> Result<Vec<ProviderAccount>, CoreError> {
        let db = Arc::clone(&self.db);
        tokio::task::spawn_blocking(move || AccountsRepository::new(&db).list_all())
            .await
            .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))?
    }

    pub async fn get_playlists(
        &self,
        include_tracks: bool,
        provider_filter: Option<ProviderKind>,
    ) -> Result<Vec<UnifiedPlaylist>, CoreError> {
        let db = Arc::clone(&self.db);
        let mut playlists = tokio::task::spawn_blocking(move || {
            PlaylistsRepository::new(&db).list_all(include_tracks)
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        if let Some(filter) = provider_filter {
            playlists.retain(|p| p.provider == Some(filter));
        }
        Ok(playlists)
    }

    /// Syncs one provider or all connected providers with strict per-provider fault isolation.
    pub async fn sync_playlists(&self, provider: Option<ProviderKind>) -> Result<usize, CoreError> {
        match provider {
            Some(ProviderKind::Sp) => self.sync_spotify_playlists().await,
            Some(ProviderKind::Ytm) => self.sync_ytm_playlists().await,
            Some(ProviderKind::Sc) => self.sync_soundcloud_playlists().await,
            None => {
                let mut total = 0usize;
                for kind in [ProviderKind::Sp, ProviderKind::Ytm, ProviderKind::Sc] {
                    match self.sync_single_provider(kind).await {
                        Ok(n) => total += n,
                        Err(err) => {
                            warn!(provider = ?kind, error = %err, "Isolated provider playlist sync failed");
                        }
                    }
                }
                Ok(total)
            }
        }
    }

    async fn sync_single_provider(&self, kind: ProviderKind) -> Result<usize, CoreError> {
        match kind {
            ProviderKind::Sp => self.sync_spotify_playlists().await,
            ProviderKind::Ytm => self.sync_ytm_playlists().await,
            ProviderKind::Sc => self.sync_soundcloud_playlists().await,
        }
    }
}

fn extract_spotify_track_inputs(items: Vec<SpotifyPlaylistTrackEntry>) -> Vec<UpsertTrackInput> {
    items
        .into_iter()
        .filter_map(|entry| {
            let track = entry.track?;
            let id = track.id.filter(|s| !s.is_empty())?;
            let title = track.name.filter(|s| !s.is_empty())?;
            let artist = track
                .artists
                .unwrap_or_default()
                .into_iter()
                .map(|a| a.name)
                .collect::<Vec<_>>()
                .join(", ");
            let artist = if artist.is_empty() {
                "Unknown Artist".to_owned()
            } else {
                artist
            };
            let album_name = track.album.as_ref().and_then(|a| a.name.clone());
            let artwork_url = track
                .album
                .and_then(|a| a.images)
                .and_then(|imgs| imgs.into_iter().next())
                .map(|img| img.url);
            let isrc_code = track.external_ids.and_then(|e| e.isrc);

            Some(UpsertTrackInput {
                provider: ProviderKind::Sp,
                provider_track_id: id,
                title,
                artist,
                album: album_name,
                duration_ms: track.duration_ms.unwrap_or(0),
                artwork_url,
                isrc_code,
                is_preview: false,
            })
        })
        .collect()
}

fn parse_soundcloud_user(val: &Value, fallback_name: &str) -> (String, String, Option<String>) {
    let external_id = val
        .get("id")
        .and_then(|v| {
            v.as_u64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(str::to_owned))
        })
        .unwrap_or_else(|| fallback_name.to_owned());
    let display_name = val
        .get("username")
        .or_else(|| val.get("full_name"))
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(fallback_name)
        .to_owned();
    let avatar_url = val
        .get("avatar_url")
        .and_then(Value::as_str)
        .map(str::to_owned);
    (external_id, display_name, avatar_url)
}

fn extract_ytm_playlists(root: &Value) -> Vec<(String, String, Option<String>)> {
    let mut out = Vec::new();
    let mut stack = vec![root];
    while let Some(node) = stack.pop() {
        if let Some(obj) = node.as_object() {
            if let Some(renderer) = obj.get("musicTwoRowItemRenderer") {
                let title = renderer
                    .pointer("/title/runs/0/text")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                let browse_id = renderer
                    .pointer("/navigationEndpoint/browseEndpoint/browseId")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                let thumb = renderer
                    .pointer("/thumbnailRenderer/musicThumbnailRenderer/thumbnail/thumbnails/0/url")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                if let (Some(pid), Some(name)) = (browse_id, title) {
                    if pid.starts_with("VL") || pid.starts_with("PL") {
                        out.push((pid, name, thumb));
                    }
                }
            }
            for v in obj.values() {
                stack.push(v);
            }
        } else if let Some(arr) = node.as_array() {
            for v in arr {
                stack.push(v);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;
    use crate::core::PlaylistSourceType;
    use crate::storage::repositories::playlists::LOCAL_LIKED_PLAYLIST_ID;
    use crate::storage::InMemoryVault;

    #[test]
    fn sha1_matches_rfc3174_vector_and_sapisidhash_format() {
        assert_eq!(sha1_hex(b"abc"), "a9993e364706816aba3e25717850c26c9cd0d89d");
        let hash = compute_sapisidhash("test_sapisid", "https://music.youtube.com", 1_700_000_000);
        assert!(hash.starts_with("SAPISIDHASH 1700000000_"));
        assert_eq!(hash.len(), "SAPISIDHASH 1700000000_".len() + 40);
    }

    #[test]
    fn ytm_cookie_sanitizer_trims_4kb_bloat_to_safe_dpapi_limit() {
        let junk_ga = "x".repeat(1_800);
        let junk_pref = "y".repeat(1_800);
        let bloated = format!(
            "_ga={junk_ga}; VISITOR_INFO1_LIVE=abc123; PREF={junk_pref}; SAPISID=sap_secret_123; SID=sid_456; HSID=hsid_789; YSC=drop_me"
        );
        assert!(bloated.len() > 3_600);

        let (sanitized, sapisid) = sanitize_ytm_cookie_header(&bloated).expect("sanitize cookie");
        assert_eq!(sapisid, "sap_secret_123");
        assert!(sanitized.expose().len() <= MAX_YTM_COOKIE_BYTES);
        assert!(sanitized.expose().contains("SAPISID=sap_secret_123"));
        assert!(sanitized.expose().contains("SID=sid_456"));
        assert!(!sanitized.expose().contains("_ga="));
        assert!(!sanitized.expose().contains("VISITOR_INFO1_LIVE"));
        assert!(!sanitized.expose().contains("PREF="));
        assert_eq!(format!("{sanitized:?}"), "[REDACTED]");

        // Missing SAPISID / __Secure-3PAPISID rejected cleanly
        let missing = sanitize_ytm_cookie_header("SID=abc; HSID=def");
        assert!(matches!(missing, Err(CoreError::Validation(_))));
    }

    async fn spawn_mock_spotify_server(
        product: &'static str,
        refresh_counter: Arc<AtomicUsize>,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock spotify");
        let port = listener.local_addr().expect("local addr").port();

        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let counter = Arc::clone(&refresh_counter);
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 8192];
                    let n = stream.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first_line = req.lines().next().unwrap_or_default();

                    let (status, body) = if first_line.starts_with("POST /api/token") {
                        if req.contains("grant_type=refresh_token") {
                            counter.fetch_add(1, Ordering::SeqCst);
                            (
                                "200 OK",
                                r#"{"access_token":"sp_refreshed_tok_2","refresh_token":"sp_rot_ref_2","expires_in":3600,"token_type":"Bearer"}"#
                                    .to_owned(),
                            )
                        } else {
                            (
                                "200 OK",
                                r#"{"access_token":"sp_initial_tok_1","refresh_token":"sp_init_ref_1","expires_in":3600,"token_type":"Bearer"}"#
                                    .to_owned(),
                            )
                        }
                    } else if first_line.starts_with("GET /v1/me/playlists") {
                        (
                            "200 OK",
                            r#"{"items":[{"id":"pl_sp_1","name":"Focus Beats","images":[{"url":"https://img.sp/pl1.jpg"}]}]}"#
                                .to_owned(),
                        )
                    } else if first_line.starts_with("GET /v1/playlists/pl_sp_1/tracks") {
                        (
                            "200 OK",
                            r#"{"items":[{"track":{"id":"sp_trk_1","name":"Nightcall","duration_ms":258000,"artists":[{"name":"Kavinsky"}],"album":{"name":"OutRun","images":[{"url":"https://img.sp/t1.jpg"}]},"external_ids":{"isrc":"FRZ011000123"}}}]}"#
                                .to_owned(),
                        )
                    } else if first_line.starts_with("GET /v1/me") {
                        (
                            "200 OK",
                            format!(
                                r#"{{"id":"sp_user_42","display_name":"Alex","product":"{product}","images":[{{"url":"https://img.sp/avatar.jpg"}}]}}"#
                            ),
                        )
                    } else {
                        ("404 Not Found", r#"{"error":"not_found"}"#.to_owned())
                    };

                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = stream.write_all(resp.as_bytes()).await;
                    let _ = stream.flush().await;
                });
            }
        });

        format!("http://127.0.0.1:{port}")
    }

    #[tokio::test]
    async fn spotify_pkce_tier_detection_auto_refresh_playlist_sync_and_isolated_disconnect() {
        let refresh_counter = Arc::new(AtomicUsize::new(0));
        let base = spawn_mock_spotify_server("premium", Arc::clone(&refresh_counter)).await;

        let db = Arc::new(Database::open_in_memory().expect("open db"));
        let vault: Arc<dyn SecretVault> = Arc::new(InMemoryVault::new());
        let endpoints = AccountEndpoints {
            spotify_authorize_url: format!("{base}/authorize"),
            spotify_token_url: format!("{base}/api/token"),
            spotify_api_base: format!("{base}/v1"),
            ytm_api_base: format!("{base}/ytm"),
            soundcloud_api_base: format!("{base}/sc"),
        };

        let svc = AccountService::with_endpoints(
            Arc::clone(&db),
            Arc::clone(&vault),
            Client::new(),
            endpoints,
            CancellationToken::new(),
        );

        // BYOK client_id persisted to app_settings
        let cid = svc
            .resolve_spotify_client_id(Some("byok_client_123"))
            .await
            .expect("resolve client_id");
        assert_eq!(cid, "byok_client_123");

        // Exchange code -> detects PREMIUM tier & stores token strictly in SecretVault
        let sp_account = svc
            .exchange_spotify_code_and_connect(
                &cid,
                &RedactedSecret::new("auth_code_1"),
                &RedactedSecret::new("verifier_1"),
                "http://127.0.0.1:43821/callback",
            )
            .await
            .expect("connect spotify");
        assert_eq!(sp_account.account_tier, AccountTier::Premium);
        assert_eq!(sp_account.credential_ref, "oauth_spotify_tokens");
        assert!(vault
            .get_provider_secret(ProviderKind::Sp)
            .expect("vault read")
            .is_some());

        // Sync Spotify playlists & verify ISRC persisted on tracks
        let synced = svc.sync_spotify_playlists().await.expect("sync playlists");
        assert_eq!(synced, 1);
        let all_pl = svc.get_playlists(true, None).await.expect("get playlists");
        let sp_pl = all_pl
            .iter()
            .find(|p| {
                p.source_type == PlaylistSourceType::Sync && p.provider == Some(ProviderKind::Sp)
            })
            .expect("synced spotify playlist");
        assert_eq!(sp_pl.name, "Focus Beats");
        let tracks = sp_pl.tracks.as_ref().expect("tracks loaded");
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].isrc_code.as_deref(), Some("FRZ011000123"));

        // Force token expiry -> verify automatic refresh_token rotation
        let expired = StoredOAuthTokens {
            access_token: "sp_expired_tok".to_owned(),
            refresh_token: Some("sp_init_ref_1".to_owned()),
            expires_at_epoch_secs: 1,
            token_type: "Bearer".to_owned(),
            scope: None,
        };
        vault
            .set_provider_secret(ProviderKind::Sp, &expired.to_redacted_json().expect("json"))
            .expect("set expired");

        let fresh = svc
            .get_valid_spotify_access_token()
            .await
            .expect("auto refresh");
        assert_eq!(fresh.expose(), "sp_refreshed_tok_2");
        assert_eq!(refresh_counter.load(Ordering::SeqCst), 1);

        // Connect YTM & like a track into LOCAL "Liked Across Platforms"
        let ytm_account = svc
            .connect_ytm_cookie("SAPISID=ytm_sap_1; SID=ytm_sid_1", Some("My YTM"))
            .await
            .expect("connect ytm");
        assert_eq!(ytm_account.provider, ProviderKind::Ytm);
        PlaylistsRepository::new(&db)
            .toggle_like_track(&tracks[0].track_id)
            .expect("like track");

        // Disconnect Spotify -> purges Spotify vault secret & SYNC playlists, preserves YTM & LOCAL
        svc.disconnect_provider(ProviderKind::Sp)
            .await
            .expect("disconnect sp");
        assert!(vault
            .get_provider_secret(ProviderKind::Sp)
            .expect("vault sp")
            .is_none());
        assert!(vault
            .get_provider_secret(ProviderKind::Ytm)
            .expect("vault ytm intact")
            .is_some());

        let remaining_accounts = svc.list_accounts().await.expect("list accounts");
        assert_eq!(remaining_accounts.len(), 1);
        assert_eq!(remaining_accounts[0].provider, ProviderKind::Ytm);

        let remaining_pl = svc.get_playlists(true, None).await.expect("remaining pl");
        assert!(remaining_pl
            .iter()
            .all(|p| p.provider != Some(ProviderKind::Sp)));
        let local_liked = remaining_pl
            .iter()
            .find(|p| p.playlist_id == LOCAL_LIKED_PLAYLIST_ID)
            .expect("local liked preserved");
        assert_eq!(local_liked.track_count, 1);
    }

    #[tokio::test]
    async fn spotify_free_tier_detected_accurately() {
        let base = spawn_mock_spotify_server("free", Arc::new(AtomicUsize::new(0))).await;
        let db = Arc::new(Database::open_in_memory().expect("open db"));
        let vault: Arc<dyn SecretVault> = Arc::new(InMemoryVault::new());
        let endpoints = AccountEndpoints {
            spotify_authorize_url: format!("{base}/authorize"),
            spotify_token_url: format!("{base}/api/token"),
            spotify_api_base: format!("{base}/v1"),
            ytm_api_base: format!("{base}/ytm"),
            soundcloud_api_base: format!("{base}/sc"),
        };
        let svc = AccountService::with_endpoints(
            db,
            vault,
            Client::new(),
            endpoints,
            CancellationToken::new(),
        );

        let account = svc
            .exchange_spotify_code_and_connect(
                "client_free",
                &RedactedSecret::new("code_free"),
                &RedactedSecret::new("ver_free"),
                "http://127.0.0.1:43821/callback",
            )
            .await
            .expect("connect spotify free");
        assert_eq!(account.account_tier, AccountTier::Free);
    }

    #[test]
    fn builds_sanitized_ytm_cookie_header_from_webview_pairs() {
        let pairs = vec![
            (
                "PREF".to_owned(),
                "tz=Asia.Ho_Chi_Minh&f6=40000000".to_owned(),
            ),
            (
                "VISITOR_INFO1_LIVE".to_owned(),
                "tracking_noise_12345".to_owned(),
            ),
            ("SAPISID".to_owned(), "abc123sapisid/xyz".to_owned()),
            (
                "__Secure-3PAPISID".to_owned(),
                "abc123sapisid/xyz".to_owned(),
            ),
            ("SID".to_owned(), "sid_val_999".to_owned()),
        ];

        let (sanitized, sapisid) =
            build_ytm_cookie_header_from_pairs(&pairs).expect("build sanitized ytm cookie");
        assert_eq!(sapisid, "abc123sapisid/xyz");
        assert!(sanitized.expose().contains("SAPISID=abc123sapisid/xyz"));
        assert!(sanitized.expose().contains("SID=sid_val_999"));
        assert!(!sanitized.expose().contains("PREF="));
        assert!(!sanitized.expose().contains("VISITOR_INFO1_LIVE="));
        assert!(sanitized.expose().len() <= MAX_YTM_COOKIE_BYTES);

        // Missing SAPISID / __Secure-3PAPISID must be rejected cleanly
        let invalid_pairs = vec![("SID".to_owned(), "only_sid".to_owned())];
        assert!(build_ytm_cookie_header_from_pairs(&invalid_pairs).is_err());
    }

    #[test]
    fn parses_mocked_ytm_liked_browse_json_into_playable_sqlite_tracks() {
        let browse_json = serde_json::json!({
            "contents": {
                "singleColumnBrowseResultsRenderer": {
                    "tabs": [{
                        "tabRenderer": {
                            "content": {
                                "sectionListRenderer": {
                                    "contents": [{
                                        "musicPlaylistShelfRenderer": {
                                            "contents": [{
                                                "musicResponsiveListItemRenderer": {
                                                    "overlay": {
                                                        "musicItemThumbnailOverlayRenderer": {
                                                            "content": {
                                                                "musicPlayButtonRenderer": {
                                                                    "playNavigationEndpoint": {
                                                                        "watchEndpoint": {
                                                                            "videoId": "dQw4w9WgXcQ"
                                                                        }
                                                                    }
                                                                }
                                                            }
                                                        }
                                                    },
                                                    "flexColumns": [
                                                        {
                                                            "musicResponsiveListItemFlexColumnRenderer": {
                                                                "text": {
                                                                    "runs": [{ "text": "Midnight Lofi" }]
                                                                }
                                                            }
                                                        },
                                                        {
                                                            "musicResponsiveListItemFlexColumnRenderer": {
                                                                "text": {
                                                                    "runs": [
                                                                        { "text": "Lofi Beats" },
                                                                        { "text": " • " },
                                                                        { "text": "3:15" }
                                                                    ]
                                                                }
                                                            }
                                                        }
                                                    ]
                                                }
                                            }]
                                        }
                                    }]
                                }
                            }
                        }
                    }]
                }
            }
        });

        let parsed = parse_ytm_browse_tracks(&browse_json, 50);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].provider, ProviderKind::Ytm);
        assert_eq!(parsed[0].provider_track_id, "dQw4w9WgXcQ");
        assert_eq!(parsed[0].title, "Midnight Lofi");
        assert_eq!(parsed[0].artist, "Lofi Beats");
        assert_eq!(parsed[0].duration_ms, 195_000);

        let db = Database::open_in_memory().expect("open in-memory db");
        let acc = AccountsRepository::new(&db)
            .upsert(&UpsertAccountInput {
                provider: ProviderKind::Ytm,
                external_user_id: "ytm-test".to_owned(),
                display_name: "YTM Tester".to_owned(),
                avatar_url: None,
                account_tier: AccountTier::Free,
                credential_ref: VaultKey::YtmSessionCookie.as_str().to_owned(),
            })
            .expect("upsert ytm account");

        let pl_repo = PlaylistsRepository::new(&db);
        let tracks_repo = TracksRepository::new(&db);
        let pl_id = pl_repo
            .upsert_sync_playlist(&UpsertSyncPlaylistInput {
                account_id: acc.account_id,
                provider_playlist_id: "LM".to_owned(),
                name: "YTM Liked Music".to_owned(),
                artwork_url: None,
            })
            .expect("upsert ytm liked playlist");
        let track_id = tracks_repo.upsert(&parsed[0]).expect("upsert track");
        pl_repo
            .replace_tracks(&pl_id, &[track_id])
            .expect("link track to playlist");

        let loaded = pl_repo.list_tracks(&pl_id).expect("load playlist tracks");
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].provider_track_id, "dQw4w9WgXcQ");
        assert_eq!(loaded[0].title, "Midnight Lofi");
    }

    #[test]
    fn parses_ytm_browse_fixed_column_durations_mm_ss_and_hh_mm_ss() {
        let browse_json = serde_json::json!({
            "contents": [
                {
                    "musicResponsiveListItemRenderer": {
                        "playlistItemData": { "videoId": "vid_short" },
                        "flexColumns": [
                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "Track A" }] } } },
                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "Artist A" }] } } }
                        ],
                        "fixedColumns": [
                            { "musicResponsiveListItemFixedColumnRenderer": { "text": { "runs": [{ "text": "3:46" }] } } }
                        ]
                    }
                },
                {
                    "musicResponsiveListItemRenderer": {
                        "playlistItemData": { "videoId": "vid_long" },
                        "flexColumns": [
                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "Track B" }] } } },
                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "Artist B" }] } } }
                        ],
                        "fixedColumns": [
                            { "musicResponsiveListItemFixedColumnRenderer": { "text": { "runs": [{ "text": "1:02:05" }] } } }
                        ]
                    }
                }
            ]
        });

        let parsed = parse_ytm_browse_tracks(&browse_json, 10);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].duration_ms, 226_000);
        assert_eq!(parsed[1].duration_ms, 3_725_000);
    }
}
