use std::path::PathBuf;
use std::time::Duration;

use serde_json::Value;
use tokio::process::Command;
use tracing::warn;

use crate::core::CoreError;
use crate::providers::traits::{ResolvedStream, StreamResolverKind, StreamTransport};

const YTDLP_TIMEOUT: Duration = Duration::from_secs(15);
pub const YTDLP_FORMAT_SELECTOR: &str = "bestaudio[ext=mp3][protocol^=http]/bestaudio[acodec=mp3][protocol^=http]/bestaudio[ext=mp3]/bestaudio[acodec=mp3]/bestaudio[ext=m4a][protocol^=http]/bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Safe, non-shell `yt-dlp` sidecar fallback extractor (`ASM-04`, `RSK-01`).
#[derive(Debug, Clone)]
pub struct YtDlpFallback {
    explicit_bin: Option<PathBuf>,
    timeout: Duration,
}

impl Default for YtDlpFallback {
    fn default() -> Self {
        Self {
            explicit_bin: None,
            timeout: YTDLP_TIMEOUT,
        }
    }
}

impl YtDlpFallback {
    pub fn new(explicit_bin: Option<PathBuf>) -> Self {
        Self {
            explicit_bin,
            timeout: YTDLP_TIMEOUT,
        }
    }

    pub fn locate_binary(&self) -> PathBuf {
        if let Some(path) = &self.explicit_bin {
            if path.exists() {
                return path.clone();
            }
        }

        let candidates = [
            PathBuf::from("binaries").join("yt-dlp.exe"),
            PathBuf::from("src-tauri")
                .join("binaries")
                .join("yt-dlp.exe"),
        ];
        for candidate in candidates {
            if candidate.exists() {
                return candidate;
            }
        }

        PathBuf::from("yt-dlp")
    }

    /// Resolves a direct audio stream URL via `yt-dlp` using argv-only execution (zero shell injection).
    pub async fn resolve_url(&self, target_url: &str) -> Result<ResolvedStream, CoreError> {
        let bin = self.locate_binary();
        let mut cmd = Command::new(&bin);
        cmd.args([
            "--no-playlist",
            "--no-warnings",
            "--dump-single-json",
            "-f",
            YTDLP_FORMAT_SELECTOR,
            target_url,
        ])
        .kill_on_drop(true);

        #[cfg(target_os = "windows")]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let output = tokio::time::timeout(self.timeout, cmd.output())
            .await
            .map_err(|_| {
                CoreError::Network(format!(
                    "yt-dlp fallback timed out after {}s",
                    self.timeout.as_secs()
                ))
            })?
            .map_err(|err| {
                CoreError::Provider(format!(
                    "Failed to execute yt-dlp fallback ({}): {err}",
                    bin.display()
                ))
            })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(CoreError::Provider(format!(
                "yt-dlp exited with {}: {}",
                output.status,
                stderr.trim()
            )));
        }

        let stdout = String::from_utf8(output.stdout)
            .map_err(|err| CoreError::Provider(format!("Invalid UTF-8 from yt-dlp: {err}")))?;
        parse_ytdlp_json(&stdout)
    }
}

/// Pure-Rust parser for `yt-dlp --dump-single-json` output.
pub fn parse_ytdlp_json(raw: &str) -> Result<ResolvedStream, CoreError> {
    let json: Value = serde_json::from_str(raw)
        .map_err(|err| CoreError::Provider(format!("Failed to parse yt-dlp JSON: {err}")))?;

    let url = json
        .get("url")
        .and_then(Value::as_str)
        .filter(|u| !u.trim().is_empty())
        .ok_or_else(|| CoreError::Provider("yt-dlp JSON missing direct stream url".to_owned()))?
        .to_owned();

    let ext_raw = json
        .get("ext")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);
    let acodec_raw = json
        .get("acodec")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .to_ascii_lowercase();
    let is_raw_adts_aac = matches!(ext_raw.as_deref(), Some("aac" | "adts"))
        || (ext_raw.is_none() && (acodec_raw == "aac" || acodec_raw == "adts"));

    let hint_ext = if ext_raw.as_deref() == Some("mp3") || acodec_raw.contains("mp3") {
        Some("mp3".to_owned())
    } else if is_raw_adts_aac {
        warn!(
            ext = ?ext_raw,
            acodec = %acodec_raw,
            "yt-dlp returned raw ADTS AAC stream; avoiding forced ADTS hint"
        );
        None
    } else if ext_raw.is_some() {
        ext_raw
    } else if acodec_raw.starts_with("mp4a") {
        Some("m4a".to_owned())
    } else {
        None
    };

    let duration_ms = json
        .get("duration")
        .and_then(Value::as_f64)
        .filter(|d| d.is_finite() && *d >= 0.0)
        .map(|secs| (secs * 1000.0).round() as u64);

    let mut headers = Vec::new();
    if let Some(obj) = json.get("http_headers").and_then(Value::as_object) {
        for (k, v) in obj {
            if let Some(val) = v.as_str() {
                headers.push((k.clone(), val.to_owned()));
            }
        }
    }

    let protocol = json
        .get("protocol")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let transport = if protocol.contains("m3u8") || url.contains(".m3u8") {
        StreamTransport::Hls
    } else {
        StreamTransport::Progressive
    };

    Ok(ResolvedStream {
        url,
        hint_ext,
        headers,
        duration_ms,
        is_preview_only: false,
        transport,
        resolved_via: StreamResolverKind::YtDlpFallback,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ytdlp_single_json_into_resolved_stream() {
        let sample = r#"{
            "id": "dQw4w9WgXcQ",
            "url": "https://rr1---sn-test.googlevideo.com/videoplayback?itag=140",
            "ext": "m4a",
            "duration": 212.4,
            "protocol": "https",
            "http_headers": {
                "User-Agent": "Mozilla/5.0",
                "Accept-Language": "en-US"
            }
        }"#;

        let resolved = parse_ytdlp_json(sample).expect("parse yt-dlp json");
        assert_eq!(
            resolved.url,
            "https://rr1---sn-test.googlevideo.com/videoplayback?itag=140"
        );
        assert_eq!(resolved.hint_ext.as_deref(), Some("m4a"));
        assert_eq!(resolved.duration_ms, Some(212_400));
        assert_eq!(resolved.transport, StreamTransport::Progressive);
        assert_eq!(resolved.resolved_via, StreamResolverKind::YtDlpFallback);
        assert_eq!(resolved.headers.len(), 2);
    }

    #[test]
    fn detects_m3u8_native_hls_with_mp3_hint_ext() {
        let sample = r#"{
            "id": "sc-999",
            "url": "https://cf-hls-media.sndcdn.com/playlist/track.m3u8?Policy=abc",
            "ext": "mp3",
            "acodec": "mp3",
            "duration": 185.0,
            "protocol": "m3u8_native"
        }"#;

        let resolved = parse_ytdlp_json(sample).expect("parse hls mp3 json");
        assert_eq!(resolved.transport, StreamTransport::Hls);
        assert_eq!(resolved.hint_ext.as_deref(), Some("mp3"));
        assert_eq!(resolved.duration_ms, Some(185_000));
    }

    #[test]
    fn format_selector_prioritizes_mp3_ahead_of_m4a_and_aac() {
        let mp3_idx = YTDLP_FORMAT_SELECTOR
            .find("ext=mp3")
            .expect("mp3 selector present");
        let m4a_idx = YTDLP_FORMAT_SELECTOR
            .find("ext=m4a")
            .expect("m4a selector present");
        let mp4a_idx = YTDLP_FORMAT_SELECTOR
            .find("acodec^=mp4a")
            .expect("mp4a selector present");
        assert!(mp3_idx < m4a_idx);
        assert!(m4a_idx < mp4a_idx);
    }
}
