use std::io::{self, Read, Seek, SeekFrom};

use reqwest::header::{ACCEPT_RANGES, CONTENT_LENGTH, CONTENT_RANGE, RANGE};
use reqwest::{Client, StatusCode, Url};
use symphonia::core::io::MediaSource;
use tokio::runtime::Handle;
use tracing::warn;

use crate::core::CoreError;
use crate::providers::traits::{ResolvedStream, StreamTransport};

const HTTP_CHUNK_BYTES: usize = 64 * 1024;

/// Range-capable HTTP audio source implementing `symphonia::core::io::MediaSource`.
/// Maintains a 64 KiB sliding chunk buffer so `SymphoniaDecoder` reads never hit the network per-byte.
pub struct HttpMediaSource {
    client: Client,
    handle: Handle,
    url: String,
    headers: Vec<(String, String)>,
    position: u64,
    byte_len: Option<u64>,
    accepts_ranges: bool,
    buf_start: u64,
    buffer: Vec<u8>,
}

impl HttpMediaSource {
    pub fn open(
        client: Client,
        handle: Handle,
        url: String,
        headers: Vec<(String, String)>,
    ) -> Result<Self, CoreError> {
        let (initial_chunk, byte_len, accepts_ranges) =
            fetch_range_chunk(&client, &handle, &url, &headers, 0, HTTP_CHUNK_BYTES)?;

        Ok(Self {
            client,
            handle,
            url,
            headers,
            position: 0,
            byte_len,
            accepts_ranges,
            buf_start: 0,
            buffer: initial_chunk,
        })
    }

    fn refill_buffer_at(&mut self, offset: u64) -> io::Result<()> {
        let (chunk, total_len, accepts_ranges) = fetch_range_chunk(
            &self.client,
            &self.handle,
            &self.url,
            &self.headers,
            offset,
            HTTP_CHUNK_BYTES,
        )
        .map_err(|err| io::Error::other(err.to_string()))?;

        if let Some(len) = total_len {
            self.byte_len = Some(len);
        }
        self.accepts_ranges = self.accepts_ranges || accepts_ranges;
        self.buf_start = offset;
        self.buffer = chunk;
        Ok(())
    }
}

impl Read for HttpMediaSource {
    fn read(&mut self, dst: &mut [u8]) -> io::Result<usize> {
        if dst.is_empty() {
            return Ok(0);
        }
        if let Some(total) = self.byte_len {
            if self.position >= total {
                return Ok(0);
            }
        }

        let buf_end = self.buf_start.saturating_add(self.buffer.len() as u64);
        if self.position < self.buf_start || self.position >= buf_end {
            self.refill_buffer_at(self.position)?;
            if self.buffer.is_empty() {
                return Ok(0);
            }
        }

        let local_offset = (self.position - self.buf_start) as usize;
        let available = self.buffer.len().saturating_sub(local_offset);
        if available == 0 {
            return Ok(0);
        }

        let to_copy = available.min(dst.len());
        dst[..to_copy].copy_from_slice(&self.buffer[local_offset..local_offset + to_copy]);
        self.position = self.position.saturating_add(to_copy as u64);
        Ok(to_copy)
    }
}

impl Seek for HttpMediaSource {
    fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> {
        let new_pos: i64 = match pos {
            SeekFrom::Start(offset) => offset as i64,
            SeekFrom::Current(delta) => (self.position as i64).saturating_add(delta),
            SeekFrom::End(delta) => {
                let total = self.byte_len.ok_or_else(|| {
                    io::Error::new(
                        io::ErrorKind::Unsupported,
                        "Cannot SeekFrom::End without known content length",
                    )
                })?;
                (total as i64).saturating_add(delta)
            }
        };

        if new_pos < 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Seek position cannot be negative",
            ));
        }

        self.position = new_pos as u64;
        Ok(self.position)
    }
}

impl MediaSource for HttpMediaSource {
    fn is_seekable(&self) -> bool {
        self.accepts_ranges && self.byte_len.is_some()
    }

    fn byte_len(&self) -> Option<u64> {
        self.byte_len
    }
}

fn fetch_range_chunk(
    client: &Client,
    handle: &Handle,
    url: &str,
    headers: &[(String, String)],
    start: u64,
    chunk_size: usize,
) -> Result<(Vec<u8>, Option<u64>, bool), CoreError> {
    let end = start.saturating_add(chunk_size as u64).saturating_sub(1);
    let range_header = format!("bytes={start}-{end}");

    handle.block_on(async {
        let mut req = client.get(url).header(RANGE, range_header);
        for (k, v) in headers {
            req = req.header(k.as_str(), v.as_str());
        }

        let resp = req
            .send()
            .await
            .map_err(|err| CoreError::Network(format!("HTTP audio fetch failed: {err}")))?;

        let status = resp.status();
        if status == StatusCode::RANGE_NOT_SATISFIABLE {
            return Ok((Vec::new(), None, true));
        }
        if !status.is_success() {
            return Err(CoreError::Network(format!(
                "HTTP audio server returned status {status}"
            )));
        }

        let accepts_ranges = status == StatusCode::PARTIAL_CONTENT
            || resp
                .headers()
                .get(ACCEPT_RANGES)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.eq_ignore_ascii_case("bytes"));

        let total_len = resp
            .headers()
            .get(CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .and_then(parse_content_range_total)
            .or_else(|| {
                if status == StatusCode::OK {
                    resp.headers()
                        .get(CONTENT_LENGTH)
                        .and_then(|v| v.to_str().ok())
                        .and_then(|s| s.parse::<u64>().ok())
                } else {
                    None
                }
            });

        let bytes = resp
            .bytes()
            .await
            .map_err(|err| CoreError::Network(format!("Failed reading HTTP audio chunk: {err}")))?;

        Ok((bytes.to_vec(), total_len, accepts_ranges))
    })
}

fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let (_, total_str) = header_val.split_once('/')?;
    total_str.trim().parse::<u64>().ok()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HlsVariant {
    pub bandwidth: u64,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HlsPlaylist {
    Master { variants: Vec<HlsVariant> },
    Media { segments: Vec<String> },
}

/// Pure-Rust `.m3u8` parser supporting Master playlists (`#EXT-X-STREAM-INF`) and Media segment lists.
pub fn parse_m3u8(playlist_text: &str, base_url: &str) -> HlsPlaylist {
    let mut variants = Vec::new();
    let mut segments = Vec::new();
    let mut pending_bandwidth: Option<u64> = None;

    for raw_line in playlist_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("#EXT-X-STREAM-INF:") {
            let bw = rest
                .split(',')
                .find_map(|part| part.trim().strip_prefix("BANDWIDTH="))
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);
            pending_bandwidth = Some(bw);
            continue;
        }
        if line.starts_with('#') {
            continue;
        }

        let resolved = resolve_relative_url(base_url, line);
        if let Some(bandwidth) = pending_bandwidth.take() {
            variants.push(HlsVariant {
                bandwidth,
                url: resolved,
            });
        } else {
            segments.push(resolved);
        }
    }

    if !variants.is_empty() {
        HlsPlaylist::Master { variants }
    } else {
        HlsPlaylist::Media { segments }
    }
}

pub fn resolve_relative_url(base_url: &str, reference: &str) -> String {
    if reference.starts_with("http://") || reference.starts_with("https://") {
        return reference.to_owned();
    }
    Url::parse(base_url)
        .ok()
        .and_then(|base| base.join(reference).ok())
        .map_or_else(|| reference.to_owned(), |u| u.to_string())
}

/// Sequential HLS (`.m3u8`) segment reader implementing `symphonia::core::io::MediaSource`.
pub struct HlsSegmentSource {
    client: Client,
    handle: Handle,
    headers: Vec<(String, String)>,
    segments: Vec<String>,
    next_segment_idx: usize,
    current_buf: Vec<u8>,
    current_offset: usize,
}

impl HlsSegmentSource {
    pub fn open(
        client: Client,
        handle: Handle,
        playlist_url: &str,
        headers: Vec<(String, String)>,
    ) -> Result<Self, CoreError> {
        let body = fetch_text(&client, &handle, playlist_url, &headers)?;
        let segments = match parse_m3u8(&body, playlist_url) {
            HlsPlaylist::Media { segments } => segments,
            HlsPlaylist::Master { mut variants } => {
                variants.sort_by_key(|v| v.bandwidth);
                let chosen = variants.last().ok_or_else(|| {
                    CoreError::Provider("HLS master playlist contained no variants".to_owned())
                })?;
                let media_body = fetch_text(&client, &handle, &chosen.url, &headers)?;
                match parse_m3u8(&media_body, &chosen.url) {
                    HlsPlaylist::Media { segments } => segments,
                    HlsPlaylist::Master { .. } => {
                        return Err(CoreError::Provider(
                            "Nested HLS master playlists are not supported".to_owned(),
                        ));
                    }
                }
            }
        };

        if segments.is_empty() {
            return Err(CoreError::Provider(
                "HLS media playlist contained zero segments".to_owned(),
            ));
        }

        Ok(Self {
            client,
            handle,
            headers,
            segments,
            next_segment_idx: 0,
            current_buf: Vec::new(),
            current_offset: 0,
        })
    }
}

impl Read for HlsSegmentSource {
    fn read(&mut self, dst: &mut [u8]) -> io::Result<usize> {
        if dst.is_empty() {
            return Ok(0);
        }

        while self.current_offset >= self.current_buf.len() {
            let Some(seg_url) = self.segments.get(self.next_segment_idx).cloned() else {
                return Ok(0);
            };
            self.next_segment_idx += 1;

            let bytes = self
                .handle
                .block_on(async {
                    let mut req = self.client.get(&seg_url);
                    for (k, v) in &self.headers {
                        req = req.header(k.as_str(), v.as_str());
                    }
                    let resp = req.send().await.map_err(|err| {
                        warn!(error = %err, "HLS audio segment fetch failed");
                        CoreError::Network(format!("HLS segment fetch failed: {err}"))
                    })?;
                    if !resp.status().is_success() {
                        let status = resp.status();
                        warn!(status = %status, "HLS audio segment returned non-success status");
                        return Err(CoreError::Network(format!("HLS segment HTTP {status}")));
                    }
                    resp.bytes().await.map(|b| b.to_vec()).map_err(|err| {
                        CoreError::Network(format!("HLS segment read failed: {err}"))
                    })
                })
                .map_err(|err| io::Error::other(err.to_string()))?;

            self.current_buf = bytes;
            self.current_offset = 0;
        }

        let avail = self.current_buf.len() - self.current_offset;
        let to_copy = avail.min(dst.len());
        dst[..to_copy]
            .copy_from_slice(&self.current_buf[self.current_offset..self.current_offset + to_copy]);
        self.current_offset += to_copy;
        Ok(to_copy)
    }
}

impl Seek for HlsSegmentSource {
    fn seek(&mut self, _pos: SeekFrom) -> io::Result<u64> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Seeking is not supported on sequential HLS streams",
        ))
    }
}

impl MediaSource for HlsSegmentSource {
    fn is_seekable(&self) -> bool {
        false
    }

    fn byte_len(&self) -> Option<u64> {
        None
    }
}

fn fetch_text(
    client: &Client,
    handle: &Handle,
    url: &str,
    headers: &[(String, String)],
) -> Result<String, CoreError> {
    handle.block_on(async {
        let mut req = client.get(url);
        for (k, v) in headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let resp = req.send().await.map_err(|err| {
            warn!(error = %err, "HLS playlist fetch failed");
            CoreError::Network(format!("HLS playlist fetch failed: {err}"))
        })?;
        if !resp.status().is_success() {
            let status = resp.status();
            warn!(status = %status, "HLS playlist returned non-success status");
            return Err(CoreError::Network(format!("HLS playlist HTTP {status}")));
        }
        resp.text()
            .await
            .map_err(|err| CoreError::Network(format!("HLS playlist read failed: {err}")))
    })
}

/// Bridges a `ResolvedStream` cleanly into a `symphonia::core::io::MediaSource`.
pub fn open_resolved_stream_source(
    client: Client,
    handle: Handle,
    resolved: &ResolvedStream,
) -> Result<Box<dyn MediaSource>, CoreError> {
    match resolved.transport {
        StreamTransport::Progressive => {
            let src = HttpMediaSource::open(
                client,
                handle,
                resolved.url.clone(),
                resolved.headers.clone(),
            )?;
            Ok(Box::new(src))
        }
        StreamTransport::Hls => {
            let src =
                HlsSegmentSource::open(client, handle, &resolved.url, resolved.headers.clone())?;
            Ok(Box::new(src))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::decoder::test_helpers::generate_wav_bytes;
    use crate::audio::decoder::{DecodeStep, SymphoniaDecoder};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn parses_m3u8_master_and_media_playlists_with_relative_urls() {
        let master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=64000\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=128000\nhigh/index.m3u8\n";
        let parsed_master = parse_m3u8(master, "https://cdn.example.com/audio/master.m3u8");
        assert_eq!(
            parsed_master,
            HlsPlaylist::Master {
                variants: vec![
                    HlsVariant {
                        bandwidth: 64_000,
                        url: "https://cdn.example.com/audio/low/index.m3u8".into(),
                    },
                    HlsVariant {
                        bandwidth: 128_000,
                        url: "https://cdn.example.com/audio/high/index.m3u8".into(),
                    },
                ],
            }
        );

        let media = "#EXTM3U\n#EXTINF:5.0,\nseg0.mp3\n#EXTINF:5.0,\nhttps://other.cdn/seg1.mp3\n";
        let parsed_media = parse_m3u8(media, "https://cdn.example.com/audio/high/index.m3u8");
        assert_eq!(
            parsed_media,
            HlsPlaylist::Media {
                segments: vec![
                    "https://cdn.example.com/audio/high/seg0.mp3".into(),
                    "https://other.cdn/seg1.mp3".into(),
                ],
            }
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn streams_and_seeks_wav_over_local_http_range_server() {
        let wav_data = Arc::new(generate_wav_bytes(44_100, 1.0, 440.0));
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");

        let server_data = Arc::clone(&wav_data);
        let server_task = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let data = Arc::clone(&server_data);
                tokio::spawn(async move {
                    let mut req_buf = [0u8; 2048];
                    let Ok(n) = socket.read(&mut req_buf).await else {
                        return;
                    };
                    let req_str = String::from_utf8_lossy(&req_buf[..n]);
                    let range_line = req_str
                        .lines()
                        .find(|l| l.to_ascii_lowercase().starts_with("range: bytes="));

                    let total = data.len();
                    let (start, end) = if let Some(line) = range_line {
                        let spec = line.split('=').nth(1).unwrap_or("0-");
                        let mut parts = spec.split('-');
                        let s = parts
                            .next()
                            .and_then(|v| v.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        let e = parts
                            .next()
                            .and_then(|v| v.trim().parse::<usize>().ok())
                            .unwrap_or(total - 1)
                            .min(total - 1);
                        (s, e)
                    } else {
                        (0, total - 1)
                    };

                    if start >= total {
                        let _ = socket
                            .write_all(b"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                            .await;
                        return;
                    }

                    let slice = &data[start..=end];
                    let header = format!(
                        "HTTP/1.1 206 Partial Content\r\nAccept-Ranges: bytes\r\nContent-Range: bytes {start}-{end}/{total}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        slice.len()
                    );
                    let _ = socket.write_all(header.as_bytes()).await;
                    let _ = socket.write_all(slice).await;
                });
            }
        });

        let handle = Handle::current();
        let url = format!("http://{addr}/track.wav");
        let client = Client::new();

        // Execute blocking Symphonia decode + seek on a dedicated blocking thread (matching audio-decoder thread)
        let decode_result = tokio::task::spawn_blocking(move || {
            let src = HttpMediaSource::open(client, handle, url, Vec::new())
                .expect("open HttpMediaSource");
            assert!(src.is_seekable());
            assert_eq!(src.byte_len(), Some(wav_data.len() as u64));

            let mut decoder =
                SymphoniaDecoder::open(Box::new(src), Some("wav"), None).expect("open decoder");
            assert_eq!(decoder.sample_rate(), 44_100);

            let mut buf = Vec::new();
            let first = decoder
                .next_packet_interleaved(&mut buf)
                .expect("decode 1st");
            assert!(matches!(first, DecodeStep::Decoded { frames, .. } if frames > 0));

            let seeked_ms = decoder.seek_ms(500).expect("seek 500ms over HTTP Range");
            assert!((seeked_ms as i64 - 500).abs() <= 50);

            let after_seek = decoder
                .next_packet_interleaved(&mut buf)
                .expect("decode after seek");
            assert!(matches!(after_seek, DecodeStep::Decoded { frames, .. } if frames > 0));
        })
        .await;

        server_task.abort();
        decode_result.expect("blocking decode task succeeded");
    }
}
