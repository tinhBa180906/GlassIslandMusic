use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use reqwest::Client;
use serde_json::{json, Value};
use tracing::{debug, warn};

use crate::core::{CoreError, ProviderKind, RedactedSecret, UnifiedPlaylist, UnifiedTrack};
use crate::providers::account_service::{compute_sapisidhash, sanitize_ytm_cookie_header};
use crate::providers::traits::{
    MusicProvider, ProviderHealth, ResolvedStream, StreamResolverKind, StreamTransport,
};
use crate::providers::ytdlp::YtDlpFallback;
use crate::storage::SecretVault;

const YTM_ORIGIN: &str = "https://music.youtube.com";
const YTM_API_BASE: &str = "https://music.youtube.com/youtubei/v1";
const YTM_SEARCH_URL: &str = "https://music.youtube.com/youtubei/v1/search?prettyPrint=false";
const YTM_PLAYER_URL: &str = "https://music.youtube.com/youtubei/v1/player?prettyPrint=false";
const YTM_SONGS_PARAMS: &str = "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D";

/// YouTube Music provider (`ASM-03`, `ASM-04`).
/// Uses native InnerTube API (authenticated when DPAPI session cookie is present, else Guest Mode)
/// with automatic `yt-dlp` sidecar fallback.
pub struct YtmProvider {
    client: Client,
    ytdlp: YtDlpFallback,
    vault: Option<Arc<dyn SecretVault>>,
}

impl YtmProvider {
    pub fn new(client: Client, ytdlp: YtDlpFallback) -> Self {
        Self {
            client,
            ytdlp,
            vault: None,
        }
    }

    pub fn with_vault(client: Client, ytdlp: YtDlpFallback, vault: Arc<dyn SecretVault>) -> Self {
        Self {
            client,
            ytdlp,
            vault: Some(vault),
        }
    }

    fn ytm_auth_headers(&self) -> Option<(RedactedSecret, String)> {
        let vault = self.vault.as_ref()?;
        let secret = vault
            .get_provider_secret(ProviderKind::Ytm)
            .ok()
            .flatten()?;
        let (sanitized, sapisid) = sanitize_ytm_cookie_header(secret.expose()).ok()?;
        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let auth = compute_sapisidhash(&sapisid, YTM_ORIGIN, now_secs);
        Some((sanitized, auth))
    }

    /// Sends an authenticated InnerTube `like/like` or `like/removelike` request to YouTube Music.
    /// Returns `Ok(false)` gracefully when no YTM session cookie is stored in `SecretVault`.
    pub async fn set_track_like_status_with_base(
        &self,
        api_base: &str,
        video_id: &str,
        liked: bool,
    ) -> Result<bool, CoreError> {
        let Some((cookie, auth)) = self.ytm_auth_headers() else {
            return Ok(false);
        };

        let action = if liked { "like" } else { "removelike" };
        let url = format!("{api_base}/like/{action}?prettyPrint=false");
        let body = json!({
            "context": {
                "client": {
                    "clientName": "WEB_REMIX",
                    "clientVersion": "1.20250101.01.00",
                    "hl": "en",
                    "gl": "US"
                }
            },
            "target": {
                "videoId": video_id
            }
        });

        let resp = self
            .client
            .post(&url)
            .header("Cookie", cookie.expose())
            .header("Authorization", auth)
            .header("Origin", YTM_ORIGIN)
            .header("X-Origin", YTM_ORIGIN)
            .header("Referer", "https://music.youtube.com/")
            .json(&body)
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("YTM like/{action} failed: {err}")))?;

        if !resp.status().is_success() {
            warn!(
                video_id,
                action,
                status = resp.status().as_u16(),
                "YTM like sync returned non-2xx"
            );
            return Ok(false);
        }

        Ok(true)
    }

    async fn resolve_native_stream(&self, video_id: &str) -> Result<ResolvedStream, CoreError> {
        let body = json!({
            "videoId": video_id,
            "context": {
                "client": {
                    "clientName": "ANDROID_MUSIC",
                    "clientVersion": "7.11.50",
                    "androidSdkVersion": 33,
                    "hl": "en",
                    "gl": "US"
                }
            },
            "contentCheckOk": true,
            "racyCheckOk": true
        });

        let mut req = self.client.post(YTM_PLAYER_URL).header(
            "User-Agent",
            "com.google.android.apps.youtube.music/7.11.50 (Linux; U; Android 13)",
        );
        if let Some((cookie, auth)) = self.ytm_auth_headers() {
            req = req
                .header("Cookie", cookie.expose())
                .header("Authorization", auth)
                .header("Origin", YTM_ORIGIN)
                .header("X-Origin", YTM_ORIGIN);
        }

        let resp = req
            .json(&body)
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("YTM player request failed: {err}")))?;

        if !resp.status().is_success() {
            return Err(CoreError::Provider(format!(
                "YTM player HTTP {}",
                resp.status()
            )));
        }

        let json: Value = resp
            .json()
            .await
            .map_err(|err| CoreError::Provider(format!("YTM player JSON decode failed: {err}")))?;

        select_best_ytm_audio_format(&json)
    }
}

#[async_trait]
impl MusicProvider for YtmProvider {
    fn provider_id(&self) -> ProviderKind {
        ProviderKind::Ytm
    }

    async fn search(&self, query: &str, limit: usize) -> Result<Vec<UnifiedTrack>, CoreError> {
        let body = json!({
            "query": query,
            "params": YTM_SONGS_PARAMS,
            "context": {
                "client": {
                    "clientName": "WEB_REMIX",
                    "clientVersion": "1.20241001.01.00",
                    "hl": "en",
                    "gl": "US"
                }
            }
        });

        let mut req = self
            .client
            .post(YTM_SEARCH_URL)
            .header("Origin", YTM_ORIGIN)
            .header("Referer", "https://music.youtube.com/");
        if let Some((cookie, auth)) = self.ytm_auth_headers() {
            req = req
                .header("Cookie", cookie.expose())
                .header("Authorization", auth)
                .header("X-Origin", YTM_ORIGIN);
        }

        let resp = req
            .json(&body)
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("YTM search request failed: {err}")))?;

        if !resp.status().is_success() {
            return Err(CoreError::Provider(format!(
                "YTM search HTTP {}",
                resp.status()
            )));
        }

        let json: Value = resp
            .json()
            .await
            .map_err(|err| CoreError::Provider(format!("YTM search JSON decode failed: {err}")))?;

        Ok(parse_ytm_search_response(&json, limit))
    }

    async fn resolve_stream(&self, provider_track_id: &str) -> Result<ResolvedStream, CoreError> {
        match self.resolve_native_stream(provider_track_id).await {
            Ok(stream) => Ok(stream),
            Err(native_err) => {
                warn!(
                    video_id = provider_track_id,
                    error = %native_err,
                    "YTM native stream extraction failed; invoking yt-dlp fallback"
                );
                let url = format!("https://music.youtube.com/watch?v={provider_track_id}");
                self.ytdlp.resolve_url(&url).await.map_err(|fallback_err| {
                    debug!(error = %fallback_err, "YTM yt-dlp fallback also failed");
                    CoreError::Provider(format!(
                        "YTM stream resolution failed (native: {native_err}; fallback: {fallback_err})"
                    ))
                })
            }
        }
    }

    async fn get_user_playlists(&self) -> Result<Vec<UnifiedPlaylist>, CoreError> {
        // Guest Mode in WBS-2.3; authenticated library sync arrives in WBS-3.3.
        Ok(Vec::new())
    }

    async fn set_track_like_status(
        &self,
        provider_track_id: &str,
        liked: bool,
    ) -> Result<bool, CoreError> {
        self.set_track_like_status_with_base(YTM_API_BASE, provider_track_id, liked)
            .await
    }

    async fn health_check(&self) -> ProviderHealth {
        ProviderHealth {
            provider: ProviderKind::Ytm,
            healthy: true,
            detail: "InnerTube Guest Mode ready (with yt-dlp fallback)".to_owned(),
        }
    }
}

/// Pure-Rust parser for InnerTube `WEB_REMIX` search responses.
pub fn parse_ytm_search_response(json: &Value, limit: usize) -> Vec<UnifiedTrack> {
    let mut tracks = Vec::new();
    collect_responsive_items(json, &mut tracks, limit);
    tracks
}

fn collect_responsive_items(node: &Value, out: &mut Vec<UnifiedTrack>, limit: usize) {
    if out.len() >= limit {
        return;
    }

    if let Some(renderer) = node.get("musicResponsiveListItemRenderer") {
        if let Some(track) = parse_responsive_item(renderer) {
            out.push(track);
            if out.len() >= limit {
                return;
            }
        }
    }

    match node {
        Value::Object(map) => {
            for val in map.values() {
                collect_responsive_items(val, out, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        Value::Array(arr) => {
            for val in arr {
                collect_responsive_items(val, out, limit);
                if out.len() >= limit {
                    return;
                }
            }
        }
        _ => {}
    }
}

fn parse_responsive_item(renderer: &Value) -> Option<UnifiedTrack> {
    let video_id = renderer
        .pointer("/playlistItemData/videoId")
        .or_else(|| renderer.pointer("/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/videoId"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())?;

    let flex_columns = renderer.get("flexColumns").and_then(Value::as_array)?;
    let title = extract_column_text(flex_columns.first()?, 0)?;

    let mut artist = String::new();
    let mut album: Option<String> = None;
    let mut duration_ms: u64 = 0;

    if let Some(second_col) = flex_columns.get(1) {
        let runs = second_col
            .pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs")
            .and_then(Value::as_array);
        if let Some(runs) = runs {
            let parts: Vec<&str> = runs
                .iter()
                .filter_map(|r| r.get("text").and_then(Value::as_str))
                .map(str::trim)
                .filter(|t| !t.is_empty() && *t != "•" && *t != "·" && *t != "Song")
                .collect();

            if let Some(first) = parts.first() {
                artist = (*first).to_owned();
            }
            for part in parts.iter().skip(1) {
                if let Some(parsed_ms) = parse_duration_label(part) {
                    duration_ms = parsed_ms;
                } else if album.is_none() {
                    album = Some((*part).to_owned());
                }
            }
        }
    }

    // YTM playlists & Liked Music place track duration inside `fixedColumns`
    if duration_ms == 0 {
        if let Some(fixed_cols) = renderer.get("fixedColumns").and_then(Value::as_array) {
            'fixed: for col in fixed_cols {
                if let Some(runs) = col
                    .pointer("/musicResponsiveListItemFixedColumnRenderer/text/runs")
                    .and_then(Value::as_array)
                {
                    for run in runs {
                        if let Some(text) = run.get("text").and_then(Value::as_str) {
                            if let Some(parsed_ms) = parse_duration_label(text) {
                                duration_ms = parsed_ms;
                                break 'fixed;
                            }
                        }
                    }
                }
            }
        }
    }

    if artist.is_empty() {
        artist = "Unknown Artist".to_owned();
    }

    let artwork_url = renderer
        .pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails")
        .and_then(Value::as_array)
        .and_then(|thumbs| {
            thumbs
                .iter()
                .filter_map(|t| {
                    let url = t.get("url").and_then(Value::as_str)?;
                    let width = t.get("width").and_then(Value::as_u64).unwrap_or(0);
                    Some((width, url))
                })
                .filter(|(w, _)| *w <= 300)
                .max_by_key(|(w, _)| *w)
                .or_else(|| {
                    thumbs
                        .last()
                        .and_then(|t| t.get("url").and_then(Value::as_str).map(|u| (0, u)))
                })
                .map(|(_, u)| u.to_owned())
        });

    Some(UnifiedTrack {
        track_id: format!("ytm:{video_id}"),
        provider: ProviderKind::Ytm,
        provider_track_id: video_id.to_owned(),
        title,
        artist,
        album,
        duration_ms,
        artwork_url,
        isrc_code: None,
        is_preview: false,
        is_liked: false,
    })
}

fn extract_column_text(col: &Value, run_index: usize) -> Option<String> {
    col.pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs")
        .and_then(Value::as_array)?
        .get(run_index)?
        .get("text")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

pub fn parse_duration_label(label: &str) -> Option<u64> {
    let parts: Vec<&str> = label.trim().split(':').collect();
    if parts.len() < 2 || parts.len() > 3 {
        return None;
    }
    let mut total_secs: u64 = 0;
    for part in parts {
        let val = part.parse::<u64>().ok()?;
        total_secs = total_secs.checked_mul(60)?.checked_add(val)?;
    }
    Some(total_secs.saturating_mul(1000))
}

/// Selects the best pure-Rust `symphonia`-compatible direct audio format from InnerTube `/player` JSON.
/// Prioritizes `itag == 140` (`audio/mp4` AAC 128kbps) and skips `signatureCipher`-only entries.
pub fn select_best_ytm_audio_format(json: &Value) -> Result<ResolvedStream, CoreError> {
    let status = json
        .pointer("/playabilityStatus/status")
        .and_then(Value::as_str)
        .unwrap_or("UNKNOWN");
    if status != "OK" {
        let reason = json
            .pointer("/playabilityStatus/reason")
            .and_then(Value::as_str)
            .unwrap_or("unplayable");
        return Err(CoreError::Provider(format!(
            "YTM playability status {status}: {reason}"
        )));
    }

    let formats = json
        .pointer("/streamingData/adaptiveFormats")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            CoreError::Provider("YTM player response missing adaptiveFormats".to_owned())
        })?;

    let mut best_candidate: Option<(u8, u64, ResolvedStream)> = None;

    for fmt in formats {
        // Must have a direct un-ciphered `url` (skip `signatureCipher`-only entries so yt-dlp handles them).
        let Some(url) = fmt
            .get("url")
            .and_then(Value::as_str)
            .filter(|u| !u.trim().is_empty())
        else {
            continue;
        };

        let mime = fmt
            .get("mimeType")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if !mime.starts_with("audio/") {
            continue;
        }

        let itag = fmt.get("itag").and_then(Value::as_u64).unwrap_or(0);
        let bitrate = fmt.get("bitrate").and_then(Value::as_u64).unwrap_or(0);
        let duration_ms = fmt
            .get("approxDurationMs")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<u64>().ok());

        let (priority, hint_ext) = if itag == 140 {
            (3_u8, Some("m4a".to_owned()))
        } else if mime.starts_with("audio/mp4") {
            (2_u8, Some("m4a".to_owned()))
        } else if mime.starts_with("audio/mpeg") {
            (1_u8, Some("mp3".to_owned()))
        } else {
            // Skip Opus-only webm containers (not enabled in pure-Rust SymphoniaDecoder)
            continue;
        };

        let candidate = ResolvedStream {
            url: url.to_owned(),
            hint_ext,
            headers: Vec::new(),
            duration_ms,
            is_preview_only: false,
            transport: StreamTransport::Progressive,
            resolved_via: StreamResolverKind::Native,
        };

        let replace = match &best_candidate {
            None => true,
            Some((best_prio, best_br, _)) => {
                priority > *best_prio || (priority == *best_prio && bitrate > *best_br)
            }
        };

        if replace {
            best_candidate = Some((priority, bitrate, candidate));
        }
    }

    best_candidate.map(|(_, _, s)| s).ok_or_else(|| {
        CoreError::Provider(
            "No direct pure-Rust compatible (m4a/mp3) audio format available in YTM response"
                .to_owned(),
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ytm_search_fixture_with_duration_artist_album_and_thumbnail() {
        let fixture = json!({
            "contents": {
                "tabbedSearchResultsRenderer": {
                    "tabs": [{
                        "tabRenderer": {
                            "content": {
                                "sectionListRenderer": {
                                    "contents": [{
                                        "musicShelfRenderer": {
                                            "contents": [{
                                                "musicResponsiveListItemRenderer": {
                                                    "playlistItemData": { "videoId": "abc123XYZ" },
                                                    "thumbnail": {
                                                        "musicThumbnailRenderer": {
                                                            "thumbnail": {
                                                                "thumbnails": [
                                                                    { "url": "https://img/60.jpg", "width": 60 },
                                                                    { "url": "https://img/226.jpg", "width": 226 },
                                                                    { "url": "https://img/544.jpg", "width": 544 }
                                                                ]
                                                            }
                                                        }
                                                    },
                                                    "flexColumns": [
                                                        {
                                                            "musicResponsiveListItemFlexColumnRenderer": {
                                                                "text": { "runs": [{ "text": "Blinding Lights" }] }
                                                            }
                                                        },
                                                        {
                                                            "musicResponsiveListItemFlexColumnRenderer": {
                                                                "text": {
                                                                    "runs": [
                                                                        { "text": "The Weeknd" },
                                                                        { "text": " • " },
                                                                        { "text": "After Hours" },
                                                                        { "text": " • " },
                                                                        { "text": "3:45" }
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

        let tracks = parse_ytm_search_response(&fixture, 10);
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].provider, ProviderKind::Ytm);
        assert_eq!(tracks[0].provider_track_id, "abc123XYZ");
        assert_eq!(tracks[0].title, "Blinding Lights");
        assert_eq!(tracks[0].artist, "The Weeknd");
        assert_eq!(tracks[0].album.as_deref(), Some("After Hours"));
        assert_eq!(tracks[0].duration_ms, 225_000);
        assert_eq!(
            tracks[0].artwork_url.as_deref(),
            Some("https://img/226.jpg")
        );
    }

    #[test]
    fn selects_itag_140_and_rejects_signature_cipher_only_responses() {
        let player_ok = json!({
            "playabilityStatus": { "status": "OK" },
            "streamingData": {
                "adaptiveFormats": [
                    { "itag": 251, "mimeType": "audio/webm; codecs=\"opus\"", "bitrate": 160000, "url": "https://cdn/opus" },
                    { "itag": 139, "mimeType": "audio/mp4; codecs=\"mp4a.40.5\"", "bitrate": 48000, "url": "https://cdn/low.m4a" },
                    { "itag": 140, "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "bitrate": 128000, "approxDurationMs": "225000", "url": "https://cdn/140.m4a" }
                ]
            }
        });

        let chosen = select_best_ytm_audio_format(&player_ok).expect("select itag 140");
        assert_eq!(chosen.url, "https://cdn/140.m4a");
        assert_eq!(chosen.hint_ext.as_deref(), Some("m4a"));
        assert_eq!(chosen.duration_ms, Some(225_000));
        assert_eq!(chosen.resolved_via, StreamResolverKind::Native);

        // Cipher-only format must error cleanly so yt-dlp fallback triggers
        let cipher_only = json!({
            "playabilityStatus": { "status": "OK" },
            "streamingData": {
                "adaptiveFormats": [
                    { "itag": 140, "mimeType": "audio/mp4", "signatureCipher": "s=abc&url=https://..." }
                ]
            }
        });
        assert!(select_best_ytm_audio_format(&cipher_only).is_err());
    }

    #[tokio::test]
    async fn syncs_like_and_removelike_with_sapisidhash_and_video_id() {
        use crate::storage::InMemoryVault;
        use std::sync::Mutex;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let captured = Arc::new(Mutex::new(Vec::<String>::new()));
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock ytm server");
        let addr = listener.local_addr().expect("local addr");

        let cap_srv = Arc::clone(&captured);
        let srv = tokio::spawn(async move {
            for _ in 0..2 {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let mut buf = [0u8; 4096];
                let n = sock.read(&mut buf).await.unwrap_or(0);
                let raw = String::from_utf8_lossy(&buf[..n]).into_owned();
                if let Ok(mut guard) = cap_srv.lock() {
                    guard.push(raw);
                }
                let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
                let _ = sock.write_all(resp.as_bytes()).await;
            }
        });

        let vault: Arc<dyn SecretVault> = Arc::new(InMemoryVault::new());
        vault
            .set_provider_secret(
                ProviderKind::Ytm,
                &RedactedSecret::new("SAPISID=test_sapisid_val; SID=test_sid"),
            )
            .expect("store mock ytm cookie");

        let provider = YtmProvider::with_vault(Client::new(), YtDlpFallback::default(), vault);
        let base = format!("http://{addr}/youtubei/v1");

        let liked_ok = provider
            .set_track_like_status_with_base(&base, "dQw4w9WgXcQ", true)
            .await
            .expect("like call");
        assert!(liked_ok);

        let unliked_ok = provider
            .set_track_like_status_with_base(&base, "dQw4w9WgXcQ", false)
            .await
            .expect("removelike call");
        assert!(unliked_ok);

        let _ = srv.await;
        let reqs = captured.lock().expect("lock captured");
        assert_eq!(reqs.len(), 2);
        assert!(reqs[0].contains("POST /youtubei/v1/like/like?prettyPrint=false"));
        assert!(
            reqs[0].contains("authorization: SAPISIDHASH ")
                || reqs[0].contains("Authorization: SAPISIDHASH ")
        );
        assert!(reqs[0].contains("\"videoId\":\"dQw4w9WgXcQ\""));
        assert!(reqs[1].contains("POST /youtubei/v1/like/removelike?prettyPrint=false"));
        assert!(reqs[1].contains("\"videoId\":\"dQw4w9WgXcQ\""));
    }
}
