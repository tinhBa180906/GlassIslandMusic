//! LRCLIB Synced Lyrics client, pure-Rust LRC timestamp parser, and SQLite 2,000-entry LRU cache (`FR-D04`).

use std::sync::Arc;
use std::time::Duration;

use reqwest::{Client, StatusCode};
use serde::Deserialize;
use tracing::{debug, warn};
use url::Url;

use crate::core::{CoreError, LyricsData, SyncedLyricLine};
use crate::storage::maintenance::DEFAULT_LYRICS_LRU_LIMIT;
use crate::storage::repositories::lyrics::LyricsRepository;
use crate::storage::repositories::tracks::TracksRepository;
use crate::storage::Database;

pub const DEFAULT_LRCLIB_API_BASE: &str = "https://lrclib.net";
pub const LRCLIB_USER_AGENT: &str = concat!(
    "GlassIslandMusic/",
    env!("CARGO_PKG_VERSION"),
    " (https://github.com/glassisland-music)"
);
pub const SOURCE_LRCLIB: &str = "LRCLIB";
pub const SOURCE_LRCLIB_INSTRUMENTAL: &str = "LRCLIB_INSTRUMENTAL";
pub const SOURCE_NONE: &str = "NONE";

const LRCLIB_TIMEOUT: Duration = Duration::from_secs(6);
const MAX_SEARCH_DURATION_DELTA_SECS: f64 = 25.0;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrclibRecord {
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    instrumental: bool,
    #[serde(default)]
    plain_lyrics: Option<String>,
    #[serde(default)]
    synced_lyrics: Option<String>,
}

/// Parses an LRC synced lyrics string into chronologically sorted `SyncedLyricLine`s.
///
/// Supports `[mm:ss.xx]` (centiseconds), `[mm:ss.xxx]` (milliseconds), `[mm:ss]`,
/// multi-timestamp chorus lines (`[00:12.50][01:05.20] Chorus`), and `[offset:±ms]`.
/// Ignores metadata headers (`[ti:]`, `[ar:]`, `[al:]`, `[by:]`, `[length:]`) and empty lines.
pub fn parse_lrc(lrc: &str) -> Vec<SyncedLyricLine> {
    let mut offset_ms: i64 = 0;

    // First pass: check for [offset:±ms] header tag
    for raw_line in lrc.lines() {
        let trimmed = raw_line.trim();
        if trimmed.len() > 9
            && trimmed.starts_with('[')
            && trimmed.ends_with(']')
            && trimmed[1..8].eq_ignore_ascii_case("offset:")
        {
            if let Ok(parsed) = trimmed[8..trimmed.len() - 1].trim().parse::<i64>() {
                offset_ms = parsed;
            }
        }
    }

    let mut out = Vec::new();

    for raw_line in lrc.lines() {
        let mut rest = raw_line.trim();
        if rest.is_empty() {
            continue;
        }

        let mut timestamps: Vec<u64> = Vec::new();
        while rest.starts_with('[') {
            let Some(close_idx) = rest.find(']') else {
                break;
            };
            let tag = &rest[1..close_idx];
            if let Some(ms) = parse_lrc_timestamp_ms(tag) {
                timestamps.push(ms);
                rest = &rest[close_idx + 1..];
            } else {
                // Metadata tag ([ti:...], [ar:...], [offset:...], etc.) or malformed bracket
                break;
            }
        }

        if timestamps.is_empty() {
            continue;
        }

        let text = rest.trim();
        if text.is_empty() {
            continue;
        }

        for base_ms in timestamps {
            let adjusted = (base_ms as i64).saturating_add(offset_ms).max(0) as u64;
            out.push(SyncedLyricLine {
                time_ms: adjusted,
                text: text.to_owned(),
            });
        }
    }

    out.sort_by_key(|line| line.time_ms);
    out
}

fn parse_lrc_timestamp_ms(tag: &str) -> Option<u64> {
    let (min_str, sec_part) = tag.trim().split_once(':')?;
    let mins: u64 = min_str.trim().parse().ok()?;

    let (sec_str, frac_ms) = if let Some((s, frac)) = sec_part.split_once('.') {
        let frac_trimmed = frac.trim();
        let ms = match frac_trimmed.len() {
            0 => 0,
            1 => frac_trimmed.parse::<u64>().ok()? * 100,
            2 => frac_trimmed.parse::<u64>().ok()? * 10,
            _ => frac_trimmed[..3].parse::<u64>().ok()?,
        };
        (s, ms)
    } else {
        (sec_part, 0)
    };

    let secs: u64 = sec_str.trim().parse().ok()?;
    if secs >= 60 {
        return None;
    }

    Some(mins.saturating_mul(60_000) + secs.saturating_mul(1_000) + frac_ms)
}

/// Cleans YouTube Music / SoundCloud title & artist noise for high LRCLIB match accuracy.
pub fn normalize_lyrics_query(title: &str, artist: &str) -> (String, String) {
    let clean_title = strip_video_noise(title);
    let clean_artist = artist
        .trim()
        .strip_suffix(" - Topic")
        .or_else(|| artist.trim().strip_suffix("- Topic"))
        .or_else(|| artist.trim().strip_suffix("VEVO"))
        .unwrap_or(artist.trim())
        .trim()
        .to_owned();
    (clean_title, clean_artist)
}

fn strip_video_noise(title: &str) -> String {
    let mut out = String::with_capacity(title.len());
    let mut chars = title.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '(' || ch == '[' {
            let close = if ch == '(' { ')' } else { ']' };
            let mut inner = String::new();
            for c in chars.by_ref() {
                if c == close {
                    break;
                }
                inner.push(c);
            }
            let lower = inner.trim().to_ascii_lowercase();
            let is_noise = lower.contains("official")
                || lower.contains("lyric")
                || lower.contains("audio")
                || lower.contains("music video")
                || lower.contains("visualizer")
                || lower == "hd"
                || lower == "4k"
                || lower.starts_with("feat.")
                || lower.starts_with("feat ")
                || lower.starts_with("ft.")
                || lower.starts_with("ft ");
            if !is_noise {
                out.push(ch);
                out.push_str(&inner);
                out.push(close);
            }
        } else {
            out.push(ch);
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn record_to_lyrics_data(track_id: &str, record: &LrclibRecord) -> LyricsData {
    if let Some(synced_raw) = record
        .synced_lyrics
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let parsed = parse_lrc(synced_raw);
        if !parsed.is_empty() {
            return LyricsData {
                track_id: track_id.to_owned(),
                synced: true,
                lines: parsed,
                source: SOURCE_LRCLIB.to_owned(),
            };
        }
    }

    if record.instrumental {
        return LyricsData {
            track_id: track_id.to_owned(),
            synced: false,
            lines: Vec::new(),
            source: SOURCE_LRCLIB_INSTRUMENTAL.to_owned(),
        };
    }

    if let Some(plain_raw) = record
        .plain_lyrics
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let lines: Vec<SyncedLyricLine> = plain_raw
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(|text| SyncedLyricLine {
                time_ms: 0,
                text: text.to_owned(),
            })
            .collect();
        if !lines.is_empty() {
            return LyricsData {
                track_id: track_id.to_owned(),
                synced: false,
                lines,
                source: SOURCE_LRCLIB.to_owned(),
            };
        }
    }

    LyricsData {
        track_id: track_id.to_owned(),
        synced: false,
        lines: Vec::new(),
        source: SOURCE_NONE.to_owned(),
    }
}

/// Free LRCLIB API client backed by SQLite `lyrics_cache` (2,000-entry LRU).
pub struct LrclibClient {
    db: Arc<Database>,
    http_client: Client,
    api_base: String,
}

impl LrclibClient {
    pub fn new(db: Arc<Database>, http_client: Client) -> Self {
        Self::with_base(db, http_client, DEFAULT_LRCLIB_API_BASE)
    }

    pub fn with_base(db: Arc<Database>, http_client: Client, api_base: impl Into<String>) -> Self {
        Self {
            db,
            http_client,
            api_base: api_base.into().trim_end_matches('/').to_owned(),
        }
    }

    /// Fetches synced/plain lyrics for `track_id` (SQLite LRU cache -> `/api/get` -> `/api/search`).
    pub async fn fetch_for_track(&self, track_id: &str) -> Result<LyricsData, CoreError> {
        let trimmed_id = track_id.trim();
        if trimmed_id.is_empty() {
            return Err(CoreError::Validation(
                "track_id must not be empty".to_owned(),
            ));
        }

        // Tier 1: SQLite lyrics_cache lookup (touches last_accessed_at for LRU, 0 network calls)
        let db_cache = Arc::clone(&self.db);
        let id_cache = trimmed_id.to_owned();
        let cached = tokio::task::spawn_blocking(move || {
            LyricsRepository::new(&db_cache).get_by_track_id(&id_cache)
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        if let Some(hit) = cached {
            debug!(track_id = %trimmed_id, synced = hit.synced, "Lyrics SQLite cache hit");
            return Ok(hit);
        }

        // Load track metadata from SQLite
        let db_track = Arc::clone(&self.db);
        let id_track = trimmed_id.to_owned();
        let track = tokio::task::spawn_blocking(move || {
            TracksRepository::new(&db_track).get_by_id(&id_track)
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??
        .ok_or_else(|| CoreError::NotFound(format!("Track '{trimmed_id}' not found")))?;

        let (clean_title, clean_artist) = normalize_lyrics_query(&track.title, &track.artist);
        let duration_secs = (track.duration_ms as f64) / 1000.0;

        // Tier 2: Exact /api/get lookup
        let mut matched_record = self
            .query_exact_get(
                &clean_title,
                &clean_artist,
                track.album.as_deref(),
                track.duration_ms,
            )
            .await?;

        // Tier 3: Fallback /api/search with ±5s duration matching
        if matched_record.is_none() {
            matched_record = self
                .query_search_fallback(&clean_title, &clean_artist, duration_secs)
                .await?;
        }

        let Some(record) = matched_record else {
            return Ok(LyricsData {
                track_id: trimmed_id.to_owned(),
                synced: false,
                lines: Vec::new(),
                source: SOURCE_NONE.to_owned(),
            });
        };

        let lyrics = record_to_lyrics_data(trimmed_id, &record);
        if lyrics.source != SOURCE_NONE {
            let db_save = Arc::clone(&self.db);
            let lyrics_clone = lyrics.clone();
            tokio::task::spawn_blocking(move || {
                let repo = LyricsRepository::new(&db_save);
                repo.upsert(&lyrics_clone)?;
                // Enforce 2,000-entry LRU cap proactively when cache grows beyond limit
                if repo.count()? > DEFAULT_LYRICS_LRU_LIMIT as u64 {
                    let _ = db_save.with_conn(|conn| {
                        conn.execute(
                            "DELETE FROM lyrics_cache
                             WHERE track_id IN (
                                 SELECT track_id FROM lyrics_cache
                                 ORDER BY last_accessed_at DESC, track_id DESC
                                 LIMIT -1 OFFSET ?1
                             )",
                            rusqlite::params![DEFAULT_LYRICS_LRU_LIMIT as i64],
                        )
                        .map_err(|err| {
                            CoreError::Database(format!("Failed to prune lyrics LRU: {err}"))
                        })
                    });
                }
                Ok::<_, CoreError>(())
            })
            .await
            .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;
        }

        Ok(lyrics)
    }

    /// Fetches synced/plain lyrics directly by `(title, artist, album, duration_ms)` metadata
    /// for universal Windows GSMTC tracks (no local tracks table entry required).
    pub async fn fetch_by_metadata(
        &self,
        track_key: &str,
        title: &str,
        artist: &str,
        album: Option<&str>,
        duration_ms: u64,
    ) -> Result<LyricsData, CoreError> {
        let trimmed_title = title.trim();
        if trimmed_title.is_empty() {
            return Ok(LyricsData {
                track_id: track_key.to_owned(),
                synced: false,
                lines: Vec::new(),
                source: SOURCE_NONE.to_owned(),
            });
        }

        let (clean_title, clean_artist) = normalize_lyrics_query(trimmed_title, artist.trim());
        let duration_secs = (duration_ms as f64) / 1000.0;

        let mut matched_record = self
            .query_exact_get(&clean_title, &clean_artist, album, duration_ms)
            .await?;

        if matched_record.is_none() {
            matched_record = self
                .query_search_fallback(&clean_title, &clean_artist, duration_secs)
                .await?;
        }

        let Some(record) = matched_record else {
            return Ok(LyricsData {
                track_id: track_key.to_owned(),
                synced: false,
                lines: Vec::new(),
                source: SOURCE_NONE.to_owned(),
            });
        };

        Ok(record_to_lyrics_data(track_key, &record))
    }

    async fn query_exact_get(
        &self,
        track_name: &str,
        artist_name: &str,
        album_name: Option<&str>,
        duration_ms: u64,
    ) -> Result<Option<LrclibRecord>, CoreError> {
        let endpoint = format!("{}/api/get", self.api_base);
        let mut params: Vec<(&str, String)> = vec![
            ("track_name", track_name.to_owned()),
            ("artist_name", artist_name.to_owned()),
        ];
        if let Some(album) = album_name.map(str::trim).filter(|s| !s.is_empty()) {
            params.push(("album_name", album.to_owned()));
        }
        if duration_ms > 0 {
            let secs = (duration_ms as f64 / 1000.0).round() as u64;
            params.push(("duration", secs.to_string()));
        }

        let url = Url::parse_with_params(&endpoint, &params)
            .map_err(|err| CoreError::Validation(format!("Invalid LRCLIB /api/get URL: {err}")))?;

        let resp = match self
            .http_client
            .get(url)
            .header("User-Agent", LRCLIB_USER_AGENT)
            .timeout(LRCLIB_TIMEOUT)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                warn!(error = %err, "LRCLIB /api/get network request failed");
                return Err(CoreError::Network(format!("LRCLIB request failed: {err}")));
            }
        };

        if resp.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !resp.status().is_success() {
            return Ok(None);
        }

        let record: LrclibRecord = resp.json().await.map_err(|err| {
            CoreError::Provider(format!("Invalid LRCLIB /api/get payload: {err}"))
        })?;
        Ok(Some(record))
    }

    async fn query_search_fallback(
        &self,
        track_name: &str,
        artist_name: &str,
        target_duration_secs: f64,
    ) -> Result<Option<LrclibRecord>, CoreError> {
        let endpoint = format!("{}/api/search", self.api_base);
        let url = if artist_name.trim().is_empty() {
            Url::parse_with_params(&endpoint, &[("q", track_name)])
        } else {
            Url::parse_with_params(
                &endpoint,
                &[("track_name", track_name), ("artist_name", artist_name)],
            )
        }
        .map_err(|err| CoreError::Validation(format!("Invalid LRCLIB /api/search URL: {err}")))?;

        let resp = self
            .http_client
            .get(url)
            .header("User-Agent", LRCLIB_USER_AGENT)
            .timeout(LRCLIB_TIMEOUT)
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("LRCLIB search failed: {err}")))?;

        if !resp.status().is_success() {
            return Ok(None);
        }

        let records: Vec<LrclibRecord> = resp.json().await.unwrap_or_default();
        let best = records
            .into_iter()
            .filter(|rec| {
                if target_duration_secs <= 0.0 {
                    return true;
                }
                match rec.duration {
                    Some(d) => (d - target_duration_secs).abs() <= MAX_SEARCH_DURATION_DELTA_SECS,
                    None => true,
                }
            })
            .max_by_key(|rec| {
                let has_synced = rec
                    .synced_lyrics
                    .as_deref()
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                let has_plain = rec
                    .plain_lyrics
                    .as_deref()
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                if has_synced {
                    3u8
                } else if has_plain {
                    2u8
                } else if rec.instrumental {
                    1u8
                } else {
                    0u8
                }
            });

        Ok(best)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;
    use crate::core::ProviderKind;
    use crate::storage::repositories::tracks::UpsertTrackInput;

    #[test]
    fn parse_lrc_handles_centiseconds_milliseconds_multi_timestamp_offset_and_headers() {
        let raw = "\
[ti:Test Song]
[ar:Test Artist]
[offset:500]
[00:01.25]First line
[00:10.123]Second line
[00:15.50][01:02.00]Chorus line
[00:20.00]   
[bad:tag]Ignored metadata
";
        let lines = parse_lrc(raw);
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[0].time_ms, 1_750);
        assert_eq!(lines[0].text, "First line");
        assert_eq!(lines[1].time_ms, 10_623);
        assert_eq!(lines[1].text, "Second line");
        assert_eq!(lines[2].time_ms, 16_000);
        assert_eq!(lines[2].text, "Chorus line");
        assert_eq!(lines[3].time_ms, 62_500);
        assert_eq!(lines[3].text, "Chorus line");

        // Negative offset clamps safely at 0
        let neg = parse_lrc("[offset:-5000]\n[00:02.00]Clamped");
        assert_eq!(neg.len(), 1);
        assert_eq!(neg[0].time_ms, 0);
    }

    #[test]
    fn normalize_lyrics_query_strips_ytm_and_topic_noise() {
        let (t, a) = normalize_lyrics_query(
            "Blinding Lights (Official Music Video) [4K]",
            "The Weeknd - Topic",
        );
        assert_eq!(t, "Blinding Lights");
        assert_eq!(a, "The Weeknd");
    }

    async fn spawn_mock_lrclib_server(hits: Arc<AtomicUsize>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind mock lrclib");
        let port = listener.local_addr().expect("local addr").port();

        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let hits_clone = Arc::clone(&hits);
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    let n = stream.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first_line = req.lines().next().unwrap_or_default();
                    hits_clone.fetch_add(1, Ordering::SeqCst);

                    let (status, body) = if first_line.contains("track_name=Exact") {
                        (
                            "200 OK",
                            r#"{"duration":200,"instrumental":false,"syncedLyrics":"[00:05.00]Hello world\n[00:10.50]Second line"}"#,
                        )
                    } else if first_line.starts_with("GET /api/get")
                        && first_line.contains("track_name=Fallback")
                    {
                        ("404 Not Found", r#"{"message":"not found"}"#)
                    } else if first_line.starts_with("GET /api/search")
                        && first_line.contains("track_name=Fallback")
                    {
                        (
                            "200 OK",
                            r#"[{"duration":300,"instrumental":false,"syncedLyrics":"[00:01.00]Wrong duration"},{"duration":182,"instrumental":false,"syncedLyrics":"[00:03.00]Matched search lyric"}]"#,
                        )
                    } else if first_line.contains("track_name=Instrumental") {
                        (
                            "200 OK",
                            r#"{"duration":150,"instrumental":true,"syncedLyrics":null,"plainLyrics":null}"#,
                        )
                    } else if first_line.contains("track_name=PlainOnly") {
                        (
                            "200 OK",
                            r#"{"duration":160,"instrumental":false,"syncedLyrics":null,"plainLyrics":"Line one\nLine two"}"#,
                        )
                    } else {
                        ("404 Not Found", r#"{"message":"not found"}"#)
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

    fn seed_track(db: &Database, ext_id: &str, title: &str, duration_ms: u64) -> String {
        TracksRepository::new(db)
            .upsert(&UpsertTrackInput {
                provider: ProviderKind::Ytm,
                provider_track_id: ext_id.to_owned(),
                title: title.to_owned(),
                artist: "Artist - Topic".to_owned(),
                album: Some("Album".to_owned()),
                duration_ms,
                artwork_url: None,
                isrc_code: None,
                is_preview: false,
            })
            .expect("seed track")
    }

    #[tokio::test]
    async fn lrclib_fetches_caches_falls_back_and_handles_instrumental_and_plain() {
        let hits = Arc::new(AtomicUsize::new(0));
        let base = spawn_mock_lrclib_server(Arc::clone(&hits)).await;
        let db = Arc::new(Database::open_in_memory().expect("open db"));
        let client = LrclibClient::with_base(Arc::clone(&db), Client::new(), base);

        // 1. Exact /api/get hit + 2nd call served from SQLite cache with 0 HTTP hits
        let exact_id = seed_track(&db, "t1", "Exact (Official Audio)", 200_000);
        let first = client
            .fetch_for_track(&exact_id)
            .await
            .expect("exact fetch");
        assert!(first.synced);
        assert_eq!(first.lines.len(), 2);
        assert_eq!(first.lines[0].time_ms, 5_000);
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        let second = client
            .fetch_for_track(&exact_id)
            .await
            .expect("cached fetch");
        assert_eq!(second, first);
        assert_eq!(hits.load(Ordering::SeqCst), 1); // Zero extra HTTP calls!

        // 2. /api/get 404 -> /api/search duration-matched fallback
        let fb_id = seed_track(&db, "t2", "Fallback", 180_000);
        let fb = client
            .fetch_for_track(&fb_id)
            .await
            .expect("fallback fetch");
        assert!(fb.synced);
        assert_eq!(fb.lines[0].text, "Matched search lyric");

        // 3. Instrumental track
        let inst_id = seed_track(&db, "t3", "Instrumental", 150_000);
        let inst = client.fetch_for_track(&inst_id).await.expect("inst fetch");
        assert!(!inst.synced);
        assert_eq!(inst.source, SOURCE_LRCLIB_INSTRUMENTAL);

        // 4. Plain-lyrics-only track
        let plain_id = seed_track(&db, "t4", "PlainOnly", 160_000);
        let plain = client
            .fetch_for_track(&plain_id)
            .await
            .expect("plain fetch");
        assert!(!plain.synced);
        assert_eq!(plain.lines.len(), 2);
        assert_eq!(plain.lines[0].text, "Line one");
    }
}
