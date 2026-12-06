//! Authenticated Spotify Web API client for track search & ISRC extraction (`FR-C05`).

use std::sync::Arc;

use reqwest::{Client, StatusCode};
use serde_json::Value;
use url::Url;

use crate::core::{CoreError, ProviderKind, UnifiedTrack};
use crate::providers::account_service::AccountService;

pub const DEFAULT_SPOTIFY_API_ORIGIN: &str = "https://api.spotify.com";

/// Parses a Spotify Web API `/v1/search?type=track` JSON payload into `UnifiedTrack`s,
/// preserving `external_ids.isrc` for `CrossMatcher` Tier-2 exact matching.
pub fn parse_spotify_search_response(json: &Value, limit: usize) -> Vec<UnifiedTrack> {
    let Some(items) = json.pointer("/tracks/items").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut out = Vec::with_capacity(items.len().min(limit));
    for item in items.iter().take(limit) {
        let Some(id) = item
            .get("id")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let Some(title) = item
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let artist = item
            .get("artists")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|a| a.get("name").and_then(Value::as_str))
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Unknown Artist".to_owned());

        let album = item
            .pointer("/album/name")
            .and_then(Value::as_str)
            .map(str::to_owned);

        let artwork_url =
            pick_best_thumbnail(item.pointer("/album/images").and_then(Value::as_array));
        let duration_ms = item.get("duration_ms").and_then(Value::as_u64).unwrap_or(0);
        let isrc_code = item
            .pointer("/external_ids/isrc")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);

        out.push(UnifiedTrack {
            track_id: format!("sp:{id}"),
            provider: ProviderKind::Sp,
            provider_track_id: id.to_owned(),
            title: title.to_owned(),
            artist,
            album,
            duration_ms,
            artwork_url,
            isrc_code,
            is_preview: false,
            is_liked: false,
        });
    }
    out
}

fn pick_best_thumbnail(images: Option<&Vec<Value>>) -> Option<String> {
    let arr = images?;
    // Prefer an image <= 300px wide for fast Island rendering, otherwise fall back to first image.
    let small = arr.iter().find(|img| {
        img.get("width")
            .and_then(Value::as_u64)
            .map(|w| w <= 300)
            .unwrap_or(false)
    });
    small
        .or_else(|| arr.first())
        .and_then(|img| img.get("url"))
        .and_then(Value::as_str)
        .map(str::to_owned)
}

/// Authenticated Spotify Web API client backed by `AccountService::get_valid_spotify_access_token`.
pub struct SpotifyApiClient {
    http_client: Client,
    accounts: Arc<AccountService>,
    api_origin: String,
}

impl SpotifyApiClient {
    pub fn new(http_client: Client, accounts: Arc<AccountService>) -> Self {
        Self::with_origin(http_client, accounts, DEFAULT_SPOTIFY_API_ORIGIN)
    }

    pub fn with_origin(
        http_client: Client,
        accounts: Arc<AccountService>,
        api_origin: impl Into<String>,
    ) -> Self {
        Self {
            http_client,
            accounts,
            api_origin: api_origin.into().trim_end_matches('/').to_owned(),
        }
    }

    /// Searches Spotify tracks using the user's OAuth access token (auto-refreshing if needed).
    pub async fn search_tracks(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<Vec<UnifiedTrack>, CoreError> {
        let trimmed = query.trim();
        if trimmed.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }

        let clamped_limit = limit.clamp(1, 50).to_string();
        let search_endpoint = format!("{}/v1/search", self.api_origin);
        let url = Url::parse_with_params(
            &search_endpoint,
            &[
                ("q", trimmed),
                ("type", "track"),
                ("limit", clamped_limit.as_str()),
            ],
        )
        .map_err(|err| CoreError::Validation(format!("Invalid Spotify search URL: {err}")))?;

        let token = self.accounts.get_valid_spotify_access_token().await?;
        let resp = self
            .http_client
            .get(url.clone())
            .bearer_auth(token.expose())
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("Spotify search request failed: {err}")))?;

        let status = resp.status();
        if status == StatusCode::TOO_MANY_REQUESTS {
            let retry_after = resp
                .headers()
                .get("Retry-After")
                .and_then(|h| h.to_str().ok())
                .unwrap_or("unknown");
            return Err(CoreError::Network(format!(
                "Spotify API rate limited (Retry-After: {retry_after}s)"
            )));
        }
        if status == StatusCode::UNAUTHORIZED {
            return Err(CoreError::Unauthorized(
                "Spotify access token was rejected (HTTP 401)".to_owned(),
            ));
        }
        if !status.is_success() {
            return Err(CoreError::Provider(format!(
                "Spotify search failed with HTTP {}",
                status.as_u16()
            )));
        }

        let json: Value = resp.json().await.map_err(|err| {
            CoreError::Provider(format!("Invalid Spotify search JSON response: {err}"))
        })?;
        Ok(parse_spotify_search_response(&json, limit))
    }
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio_util::sync::CancellationToken;

    use super::*;
    use crate::providers::{AccountEndpoints, StoredOAuthTokens};
    use crate::storage::{Database, InMemoryVault, SecretVault};

    #[tokio::test]
    async fn spotify_api_search_extracts_isrc_and_handles_disconnected_account() {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock spotify search");
        let port = listener.local_addr().expect("local addr").port();

        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = vec![0u8; 4096];
                let _ = stream.read(&mut buf).await;
                let body = r#"{
                    "tracks": {
                        "items": [{
                            "id": "4uLU6hMCjMI75M1A2tKUQC",
                            "name": "Never Gonna Give You Up",
                            "duration_ms": 213573,
                            "artists": [{"name": "Rick Astley"}],
                            "album": {
                                "name": "Whenever You Need Somebody",
                                "images": [
                                    {"url": "https://img.sp/640.jpg", "width": 640},
                                    {"url": "https://img.sp/300.jpg", "width": 300}
                                ]
                            },
                            "external_ids": {"isrc": "GBARL9300135"}
                        }]
                    }
                }"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.flush().await;
            }
        });

        let db = Arc::new(Database::open_in_memory().expect("open db"));
        let vault: Arc<dyn SecretVault> = Arc::new(InMemoryVault::new());
        let accounts = Arc::new(AccountService::with_endpoints(
            db,
            Arc::clone(&vault),
            Client::new(),
            AccountEndpoints::default(),
            CancellationToken::new(),
        ));
        let api = SpotifyApiClient::with_origin(
            Client::new(),
            Arc::clone(&accounts),
            format!("http://127.0.0.1:{port}"),
        );

        // Disconnected account returns clean Unauthorized
        let err = api.search_tracks("rick", 5).await;
        assert!(matches!(err, Err(CoreError::Unauthorized(_))));

        // Connected account parses tracks + ISRC + <=300px artwork cleanly
        let valid = StoredOAuthTokens {
            access_token: "valid_sp_token".to_owned(),
            refresh_token: None,
            expires_at_epoch_secs: 4_000_000_000,
            token_type: "Bearer".to_owned(),
            scope: None,
        };
        vault
            .set_provider_secret(
                ProviderKind::Sp,
                &valid.to_redacted_json().expect("serialize"),
            )
            .expect("store token");

        let tracks = api.search_tracks("rick", 5).await.expect("search tracks");
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].provider, ProviderKind::Sp);
        assert_eq!(tracks[0].isrc_code.as_deref(), Some("GBARL9300135"));
        assert_eq!(
            tracks[0].artwork_url.as_deref(),
            Some("https://img.sp/300.jpg")
        );
    }
}
