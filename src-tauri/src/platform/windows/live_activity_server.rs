//! Lightweight Local Live Activities HTTP + RFC 6455 WebSocket Server (`FEAT-3.8.0`).
//! Strictly binds to loopback `127.0.0.1:17845` (NEVER `0.0.0.0`), with zero third-party
//! HTTP/WebSocket crates, strict 16 KB body cap, localhost-only CORS, and 100% pure unit-tested
//! state registry, HTTP parser, and RFC 6455 handshake/frame helpers.

use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

pub const LIVE_ACTIVITIES_PORT: u16 = 17845;
pub const LIVE_ACTIVITIES_HOST: &str = "127.0.0.1";
pub const EVENT_LIVE_ACTIVITIES_STATE: &str = "live-activities:state";
pub const MAX_LIVE_ACTIVITIES: usize = 8;
pub const MAX_HTTP_BODY_BYTES: usize = 16 * 1024;
const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiveActivityItem {
    pub id: String,
    pub source: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub status_text: Option<String>,
    pub progress: Option<f32>,
    #[serde(default)]
    pub indeterminate: bool,
    pub state: String,
    pub icon: String,
    pub accent_color: Option<String>,
    pub priority: u8,
    pub ttl_seconds: u64,
    pub updated_at_ms: u64,
    pub expires_at_ms: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveActivityUpsertInput {
    pub id: String,
    #[serde(default)]
    pub source: Option<String>,
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub status_text: Option<String>,
    #[serde(default)]
    pub progress: Option<f32>,
    #[serde(default)]
    pub indeterminate: Option<bool>,
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub accent_color: Option<String>,
    #[serde(default)]
    pub priority: Option<u8>,
    #[serde(default, alias = "ttlSecs")]
    pub ttl_seconds: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiveActivitiesStateSnapshot {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub endpoint_http: String,
    pub endpoint_ws: String,
    pub error: Option<String>,
    pub items: Vec<LiveActivityItem>,
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    input.trim().chars().take(max_chars).collect()
}

pub fn sanitize_activity_id(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'))
        .take(64)
        .collect();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

pub fn sanitize_hex_color(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit()) {
        Some(s.to_ascii_uppercase())
    } else {
        None
    }
}

pub fn normalize_activity_state(raw: Option<&str>) -> String {
    match raw.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
        Some("success") => "success".to_owned(),
        Some("warning") => "warning".to_owned(),
        Some("error") => "error".to_owned(),
        _ => "active".to_owned(),
    }
}

pub fn normalize_activity_icon(raw: Option<&str>) -> String {
    match raw.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
        Some("git") => "git".to_owned(),
        Some("upload") => "upload".to_owned(),
        Some("download") => "download".to_owned(),
        Some("calendar") => "calendar".to_owned(),
        Some("cpu") => "cpu".to_owned(),
        Some("sparkles") => "sparkles".to_owned(),
        Some("bell") => "bell".to_owned(),
        Some("activity") => "activity".to_owned(),
        _ => "terminal".to_owned(),
    }
}

/// Pure in-memory registry managing active Live Activities with TTL expiration,
/// 8-item overflow eviction, and deterministic `(priority DESC, updated_at_ms DESC)` ordering.
#[derive(Debug, Default)]
pub struct LiveActivityRegistry {
    items: HashMap<String, LiveActivityItem>,
}

impl LiveActivityRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn upsert(
        &mut self,
        input: LiveActivityUpsertInput,
        now_ms: u64,
    ) -> Result<LiveActivityItem, String> {
        let id = sanitize_activity_id(&input.id)
            .ok_or_else(|| "Activity id must contain at least one valid character".to_owned())?;
        let title = truncate_chars(&input.title, 80);
        if title.is_empty() {
            return Err("Activity title must not be empty".to_owned());
        }

        let source = input
            .source
            .as_deref()
            .map(|s| truncate_chars(s, 32))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "cli".to_owned());
        let subtitle = input
            .subtitle
            .as_deref()
            .map(|s| truncate_chars(s, 100))
            .filter(|s| !s.is_empty());
        let status_text = input
            .status_text
            .as_deref()
            .map(|s| truncate_chars(s, 28))
            .filter(|s| !s.is_empty());
        let progress = input
            .progress
            .filter(|p| p.is_finite())
            .map(|p| p.clamp(0.0, 100.0));
        let indeterminate = input.indeterminate.unwrap_or(false) && progress.is_none();
        let state = normalize_activity_state(input.state.as_deref());
        let icon = normalize_activity_icon(input.icon.as_deref());
        let accent_color = sanitize_hex_color(input.accent_color.as_deref());
        let priority = input.priority.unwrap_or(50).min(100);
        let ttl_seconds = input.ttl_seconds.unwrap_or(300).clamp(1, 86_400);
        let expires_at_ms = now_ms.saturating_add(ttl_seconds.saturating_mul(1000));

        let item = LiveActivityItem {
            id: id.clone(),
            source,
            title,
            subtitle,
            status_text,
            progress,
            indeterminate,
            state,
            icon,
            accent_color,
            priority,
            ttl_seconds,
            updated_at_ms: now_ms,
            expires_at_ms,
        };

        self.prune_expired(now_ms);
        self.items.insert(id, item.clone());

        while self.items.len() > MAX_LIVE_ACTIVITIES {
            if let Some(evict_key) = self
                .items
                .values()
                .min_by(|a, b| {
                    a.priority
                        .cmp(&b.priority)
                        .then_with(|| a.updated_at_ms.cmp(&b.updated_at_ms))
                        .then_with(|| a.id.cmp(&b.id))
                })
                .map(|it| it.id.clone())
            {
                self.items.remove(&evict_key);
            } else {
                break;
            }
        }

        Ok(item)
    }

    pub fn remove(&mut self, raw_id: &str) -> bool {
        match sanitize_activity_id(raw_id) {
            Some(id) => self.items.remove(&id).is_some(),
            None => false,
        }
    }

    pub fn clear_all(&mut self) -> bool {
        let had_items = !self.items.is_empty();
        self.items.clear();
        had_items
    }

    pub fn prune_expired(&mut self, now_ms: u64) -> bool {
        let before = self.items.len();
        self.items.retain(|_, item| item.expires_at_ms > now_ms);
        self.items.len() != before
    }

    pub fn list_sorted(&self) -> Vec<LiveActivityItem> {
        let mut out: Vec<LiveActivityItem> = self.items.values().cloned().collect();
        out.sort_by(|a, b| {
            b.priority
                .cmp(&a.priority)
                .then_with(|| b.updated_at_ms.cmp(&a.updated_at_ms))
                .then_with(|| a.id.cmp(&b.id))
        });
        out
    }
}

/// Pure compact SHA-1 digest used exclusively for RFC 6455 `Sec-WebSocket-Accept` handshake.
pub fn sha1_digest(data: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x6745_2301;
    let mut h1: u32 = 0xEFCD_AB89;
    let mut h2: u32 = 0x98BA_DCFE;
    let mut h3: u32 = 0x1032_5476;
    let mut h4: u32 = 0xC3D2_E1F0;

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0x00);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.as_chunks::<64>().0 {
        let mut w = [0u32; 80];
        for (i, word) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes(*word);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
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

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

/// Computes the RFC 6455 `Sec-WebSocket-Accept` header value from a client's `Sec-WebSocket-Key`.
pub fn compute_websocket_accept(client_key: &str) -> String {
    let mut combined = String::with_capacity(client_key.len() + WS_GUID.len());
    combined.push_str(client_key.trim());
    combined.push_str(WS_GUID);
    let hash = sha1_digest(combined.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(hash)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedHttpRequest {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HttpParseError {
    BadRequest,
    PayloadTooLarge,
}

/// Pure HTTP/1.1 request parser enforcing strict `MAX_HTTP_BODY_BYTES` (16 KB) body cap.
pub fn parse_http_request(raw: &[u8]) -> Result<ParsedHttpRequest, HttpParseError> {
    let header_end = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or(HttpParseError::BadRequest)?;
    let head_str =
        std::str::from_utf8(&raw[..header_end]).map_err(|_| HttpParseError::BadRequest)?;
    let mut lines = head_str.split("\r\n");
    let req_line = lines.next().ok_or(HttpParseError::BadRequest)?;
    let mut parts = req_line.split_whitespace();
    let method = parts
        .next()
        .ok_or(HttpParseError::BadRequest)?
        .to_ascii_uppercase();
    let raw_target = parts.next().ok_or(HttpParseError::BadRequest)?;
    let path = raw_target
        .split('?')
        .next()
        .unwrap_or(raw_target)
        .to_owned();

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_owned());
        }
    }

    let body_slice = &raw[header_end + 4..];
    let content_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(body_slice.len());
    if content_len > MAX_HTTP_BODY_BYTES || body_slice.len() > MAX_HTTP_BODY_BYTES {
        return Err(HttpParseError::PayloadTooLarge);
    }
    let body = body_slice[..body_slice.len().min(content_len)].to_vec();

    Ok(ParsedHttpRequest {
        method,
        path,
        headers,
        body,
    })
}

/// Validates whether an HTTP `Origin` header is allowed to access the local Live Activities API.
/// Permits loopback (`localhost` / `127.0.0.1` with optional port) and browser extension origins
/// (`chrome-extension://*`, `extension://*`, `moz-extension://*`), while rejecting arbitrary web
/// origins and look-alike domains (e.g. `http://localhost.evil.com`).
pub fn is_allowed_local_cors_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();

    for ext_prefix in ["chrome-extension://", "extension://", "moz-extension://"] {
        if let Some(rest) = lower.strip_prefix(ext_prefix) {
            return !rest.is_empty()
                && !rest.contains('/')
                && rest
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
        }
    }

    let rest = if let Some(r) = lower.strip_prefix("http://") {
        r
    } else if let Some(r) = lower.strip_prefix("https://") {
        r
    } else {
        return false;
    };

    for host in ["localhost", "127.0.0.1"] {
        if let Some(after_host) = rest.strip_prefix(host) {
            if after_host.is_empty() {
                return true;
            }
            if let Some(port) = after_host.strip_prefix(':') {
                return !port.is_empty() && port.chars().all(|c| c.is_ascii_digit());
            }
        }
    }

    false
}

fn encode_ws_text_frame(payload: &str) -> Vec<u8> {
    let bytes = payload.as_bytes();
    let mut frame = Vec::with_capacity(bytes.len() + 10);
    frame.push(0x81); // FIN + text opcode
    if bytes.len() <= 125 {
        frame.push(bytes.len() as u8);
    } else if bytes.len() <= 65_535 {
        frame.push(126);
        frame.extend_from_slice(&(bytes.len() as u16).to_be_bytes());
    } else {
        frame.push(127);
        frame.extend_from_slice(&(bytes.len() as u64).to_be_bytes());
    }
    frame.extend_from_slice(bytes);
    frame
}

fn read_ws_frame(stream: &mut TcpStream) -> std::io::Result<Option<(u8, Vec<u8>)>> {
    let mut header = [0u8; 2];
    if let Err(err) = stream.read_exact(&mut header) {
        if matches!(err.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) {
            return Ok(None);
        }
        return Err(err);
    }
    let opcode = header[0] & 0x0F;
    let masked = (header[1] & 0x80) != 0;
    let mut payload_len = u64::from(header[1] & 0x7F);
    if payload_len == 126 {
        let mut ext = [0u8; 2];
        stream.read_exact(&mut ext)?;
        payload_len = u64::from(u16::from_be_bytes(ext));
    } else if payload_len == 127 {
        let mut ext = [0u8; 8];
        stream.read_exact(&mut ext)?;
        payload_len = u64::from_be_bytes(ext);
    }
    if payload_len > MAX_HTTP_BODY_BYTES as u64 {
        return Err(std::io::Error::new(
            ErrorKind::InvalidData,
            "WebSocket frame exceeds 16 KB limit",
        ));
    }
    let mut mask = [0u8; 4];
    if masked {
        stream.read_exact(&mut mask)?;
    }
    let mut payload = vec![0u8; payload_len as usize];
    if !payload.is_empty() {
        stream.read_exact(&mut payload)?;
    }
    if masked {
        for (i, byte) in payload.iter_mut().enumerate() {
            *byte ^= mask[i % 4];
        }
    }
    Ok(Some((opcode, payload)))
}

struct ServiceInner {
    registry: RwLock<LiveActivityRegistry>,
    enabled: AtomicBool,
    running: AtomicBool,
    last_error: RwLock<Option<String>>,
    ws_clients: Mutex<Vec<TcpStream>>,
    server_cancel: Mutex<Option<CancellationToken>>,
}

#[derive(Clone)]
pub struct LiveActivitiesService {
    app: AppHandle,
    root_shutdown: CancellationToken,
    inner: Arc<ServiceInner>,
}

impl LiveActivitiesService {
    pub fn spawn(app: AppHandle, shutdown: CancellationToken, initially_enabled: bool) -> Self {
        let service = Self {
            app,
            root_shutdown: shutdown,
            inner: Arc::new(ServiceInner {
                registry: RwLock::new(LiveActivityRegistry::new()),
                enabled: AtomicBool::new(initially_enabled),
                running: AtomicBool::new(false),
                last_error: RwLock::new(None),
                ws_clients: Mutex::new(Vec::new()),
                server_cancel: Mutex::new(None),
            }),
        };

        // Background TTL sweeper (1s cadence)
        let sweeper = service.clone();
        let _ = std::thread::Builder::new()
            .name("live-activities-ttl".to_owned())
            .spawn(move || {
                while !sweeper.root_shutdown.is_cancelled() {
                    std::thread::sleep(Duration::from_millis(1000));
                    if sweeper.root_shutdown.is_cancelled() {
                        break;
                    }
                    let changed = sweeper
                        .inner
                        .registry
                        .write()
                        .map(|mut r| r.prune_expired(now_epoch_ms()))
                        .unwrap_or(false);
                    if changed {
                        sweeper.emit_and_broadcast();
                    }
                }
            });

        if initially_enabled {
            service.start_listener();
        }
        service
    }

    pub fn snapshot(&self) -> LiveActivitiesStateSnapshot {
        let items = self
            .inner
            .registry
            .read()
            .map(|r| r.list_sorted())
            .unwrap_or_default();
        let error = self.inner.last_error.read().ok().and_then(|g| g.clone());
        LiveActivitiesStateSnapshot {
            enabled: self.inner.enabled.load(Ordering::Acquire),
            running: self.inner.running.load(Ordering::Acquire),
            port: LIVE_ACTIVITIES_PORT,
            endpoint_http: format!("http://{LIVE_ACTIVITIES_HOST}:{LIVE_ACTIVITIES_PORT}"),
            endpoint_ws: format!("ws://{LIVE_ACTIVITIES_HOST}:{LIVE_ACTIVITIES_PORT}/v1/ws"),
            error,
            items,
        }
    }

    pub fn set_enabled(&self, enabled: bool) -> LiveActivitiesStateSnapshot {
        self.inner.enabled.store(enabled, Ordering::Release);
        if enabled {
            self.start_listener();
        } else {
            self.stop_listener();
        }
        self.emit_and_broadcast();
        self.snapshot()
    }

    pub fn upsert(&self, input: LiveActivityUpsertInput) -> Result<LiveActivityItem, String> {
        let item = self
            .inner
            .registry
            .write()
            .map_err(|_| "LiveActivities registry lock poisoned".to_owned())?
            .upsert(input, now_epoch_ms())?;
        self.emit_and_broadcast();
        Ok(item)
    }

    /// Direct in-process upsert for native Rust system probes (zero HTTP loopback overhead).
    pub fn upsert_internal(
        &self,
        input: LiveActivityUpsertInput,
    ) -> Result<LiveActivityItem, String> {
        self.upsert(input)
    }

    /// Direct in-process removal for native Rust system probes.
    pub fn remove_internal(&self, id: &str) -> bool {
        self.dismiss(id)
    }

    pub fn dismiss(&self, id: &str) -> bool {
        let removed = self
            .inner
            .registry
            .write()
            .map(|mut r| r.remove(id))
            .unwrap_or(false);
        if removed {
            self.emit_and_broadcast();
        }
        removed
    }

    pub fn clear_all(&self) -> bool {
        let cleared = self
            .inner
            .registry
            .write()
            .map(|mut r| r.clear_all())
            .unwrap_or(false);
        if cleared {
            self.emit_and_broadcast();
        }
        cleared
    }

    fn emit_and_broadcast(&self) {
        let snap = self.snapshot();
        let _ = self.app.emit(EVENT_LIVE_ACTIVITIES_STATE, &snap);

        if let Ok(json) = serde_json::to_string(&snap.items) {
            let frame = encode_ws_text_frame(&json);
            if let Ok(mut clients) = self.inner.ws_clients.lock() {
                clients.retain_mut(|stream| stream.write_all(&frame).is_ok());
            }
        }
    }

    fn stop_listener(&self) {
        if let Ok(mut slot) = self.inner.server_cancel.lock() {
            if let Some(tok) = slot.take() {
                tok.cancel();
            }
        }
        self.inner.running.store(false, Ordering::Release);
        if let Ok(mut err) = self.inner.last_error.write() {
            *err = None;
        }
        if let Ok(mut clients) = self.inner.ws_clients.lock() {
            clients.clear();
        }
    }

    fn start_listener(&self) {
        if self.inner.running.load(Ordering::Acquire) {
            return;
        }
        let bind_addr = format!("{LIVE_ACTIVITIES_HOST}:{LIVE_ACTIVITIES_PORT}");
        let listener = match TcpListener::bind(&bind_addr) {
            Ok(l) => l,
            Err(err) => {
                warn!(addr = %bind_addr, error = %err, "Live Activities local server bind failed");
                self.inner.running.store(false, Ordering::Release);
                if let Ok(mut e) = self.inner.last_error.write() {
                    *e = Some(format!("Port {LIVE_ACTIVITIES_PORT} unavailable: {err}"));
                }
                return;
            }
        };
        if let Err(err) = listener.set_nonblocking(true) {
            warn!(error = %err, "Failed to set Live Activities listener non-blocking");
        }

        let cancel = CancellationToken::new();
        if let Ok(mut slot) = self.inner.server_cancel.lock() {
            if let Some(prev) = slot.replace(cancel.clone()) {
                prev.cancel();
            }
        }
        if let Ok(mut e) = self.inner.last_error.write() {
            *e = None;
        }
        self.inner.running.store(true, Ordering::Release);
        info!(addr = %bind_addr, "Live Activities local HTTP/WS server listening");

        let svc = self.clone();
        let _ = std::thread::Builder::new()
            .name("live-activities-http".to_owned())
            .spawn(move || {
                while !svc.root_shutdown.is_cancelled() && !cancel.is_cancelled() {
                    match listener.accept() {
                        Ok((stream, _peer)) => {
                            let conn_svc = svc.clone();
                            let conn_cancel = cancel.clone();
                            let _ = std::thread::Builder::new()
                                .name("live-activities-conn".to_owned())
                                .spawn(move || {
                                    conn_svc.handle_connection(stream, conn_cancel);
                                });
                        }
                        Err(err) if err.kind() == ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(35));
                        }
                        Err(_) => {
                            std::thread::sleep(Duration::from_millis(120));
                        }
                    }
                }
                svc.inner.running.store(false, Ordering::Release);
            });
    }

    fn handle_connection(&self, mut stream: TcpStream, cancel: CancellationToken) {
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

        let mut buf = Vec::with_capacity(2048);
        let mut chunk = [0u8; 2048];
        let mut header_end: Option<usize> = None;
        let mut expected_total: Option<usize> = None;

        loop {
            match stream.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    buf.extend_from_slice(&chunk[..n]);
                    if buf.len() > MAX_HTTP_BODY_BYTES + 4096 {
                        write_http_response(
                            &mut stream,
                            413,
                            "Payload Too Large",
                            None,
                            r#"{"ok":false,"error":"Payload exceeds 16 KB limit"}"#,
                        );
                        return;
                    }
                    if header_end.is_none() {
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            header_end = Some(pos);
                            let head = std::str::from_utf8(&buf[..pos]).unwrap_or("");
                            let cl = head
                                .lines()
                                .find_map(|line| {
                                    let (k, v) = line.split_once(':')?;
                                    if k.trim().eq_ignore_ascii_case("content-length") {
                                        v.trim().parse::<usize>().ok()
                                    } else {
                                        None
                                    }
                                })
                                .unwrap_or(0);
                            if cl > MAX_HTTP_BODY_BYTES {
                                write_http_response(
                                    &mut stream,
                                    413,
                                    "Payload Too Large",
                                    None,
                                    r#"{"ok":false,"error":"Payload exceeds 16 KB limit"}"#,
                                );
                                return;
                            }
                            expected_total = Some(pos + 4 + cl);
                        }
                    }
                    if let Some(total) = expected_total {
                        if buf.len() >= total {
                            break;
                        }
                    }
                }
                Err(_) => break,
            }
        }

        let req = match parse_http_request(&buf) {
            Ok(r) => r,
            Err(HttpParseError::PayloadTooLarge) => {
                write_http_response(
                    &mut stream,
                    413,
                    "Payload Too Large",
                    None,
                    r#"{"ok":false,"error":"Payload exceeds 16 KB limit"}"#,
                );
                return;
            }
            Err(HttpParseError::BadRequest) => {
                write_http_response(
                    &mut stream,
                    400,
                    "Bad Request",
                    None,
                    r#"{"ok":false,"error":"Malformed HTTP request"}"#,
                );
                return;
            }
        };

        let cors_origin = req
            .headers
            .get("origin")
            .filter(|o| is_allowed_local_cors_origin(o))
            .map(String::as_str);

        if req.method == "OPTIONS" {
            write_http_response(&mut stream, 204, "No Content", cors_origin, "");
            return;
        }

        // RFC 6455 WebSocket upgrade on GET /v1/ws
        if req.method == "GET"
            && req.path == "/v1/ws"
            && req
                .headers
                .get("upgrade")
                .is_some_and(|u| u.eq_ignore_ascii_case("websocket"))
        {
            if let Some(key) = req.headers.get("sec-websocket-key") {
                let accept = compute_websocket_accept(key);
                let handshake = format!(
                    "HTTP/1.1 101 Switching Protocols\r\n\
                     Upgrade: websocket\r\n\
                     Connection: Upgrade\r\n\
                     Sec-WebSocket-Accept: {accept}\r\n\r\n"
                );
                if stream.write_all(handshake.as_bytes()).is_ok() {
                    self.serve_websocket(stream, cancel);
                }
                return;
            }
            write_http_response(
                &mut stream,
                400,
                "Bad Request",
                cors_origin,
                r#"{"ok":false,"error":"Missing Sec-WebSocket-Key"}"#,
            );
            return;
        }

        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/v1/health") => {
                let snap = self.snapshot();
                let body = serde_json::json!({
                    "ok": true,
                    "app": "GlassIslandMusic",
                    "port": LIVE_ACTIVITIES_PORT,
                    "activeCount": snap.items.len(),
                })
                .to_string();
                write_http_response(&mut stream, 200, "OK", cors_origin, &body);
            }
            ("GET", "/v1/activities") => {
                let snap = self.snapshot();
                let body = serde_json::to_string(&snap.items).unwrap_or_else(|_| "[]".to_owned());
                write_http_response(&mut stream, 200, "OK", cors_origin, &body);
            }
            ("POST", "/v1/activities") | ("POST", "/v1/activities/upsert") => {
                match serde_json::from_slice::<LiveActivityUpsertInput>(&req.body) {
                    Ok(payload) => match self.upsert(payload) {
                        Ok(item) => {
                            let body = serde_json::to_string(&item)
                                .unwrap_or_else(|_| r#"{"ok":true}"#.to_owned());
                            write_http_response(&mut stream, 200, "OK", cors_origin, &body);
                        }
                        Err(msg) => {
                            let body = serde_json::json!({ "ok": false, "error": msg }).to_string();
                            write_http_response(
                                &mut stream,
                                400,
                                "Bad Request",
                                cors_origin,
                                &body,
                            );
                        }
                    },
                    Err(err) => {
                        let body = serde_json::json!({
                            "ok": false,
                            "error": format!("Invalid JSON payload: {err}")
                        })
                        .to_string();
                        write_http_response(&mut stream, 400, "Bad Request", cors_origin, &body);
                    }
                }
            }
            ("POST", "/v1/activities/clear") => {
                self.clear_all();
                write_http_response(&mut stream, 200, "OK", cors_origin, r#"{"ok":true}"#);
            }
            ("DELETE", path) if path.starts_with("/v1/activities/") => {
                let id = &path["/v1/activities/".len()..];
                let removed = self.dismiss(id);
                let body = serde_json::json!({ "ok": true, "removed": removed }).to_string();
                write_http_response(&mut stream, 200, "OK", cors_origin, &body);
            }
            _ => {
                write_http_response(
                    &mut stream,
                    404,
                    "Not Found",
                    cors_origin,
                    r#"{"ok":false,"error":"Unknown endpoint"}"#,
                );
            }
        }
    }

    fn serve_websocket(&self, mut stream: TcpStream, cancel: CancellationToken) {
        let _ = stream.set_read_timeout(Some(Duration::from_millis(250)));

        // Push initial state immediately
        if let Ok(json) = serde_json::to_string(&self.snapshot().items) {
            let _ = stream.write_all(&encode_ws_text_frame(&json));
        }
        if let Ok(cloned) = stream.try_clone() {
            if let Ok(mut clients) = self.inner.ws_clients.lock() {
                if clients.len() < 16 {
                    clients.push(cloned);
                }
            }
        }

        while !self.root_shutdown.is_cancelled() && !cancel.is_cancelled() {
            match read_ws_frame(&mut stream) {
                Ok(None) => continue,
                Ok(Some((0x8, _))) => break, // Close frame
                Ok(Some((0x9, payload))) => {
                    // Ping -> Pong
                    let mut pong = Vec::with_capacity(payload.len() + 2);
                    pong.push(0x8A);
                    pong.push(payload.len().min(125) as u8);
                    pong.extend_from_slice(&payload[..payload.len().min(125)]);
                    let _ = stream.write_all(&pong);
                }
                Ok(Some((0x1, payload))) => {
                    if let Ok(text) = std::str::from_utf8(&payload) {
                        self.handle_ws_text_command(text);
                    }
                }
                Ok(Some(_)) => {}
                Err(_) => break,
            }
        }
    }

    fn handle_ws_text_command(&self, text: &str) {
        let Ok(val) = serde_json::from_str::<serde_json::Value>(text) else {
            return;
        };
        let action = val
            .get("action")
            .and_then(|v| v.as_str())
            .unwrap_or("upsert");
        match action {
            "clear" => {
                self.clear_all();
            }
            "remove" | "dismiss" => {
                if let Some(id) = val.get("id").and_then(|v| v.as_str()) {
                    self.dismiss(id);
                }
            }
            _ => {
                let target = val.get("activity").cloned().unwrap_or(val);
                if let Ok(input) = serde_json::from_value::<LiveActivityUpsertInput>(target) {
                    let _ = self.upsert(input);
                }
            }
        }
    }
}

fn write_http_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    cors_origin: Option<&str>,
    body: &str,
) {
    let cors_headers = match cors_origin {
        Some(origin) => format!(
            "Access-Control-Allow-Origin: {origin}\r\n\
             Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\n\
             Access-Control-Allow-Headers: Content-Type, Authorization, X-GlassIsland-Token\r\n\
             Access-Control-Allow-Private-Network: true\r\n"
        ),
        None => String::new(),
    };
    let resp = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\
         {cors_headers}\r\n\
         {body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_enforces_priority_sorting_eight_item_cap_and_ttl_expiry() {
        let mut reg = LiveActivityRegistry::new();
        for i in 0..10u8 {
            let input = LiveActivityUpsertInput {
                id: format!("job-{i}"),
                source: Some("ci".to_owned()),
                title: format!("Build #{i}"),
                subtitle: None,
                status_text: Some(format!("{}%", i * 10)),
                progress: Some(f32::from(i) * 10.0),
                indeterminate: None,
                state: Some("active".to_owned()),
                icon: Some("git".to_owned()),
                accent_color: Some("#38bdf8".to_owned()),
                priority: Some(i * 10),
                ttl_seconds: Some(60),
            };
            let item = reg.upsert(input, 1_000 + u64::from(i)).expect("upsert");
            assert_eq!(item.accent_color.as_deref(), Some("#38BDF8"));
        }

        let sorted = reg.list_sorted();
        assert_eq!(sorted.len(), MAX_LIVE_ACTIVITIES);
        // Highest priority item first
        assert_eq!(sorted[0].id, "job-9");
        assert_eq!(sorted[0].priority, 90);
        // Lowest priority items (job-0, job-1) were evicted
        assert!(!sorted.iter().any(|x| x.id == "job-0" || x.id == "job-1"));

        // TTL expiry removes all items once now >= expires_at_ms
        assert!(reg.prune_expired(70_000));
        assert!(reg.list_sorted().is_empty());
    }

    #[test]
    fn sanitizes_ids_hex_colors_and_parses_http_requests_with_size_cap() {
        assert_eq!(
            sanitize_activity_id("  build:vite_1.0-ok/bad! "),
            Some("build:vite_1.0-okbad".to_owned())
        );
        assert_eq!(sanitize_activity_id("!!!"), None);
        assert_eq!(
            sanitize_hex_color(Some("#30d158")),
            Some("#30D158".to_owned())
        );
        assert_eq!(sanitize_hex_color(Some("not-hex")), None);

        let raw = b"POST /v1/activities/upsert?foo=1 HTTP/1.1\r\nHost: 127.0.0.1:17845\r\nContent-Length: 27\r\n\r\n{\"id\":\"a1\",\"title\":\"Build\"}";
        let parsed = parse_http_request(raw).expect("valid HTTP");
        assert_eq!(parsed.method, "POST");
        assert_eq!(parsed.path, "/v1/activities/upsert");
        assert_eq!(parsed.body, br#"{"id":"a1","title":"Build"}"#);

        let oversized = format!(
            "POST /v1/activities HTTP/1.1\r\nContent-Length: {}\r\n\r\n",
            MAX_HTTP_BODY_BYTES + 1
        );
        assert_eq!(
            parse_http_request(oversized.as_bytes()),
            Err(HttpParseError::PayloadTooLarge)
        );
    }

    #[test]
    fn rfc6455_websocket_accept_matches_standard_test_vector() {
        assert_eq!(
            compute_websocket_accept("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
    }

    #[test]
    fn local_cors_origin_allows_loopback_and_extensions_and_blocks_external() {
        assert!(is_allowed_local_cors_origin(
            "chrome-extension://abcdefghijklmnop"
        ));
        assert!(is_allowed_local_cors_origin("extension://edge-ext-123"));
        assert!(is_allowed_local_cors_origin("moz-extension://1234-5678"));
        assert!(is_allowed_local_cors_origin("http://localhost"));
        assert!(is_allowed_local_cors_origin("http://localhost:3000"));
        assert!(is_allowed_local_cors_origin("http://127.0.0.1:17845"));
        assert!(is_allowed_local_cors_origin("https://127.0.0.1:8443"));

        assert!(!is_allowed_local_cors_origin("https://evil.com"));
        assert!(!is_allowed_local_cors_origin("http://192.168.1.10:3000"));
        assert!(!is_allowed_local_cors_origin("http://localhost.evil.com"));
        assert!(!is_allowed_local_cors_origin("http://127.0.0.1.evil.com"));
        assert!(!is_allowed_local_cors_origin("chrome-extension://"));
        assert!(!is_allowed_local_cors_origin("chrome-extension://abc/evil"));
        assert!(!is_allowed_local_cors_origin(""));
    }
}
