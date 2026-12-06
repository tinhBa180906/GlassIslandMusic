use std::sync::RwLock;

use async_trait::async_trait;
use reqwest::{Client, StatusCode};
use serde_json::Value;
use tracing::{debug, warn};

use crate::core::{CoreError, ProviderKind, UnifiedPlaylist, UnifiedTrack};
use crate::providers::traits::{
    MusicProvider, ProviderHealth, ResolvedStream, StreamResolverKind, StreamTransport,
};
use crate::providers::ytdlp::YtDlpFallback;

const SC_HOME_URL: &str = "https://soundcloud.com";
const SC_API_V2_BASE: &str = "https://api-v2.soundcloud.com";

/// SoundCloud Guest-Mode provider (`ASM-03`, `ASM-04`, `ASM-06`).
/// Automatically discovers & refreshes public `client_id`, flags Go+ 30s previews,
/// prefers progressive MP3 over HLS, and falls back to `yt-dlp` on extraction failure.
pub struct SoundCloudProvider {
    client: Client,
    client_id: RwLock<Option<String>>,
    ytdlp: YtDlpFallback,
}

impl SoundCloudProvider {
    pub fn new(client: Client, ytdlp: YtDlpFallback) -> Self {
        Self {
            client,
            client_id: RwLock::new(None),
            ytdlp,
        }
    }

    pub fn with_client_id(client: Client, client_id: String, ytdlp: YtDlpFallback) -> Self {
        Self {
            client,
            client_id: RwLock::new(Some(client_id)),
            ytdlp,
        }
    }

    async fn get_or_discover_client_id(&self, force_refresh: bool) -> Result<String, CoreError> {
        if !force_refresh {
            if let Ok(guard) = self.client_id.read() {
                if let Some(cached) = guard.as_ref() {
                    return Ok(cached.clone());
                }
            }
        }

        let html = self
            .client
            .get(SC_HOME_URL)
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("SoundCloud homepage fetch failed: {err}")))?
            .text()
            .await
            .map_err(|err| CoreError::Network(format!("SoundCloud homepage read failed: {err}")))?;

        let script_urls = extract_soundcloud_script_urls(&html);
        for script_url in script_urls.into_iter().take(8) {
            if let Ok(resp) = self.client.get(&script_url).send().await {
                if let Ok(js) = resp.text().await {
                    if let Some(found) = extract_client_id_from_script(&js) {
                        if let Ok(mut guard) = self.client_id.write() {
                            *guard = Some(found.clone());
                        }
                        return Ok(found);
                    }
                }
            }
        }

        Err(CoreError::Provider(
            "Unable to discover SoundCloud public client_id".to_owned(),
        ))
    }

    async fn fetch_json_with_client_id(&self, base_endpoint: &str) -> Result<Value, CoreError> {
        let mut client_id = self.get_or_discover_client_id(false).await?;
        for attempt in 0..2 {
            let sep = if base_endpoint.contains('?') {
                '&'
            } else {
                '?'
            };
            let url = format!("{base_endpoint}{sep}client_id={client_id}");
            let resp = self.client.get(&url).send().await.map_err(|err| {
                CoreError::Network(format!("SoundCloud API request failed: {err}"))
            })?;

            if matches!(
                resp.status(),
                StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
            ) && attempt == 0
            {
                debug!("SoundCloud client_id expired; refreshing automatically");
                client_id = self.get_or_discover_client_id(true).await?;
                continue;
            }

            if !resp.status().is_success() {
                return Err(CoreError::Provider(format!(
                    "SoundCloud API HTTP {}",
                    resp.status()
                )));
            }

            return resp.json::<Value>().await.map_err(|err| {
                CoreError::Provider(format!("SoundCloud JSON decode failed: {err}"))
            });
        }

        Err(CoreError::Unauthorized(
            "SoundCloud client_id rejected after refresh".to_owned(),
        ))
    }

    async fn resolve_native_stream(&self, track_id: &str) -> Result<ResolvedStream, CoreError> {
        let meta_url = format!("{SC_API_V2_BASE}/tracks/{track_id}");
        let meta_json = self.fetch_json_with_client_id(&meta_url).await?;
        let duration_ms = meta_json
            .get("full_duration")
            .or_else(|| meta_json.get("duration"))
            .and_then(Value::as_u64);

        let (transcoding_url, transport, hint_ext, is_preview_only) =
            select_soundcloud_transcoding(&meta_json)?;

        let signed_json = self.fetch_json_with_client_id(&transcoding_url).await?;
        let final_url = signed_json
            .get("url")
            .and_then(Value::as_str)
            .filter(|u| !u.trim().is_empty())
            .ok_or_else(|| {
                CoreError::Provider("SoundCloud transcoding response missing stream url".to_owned())
            })?
            .to_owned();

        Ok(ResolvedStream {
            url: final_url,
            hint_ext,
            headers: Vec::new(),
            duration_ms,
            is_preview_only,
            transport,
            resolved_via: StreamResolverKind::Native,
        })
    }
}

#[async_trait]
impl MusicProvider for SoundCloudProvider {
    fn provider_id(&self) -> ProviderKind {
        ProviderKind::Sc
    }

    async fn search(&self, query: &str, limit: usize) -> Result<Vec<UnifiedTrack>, CoreError> {
        let encoded_query = url_encode_query(query);
        let endpoint = format!(
            "{SC_API_V2_BASE}/search/tracks?q={encoded_query}&limit={}",
            limit.clamp(1, 50)
        );
        let json = self.fetch_json_with_client_id(&endpoint).await?;
        Ok(parse_soundcloud_search_response(&json, limit))
    }

    async fn resolve_stream(&self, provider_track_id: &str) -> Result<ResolvedStream, CoreError> {
        match self.resolve_native_stream(provider_track_id).await {
            Ok(stream) => Ok(stream),
            Err(native_err) => {
                warn!(
                    track_id = provider_track_id,
                    error = %native_err,
                    "SoundCloud native stream resolution failed; invoking yt-dlp fallback"
                );
                let fallback_url = format!("https://api.soundcloud.com/tracks/{provider_track_id}");
                self.ytdlp
                    .resolve_url(&fallback_url)
                    .await
                    .map_err(|fallback_err| {
                        CoreError::Provider(format!(
                            "SoundCloud stream resolution failed (native: {native_err}; fallback: {fallback_err})"
                        ))
                    })
            }
        }
    }

    async fn get_user_playlists(&self) -> Result<Vec<UnifiedPlaylist>, CoreError> {
        Ok(Vec::new())
    }

    async fn health_check(&self) -> ProviderHealth {
        ProviderHealth {
            provider: ProviderKind::Sc,
            healthy: true,
            detail: "SoundCloud API v2 Guest Mode ready (auto client_id + yt-dlp fallback)"
                .to_owned(),
        }
    }
}

fn extract_soundcloud_script_urls(html: &str) -> Vec<String> {
    let mut urls = Vec::new();
    let mut rest = html;
    while let Some(idx) = rest.find("https://a-v2.sndcdn.com/assets/") {
        let candidate = &rest[idx..];
        if let Some(end) = candidate.find(".js") {
            let full = &candidate[..end + 3];
            if !full.contains('"') && !full.contains('\'') && !full.contains('<') {
                urls.push(full.to_owned());
            }
            rest = &candidate[end + 3..];
        } else {
            break;
        }
    }
    urls.reverse();
    urls
}

/// Pure-Rust extractor scanning SoundCloud JS bundle text for `client_id:"..."` or `client_id="..."`.
pub fn extract_client_id_from_script(js: &str) -> Option<String> {
    for pattern in ["client_id:\"", "client_id:'", "client_id=\""] {
        let mut search = js;
        while let Some(pos) = search.find(pattern) {
            let after = &search[pos + pattern.len()..];
            let quote = pattern.as_bytes()[pattern.len() - 1] as char;
            if let Some(end) = after.find(quote) {
                let candidate = &after[..end];
                if (20..=48).contains(&candidate.len())
                    && candidate
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
                {
                    return Some(candidate.to_owned());
                }
            }
            search = &search[pos + pattern.len()..];
        }
    }
    None
}

/// Pure-Rust parser for SoundCloud API v2 `/search/tracks` responses (enforcing `ASM-06` Go+ preview flag).
pub fn parse_soundcloud_search_response(json: &Value, limit: usize) -> Vec<UnifiedTrack> {
    let Some(collection) = json.get("collection").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut tracks = Vec::new();
    for item in collection.iter().take(limit) {
        let Some(id_num) = item.get("id").and_then(Value::as_u64) else {
            continue;
        };
        let provider_track_id = id_num.to_string();
        let Some(title) = item
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };

        let artist = item
            .pointer("/user/username")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Unknown Artist")
            .to_owned();

        let duration_ms = item
            .get("full_duration")
            .or_else(|| item.get("duration"))
            .and_then(Value::as_u64)
            .unwrap_or(0);

        let artwork_url = item
            .get("artwork_url")
            .and_then(Value::as_str)
            .or_else(|| item.pointer("/user/avatar_url").and_then(Value::as_str))
            .map(|u| u.replace("-large.", "-t300x300."));

        let isrc_code = item
            .pointer("/publisher_metadata/isrc")
            .and_then(Value::as_str)
            .map(str::to_owned);

        let is_preview = detect_soundcloud_preview(item);

        tracks.push(UnifiedTrack {
            track_id: format!("sc:{provider_track_id}"),
            provider: ProviderKind::Sc,
            provider_track_id,
            title: title.to_owned(),
            artist,
            album: None,
            duration_ms,
            artwork_url,
            isrc_code,
            is_preview,
            is_liked: false,
        });
    }

    tracks
}

pub fn detect_soundcloud_preview(track_json: &Value) -> bool {
    let policy_snip = track_json
        .get("policy")
        .and_then(Value::as_str)
        .is_some_and(|p| p.eq_ignore_ascii_case("SNIP"));
    let go_plus_tier = track_json
        .get("monetization_model")
        .and_then(Value::as_str)
        .is_some_and(|m| m.eq_ignore_ascii_case("SUB_HIGH_TIER"));
    let snipped_flag = track_json
        .get("snipped")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    policy_snip || go_plus_tier || snipped_flag
}

/// Selects the preferred SoundCloud transcoding URL, prioritizing `progressive` (`audio/mpeg` MP3) over `hls`.
pub fn select_soundcloud_transcoding(
    track_json: &Value,
) -> Result<(String, StreamTransport, Option<String>, bool), CoreError> {
    let transcodings = track_json
        .pointer("/media/transcodings")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            CoreError::Provider("SoundCloud track missing media.transcodings".to_owned())
        })?;

    let is_track_preview = detect_soundcloud_preview(track_json);
    let mut best: Option<(u8, String, StreamTransport, Option<String>, bool)> = None;

    for tc in transcodings {
        let Some(url) = tc
            .get("url")
            .and_then(Value::as_str)
            .filter(|u| !u.trim().is_empty())
        else {
            continue;
        };

        let protocol = tc
            .pointer("/format/protocol")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let mime = tc
            .pointer("/format/mime_type")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let snipped = tc.get("snipped").and_then(Value::as_bool).unwrap_or(false);

        let (priority, transport, hint_ext) = if protocol == "progressive" && mime.contains("mpeg")
        {
            (3_u8, StreamTransport::Progressive, Some("mp3".to_owned()))
        } else if protocol == "progressive" {
            (2_u8, StreamTransport::Progressive, Some("mp3".to_owned()))
        } else if protocol == "hls" && mime.contains("mpeg") {
            (1_u8, StreamTransport::Hls, Some("mp3".to_owned()))
        } else if protocol == "hls" {
            (0_u8, StreamTransport::Hls, Some("m4a".to_owned()))
        } else {
            continue;
        };

        let replace = match &best {
            None => true,
            Some((best_prio, _, _, _, _)) => priority > *best_prio,
        };
        if replace {
            best = Some((
                priority,
                url.to_owned(),
                transport,
                hint_ext,
                is_track_preview || snipped,
            ));
        }
    }

    best.map(|(_, url, transport, ext, preview)| (url, transport, ext, preview))
        .ok_or_else(|| CoreError::Provider("No playable SoundCloud transcoding found".to_owned()))
}

fn url_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else if byte == b' ' {
            out.push_str("%20");
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn extracts_client_id_from_js_bundle() {
        let js = r#"var a=1;const cfg={client_id:"aBcDeFgHiJkLmNoPqRsTuVwXyZ123456",env:"prod"};"#;
        assert_eq!(
            extract_client_id_from_script(js).as_deref(),
            Some("aBcDeFgHiJkLmNoPqRsTuVwXyZ123456")
        );
        assert_eq!(extract_client_id_from_script("var x = 42;"), None);
    }

    #[test]
    fn parses_soundcloud_search_and_flags_go_plus_preview_tracks() {
        let fixture = json!({
            "collection": [
                {
                    "id": 1001,
                    "title": "Sunset Drive",
                    "duration": 224000,
                    "policy": "ALLOW",
                    "artwork_url": "https://i1.sndcdn.com/artworks-001-large.jpg",
                    "user": { "username": "Lofi Atelier" }
                },
                {
                    "id": 1002,
                    "title": "Go+ Exclusive Hit",
                    "duration": 30000,
                    "full_duration": 210000,
                    "policy": "SNIP",
                    "monetization_model": "SUB_HIGH_TIER",
                    "user": { "username": "Major Label" }
                }
            ]
        });

        let tracks = parse_soundcloud_search_response(&fixture, 10);
        assert_eq!(tracks.len(), 2);
        assert!(!tracks[0].is_preview);
        assert_eq!(
            tracks[0].artwork_url.as_deref(),
            Some("https://i1.sndcdn.com/artworks-001-t300x300.jpg")
        );
        assert!(tracks[1].is_preview);
        assert_eq!(tracks[1].duration_ms, 210_000);
    }

    #[test]
    fn prefers_progressive_mp3_transcoding_over_hls() {
        let track_json = json!({
            "policy": "ALLOW",
            "media": {
                "transcodings": [
                    {
                        "url": "https://api-v2.soundcloud.com/media/hls/stream",
                        "format": { "protocol": "hls", "mime_type": "audio/mpeg" },
                        "snipped": false
                    },
                    {
                        "url": "https://api-v2.soundcloud.com/media/prog/stream",
                        "format": { "protocol": "progressive", "mime_type": "audio/mpeg" },
                        "snipped": false
                    }
                ]
            }
        });

        let (url, transport, hint, preview) =
            select_soundcloud_transcoding(&track_json).expect("select transcoding");
        assert_eq!(url, "https://api-v2.soundcloud.com/media/prog/stream");
        assert_eq!(transport, StreamTransport::Progressive);
        assert_eq!(hint.as_deref(), Some("mp3"));
        assert!(!preview);
    }
}
