//! Universal Windows System Media Transport Controls (GSMTC) session monitor & controller.
//! Tracks any active OS media player (Spotify, YouTube Music, Chrome, Edge, SoundCloud,
//! Apple Music, VLC, etc.) on a dedicated WinRT MTA worker thread with zero UI blocking.

use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;
use tracing::{debug, warn};

pub const EVENT_MEDIA_STATE: &str = "media:state";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SystemMediaState {
    pub has_session: bool,
    pub has_active_session: bool,
    pub playback_status: String,
    pub track_key: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub is_playing: bool,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub min_seek_ms: u64,
    pub max_seek_ms: u64,
    pub last_updated_ms: u64,
    pub source_app_id: String,
    pub source_name: String,
    pub artwork_data_url: Option<String>,
    pub shuffle_active: bool,
    pub is_shuffle_active: bool,
    pub repeat_mode: String,
    pub can_seek: bool,
    pub can_next: bool,
    pub can_prev: bool,
    pub can_repeat: bool,
    pub can_shuffle: bool,
}

impl Default for SystemMediaState {
    fn default() -> Self {
        cleared_media_state()
    }
}

/// Returns a clean idle GSMTC snapshot used whenever no valid session exists or a source closes.
pub fn cleared_media_state() -> SystemMediaState {
    SystemMediaState {
        has_session: false,
        has_active_session: false,
        playback_status: "STOPPED".to_owned(),
        track_key: String::new(),
        title: String::new(),
        artist: String::new(),
        album: String::new(),
        is_playing: false,
        position_ms: 0,
        duration_ms: 0,
        min_seek_ms: 0,
        max_seek_ms: 0,
        last_updated_ms: 0,
        source_app_id: String::new(),
        source_name: String::new(),
        artwork_data_url: None,
        shuffle_active: false,
        is_shuffle_active: false,
        repeat_mode: "off".to_owned(),
        can_seek: false,
        can_next: false,
        can_prev: false,
        can_repeat: false,
        can_shuffle: false,
    }
}

#[derive(Debug, Clone, Copy)]
pub enum MediaCommand {
    TogglePlayPause,
    Next,
    Prev,
    Seek(u64),
    SeekRelative(i64),
    ToggleShuffle,
    CycleRepeat,
}

pub struct SystemMediaService {
    latest: Arc<RwLock<SystemMediaState>>,
    cmd_tx: Option<Sender<MediaCommand>>,
}

impl SystemMediaService {
    pub fn spawn(app: AppHandle, cancel: CancellationToken) -> Self {
        let latest = Arc::new(RwLock::new(SystemMediaState::default()));

        #[cfg(target_os = "windows")]
        {
            let (tx, rx) = mpsc::channel::<MediaCommand>();
            let latest_clone = Arc::clone(&latest);
            let spawn_res = std::thread::Builder::new()
                .name("winrt-gsmtc-monitor".to_owned())
                .spawn(move || {
                    run_gsmtc_worker(app, latest_clone, rx, cancel);
                });
            if let Err(err) = spawn_res {
                warn!(error = %err, "Failed to spawn Windows GSMTC monitor thread");
                return Self {
                    latest,
                    cmd_tx: None,
                };
            }
            Self {
                latest,
                cmd_tx: Some(tx),
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            let _ = (app, cancel);
            Self {
                latest,
                cmd_tx: None,
            }
        }
    }

    pub fn snapshot(&self) -> SystemMediaState {
        self.latest
            .read()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    pub fn send_command(&self, cmd: MediaCommand) {
        if let Some(tx) = &self.cmd_tx {
            let _ = tx.send(cmd);
        }
    }
}

/// Normalizes a Windows GSMTC `SourceAppUserModelId` into a clean, user-friendly app label.
pub fn normalize_media_source_name(aumid: &str) -> String {
    let trimmed = aumid.trim();
    if trimmed.is_empty() {
        return "Media".to_owned();
    }
    let lower = trimmed.to_ascii_lowercase();

    if lower.contains("spotify") {
        return "Spotify".to_owned();
    }
    if lower.contains("youtube music")
        || lower.contains("youtube-music")
        || lower.contains("youtubemusic")
        || lower.contains("ytmusic")
        || lower.contains("music.youtube")
    {
        return "YouTube Music".to_owned();
    }
    if lower.contains("soundcloud") {
        return "SoundCloud".to_owned();
    }
    if lower.contains("applemusic") || lower.contains("apple music") || lower.contains("itunes") {
        return "Apple Music".to_owned();
    }
    if lower.contains("vlc") {
        return "VLC".to_owned();
    }
    if lower.contains("tidal") {
        return "TIDAL".to_owned();
    }
    if lower.contains("deezer") {
        return "Deezer".to_owned();
    }
    if lower.contains("foobar") {
        return "foobar2000".to_owned();
    }
    if lower.contains("chrome")
        || lower.contains("msedge")
        || lower.contains("edge")
        || lower.contains("firefox")
        || lower.contains("brave")
        || lower.contains("opera")
        || lower.contains("vivaldi")
        || lower.contains("zen")
        || lower.contains("arc")
    {
        return "Browser".to_owned();
    }

    // Strip path/package suffix and `.exe`
    let base = trimmed
        .rsplit(['\\', '/', '!'])
        .next()
        .unwrap_or(trimmed)
        .trim();
    let without_exe = base
        .strip_suffix(".exe")
        .or_else(|| base.strip_suffix(".EXE"))
        .unwrap_or(base)
        .trim();
    if without_exe.is_empty() {
        "Media".to_owned()
    } else {
        without_exe.to_owned()
    }
}

/// Projects live playback position in milliseconds from a GSMTC timeline snapshot,
/// advancing smoothly by `elapsed_since_update_ms` when playing and clamping to `duration_ms`.
pub fn project_timeline_position_ms(
    raw_position_ms: u64,
    duration_ms: u64,
    is_playing: bool,
    elapsed_since_update_ms: u64,
) -> u64 {
    let projected = if is_playing {
        raw_position_ms.saturating_add(elapsed_since_update_ms)
    } else {
        raw_position_ms
    };
    if duration_ms > 0 {
        projected.min(duration_ms)
    } else {
        projected
    }
}

/// Clamps a relative seek (`current_ms + delta_ms`) cleanly into `[min_ms, max_ms]`
/// with zero underflow or overflow.
pub fn compute_relative_seek_target_ms(
    current_ms: u64,
    delta_ms: i64,
    min_ms: u64,
    max_ms: u64,
) -> u64 {
    let upper = max_ms.max(min_ms);
    if delta_ms >= 0 {
        current_ms
            .saturating_add(delta_ms as u64)
            .clamp(min_ms, upper)
    } else {
        current_ms
            .saturating_sub(delta_ms.unsigned_abs())
            .clamp(min_ms, upper)
    }
}

/// Returns `true` when Browser Repeat-One Assist should jump back to `0ms` near track end.
/// Requires assist ON, active playback, track duration >= 5s, within 1.1s of end, and >= 2.5s cooldown.
pub fn should_trigger_browser_repeat_loop(
    assist_repeat_one: bool,
    is_playing: bool,
    position_ms: u64,
    duration_ms: u64,
    ms_since_last_loop: u64,
) -> bool {
    assist_repeat_one
        && is_playing
        && duration_ms >= 5_000
        && ms_since_last_loop >= 2_500
        && position_ms >= duration_ms.saturating_sub(1_100)
}

/// Returns `true` when a GSMTC session is closed or stopped with no track metadata
/// and should immediately clear the notch to its idle state.
pub fn is_session_cleared_state(playback_status: &str, title: &str) -> bool {
    playback_status.eq_ignore_ascii_case("CLOSED")
        || (playback_status.eq_ignore_ascii_case("STOPPED") && title.trim().is_empty())
}

fn build_track_key(title: &str, artist: &str, album: &str) -> String {
    let t = title.trim().to_ascii_lowercase();
    let a = artist.trim().to_ascii_lowercase();
    let al = album.trim().to_ascii_lowercase();
    if t.is_empty() && a.is_empty() {
        String::new()
    } else {
        format!("{t}|{a}|{al}")
    }
}

pub const ARTWORK_MAX_MISSING_RETRIES: u32 = 12;
pub const ARTWORK_MISSING_RETRY_INTERVAL_MS: u64 = 400;
pub const ARTWORK_STALE_RECHECK_DELAYS_MS: [u64; 3] = [600, 1400, 2600];

/// Validates image magic bytes and returns the matching MIME type.
/// Rejects empty, truncated (< 12 bytes), or unrecognized payloads as `None`.
pub fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < 12 {
        return None;
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.starts_with(b"BM") {
        return Some("image/bmp");
    }
    None
}

/// Computes a fast, deterministic 64-bit FNV-1a hash of artwork bytes for
/// detecting transient stale previous-track thumbnails on track transitions.
pub fn hash_artwork_bytes(bytes: &[u8]) -> u64 {
    const FNV_OFFSET_BASIS: u64 = 0xcbf29ce484222325;
    const FNV_PRIME: u64 = 0x100000001b3;
    let mut hash = FNV_OFFSET_BASIS;
    for &byte in bytes {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(FNV_PRIME);
    }
    hash
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ArtworkFetchState {
    pub has_artwork: bool,
    pub missing_retry_count: u32,
    pub last_attempt_ms: u64,
    pub track_changed_at_ms: u64,
    pub stale_matches_previous: bool,
    pub stale_recheck_count: u32,
}

/// Decides whether the GSMTC worker should retry reading `Thumbnail()` for the current track:
/// - When `has_artwork == false`: retries every `400ms` (up to `12` attempts) or immediately on
///   `paused -> playing` transition while under the cap.
/// - When `stale_matches_previous == true`: performs up to 3 verification re-checks at
///   `+600ms`, `+1400ms`, and `+2600ms` after the track change.
/// - Stops immediately once fresh artwork is cached.
pub fn should_retry_artwork_fetch(
    state: &ArtworkFetchState,
    now_ms: u64,
    resumed_playback: bool,
) -> bool {
    if !state.has_artwork {
        if state.missing_retry_count >= ARTWORK_MAX_MISSING_RETRIES {
            return false;
        }
        if resumed_playback {
            return true;
        }
        return now_ms.saturating_sub(state.last_attempt_ms) >= ARTWORK_MISSING_RETRY_INTERVAL_MS;
    }

    if state.stale_matches_previous {
        let idx = state.stale_recheck_count as usize;
        if let Some(&target_delay) = ARTWORK_STALE_RECHECK_DELAYS_MS.get(idx) {
            return now_ms.saturating_sub(state.track_changed_at_ms) >= target_delay;
        }
    }

    false
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(target_os = "windows")]
fn run_gsmtc_worker(
    app: AppHandle,
    latest: Arc<RwLock<SystemMediaState>>,
    cmd_rx: mpsc::Receiver<MediaCommand>,
    cancel: CancellationToken,
) {
    use base64::Engine as _;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Media::MediaPlaybackAutoRepeatMode;
    use windows::Storage::Streams::DataReader;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

    // SAFETY: Initializing a multi-threaded COM/WinRT apartment once at the start of this
    // dedicated worker thread and pairing with `CoUninitialize` before exit is the documented
    // WinRT threading contract.
    let com_initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };

    let mut manager: Option<GlobalSystemMediaTransportControlsSessionManager> = None;
    let mut cached_art_key = String::new();
    let mut cached_art_url: Option<String> = None;
    let mut cached_art_hash: Option<u64> = None;
    let mut previous_track_art_hash: Option<u64> = None;
    let mut art_fetch_state = ArtworkFetchState::default();
    let mut prev_is_playing = false;
    let mut browser_repeat_one_assist = false;
    let mut last_browser_loop_at_ms: u64 = 0;
    let mut last_emitted = cleared_media_state();
    let mut last_emit_at_ms: u64 = 0;

    let read_projected_timeline = |session: &GlobalSystemMediaTransportControlsSession,
                                   is_playing: bool,
                                   now_ms: u64|
     -> (u64, u64, u64, u64) {
        match session.GetTimelineProperties() {
            Ok(tl) => {
                let raw_pos_ticks = tl.Position().map(|t| t.Duration).unwrap_or(0);
                let end_ticks = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
                let min_seek_ticks = tl.MinSeekTime().map(|t| t.Duration).unwrap_or(0);
                let max_seek_ticks = tl.MaxSeekTime().map(|t| t.Duration).unwrap_or(0);
                let last_updated_ft = tl.LastUpdatedTime().map(|dt| dt.UniversalTime).unwrap_or(0);

                let raw_pos_ms = (raw_pos_ticks / 10_000).max(0) as u64;
                let dur_ms = (end_ticks / 10_000).max(0) as u64;
                let min_seek_ms = (min_seek_ticks / 10_000).max(0) as u64;
                let max_seek_raw = (max_seek_ticks / 10_000).max(0) as u64;
                let max_seek_ms = if max_seek_raw > 0 {
                    max_seek_raw
                } else {
                    dur_ms
                };

                // Windows FILETIME epoch offset (1601-01-01 to 1970-01-01 = 11_644_473_600s)
                let elapsed_ms = if last_updated_ft > 0 {
                    let now_ft = (now_ms as i64 + 11_644_473_600_000) * 10_000;
                    ((now_ft - last_updated_ft) / 10_000).clamp(0, 600_000) as u64
                } else {
                    0
                };

                let proj = project_timeline_position_ms(raw_pos_ms, dur_ms, is_playing, elapsed_ms);
                (proj, dur_ms, min_seek_ms, max_seek_ms)
            }
            Err(_) => (0, 0, 0, 0),
        }
    };

    let score_session = |sess: &GlobalSystemMediaTransportControlsSession| -> u8 {
        let is_playing = sess
            .GetPlaybackInfo()
            .and_then(|info| info.PlaybackStatus())
            .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);
        let has_title = sess
            .TryGetMediaPropertiesAsync()
            .ok()
            .and_then(|op| op.join().ok())
            .and_then(|p| p.Title().ok())
            .map(|s| !s.to_string_lossy().trim().is_empty())
            .unwrap_or(false);
        match (is_playing, has_title) {
            (true, true) => 3,
            (true, false) => 2,
            (false, true) => 1,
            (false, false) => 0,
        }
    };

    let pick_active_session = |mgr: &GlobalSystemMediaTransportControlsSessionManager| -> Option<GlobalSystemMediaTransportControlsSession> {
        let current = mgr.GetCurrentSession().ok();
        let mut best_score = current.as_ref().map(score_session).unwrap_or(0);
        if best_score == 3 {
            return current;
        }
        let mut best_session = current;

        if let Ok(sessions) = mgr.GetSessions() {
            let count = sessions.Size().unwrap_or(0);
            for idx in 0..count {
                if let Ok(sess) = sessions.GetAt(idx) {
                    let score = score_session(&sess);
                    if score > best_score || best_session.is_none() {
                        best_score = score;
                        best_session = Some(sess);
                        if best_score == 3 {
                            break;
                        }
                    }
                }
            }
        }
        best_session
    };

    const MAX_ARTWORK_BYTES: usize = 4 * 1024 * 1024;

    let read_thumbnail_from_props =
        |props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties| -> Option<(String, u64)> {
            let thumb_ref = props.Thumbnail().ok()?;
            let stream = thumb_ref.OpenReadAsync().ok()?.join().ok()?;
            let target_size = stream.Size().ok()? as usize;
            if !(12..=MAX_ARTWORK_BYTES).contains(&target_size) {
                return None;
            }
            let reader = DataReader::CreateDataReader(&stream).ok()?;
            let mut bytes = Vec::with_capacity(target_size);
            while bytes.len() < target_size {
                let remaining = (target_size - bytes.len()).min(64 * 1024) as u32;
                let loaded = reader.LoadAsync(remaining).ok()?.join().ok()? as usize;
                if loaded == 0 {
                    break;
                }
                let mut chunk = vec![0u8; loaded];
                reader.ReadBytes(&mut chunk).ok()?;
                bytes.extend_from_slice(&chunk);
            }
            let mime = detect_image_mime(&bytes)?;
            let hash = hash_artwork_bytes(&bytes);
            let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
            Some((format!("data:{mime};base64,{encoded}"), hash))
        };

    debug!("Windows GSMTC monitor worker started");

    while !cancel.is_cancelled() {
        if manager.is_none() {
            manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
                .ok()
                .and_then(|op| op.join().ok());
        }

        // Wait up to 250ms for a control command, then poll GSMTC state
        let mut command_executed = false;
        match cmd_rx.recv_timeout(Duration::from_millis(250)) {
            Ok(cmd) => {
                command_executed = true;
                if let Some(mgr) = &manager {
                    if let Some(session) = pick_active_session(mgr) {
                        match cmd {
                            MediaCommand::TogglePlayPause => {
                                let _ = session.TryTogglePlayPauseAsync().and_then(|op| op.join());
                            }
                            MediaCommand::Next => {
                                let _ = session.TrySkipNextAsync().and_then(|op| op.join());
                            }
                            MediaCommand::Prev => {
                                let _ = session.TrySkipPreviousAsync().and_then(|op| op.join());
                            }
                            MediaCommand::Seek(pos_ms) => {
                                let ticks = (pos_ms as i64).saturating_mul(10_000);
                                let _ = session
                                    .TryChangePlaybackPositionAsync(ticks)
                                    .and_then(|op| op.join());
                            }
                            MediaCommand::SeekRelative(delta_ms) => {
                                let is_playing_now = session
                                    .GetPlaybackInfo()
                                    .and_then(|i| i.PlaybackStatus())
                                    .map(|st| {
                                        st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
                                    })
                                    .unwrap_or(false);
                                let (cur_ms, dur_ms, min_ms, max_ms) = read_projected_timeline(
                                    &session,
                                    is_playing_now,
                                    now_unix_ms(),
                                );
                                let upper_ms = if max_ms > 0 { max_ms } else { dur_ms };
                                let target_ms = compute_relative_seek_target_ms(
                                    cur_ms, delta_ms, min_ms, upper_ms,
                                );
                                let ticks = (target_ms as i64).saturating_mul(10_000);
                                let seek_ok = session
                                    .TryChangePlaybackPositionAsync(ticks)
                                    .and_then(|op| op.join())
                                    .unwrap_or(false);
                                if !seek_ok {
                                    if delta_ms < 0 {
                                        let _ = session.TryRewindAsync().and_then(|op| op.join());
                                    } else {
                                        let _ =
                                            session.TryFastForwardAsync().and_then(|op| op.join());
                                    }
                                }
                            }
                            MediaCommand::ToggleShuffle => {
                                if let Ok(info) = session.GetPlaybackInfo() {
                                    let can_shuffle = info
                                        .Controls()
                                        .and_then(|c| c.IsShuffleEnabled())
                                        .unwrap_or(false);
                                    if can_shuffle {
                                        let current = info
                                            .IsShuffleActive()
                                            .and_then(|r| r.GetBoolean())
                                            .unwrap_or(false);
                                        let _ = session
                                            .TryChangeShuffleActiveAsync(!current)
                                            .and_then(|op| op.join());
                                    }
                                }
                            }
                            MediaCommand::CycleRepeat => {
                                if let Ok(info) = session.GetPlaybackInfo() {
                                    let can_repeat = info
                                        .Controls()
                                        .and_then(|c| c.IsRepeatEnabled())
                                        .unwrap_or(false);
                                    if can_repeat {
                                        browser_repeat_one_assist = false;
                                        let current = info
                                            .AutoRepeatMode()
                                            .and_then(|r| r.GetInt32())
                                            .unwrap_or(0);
                                        // Cycle None (0) -> List (2) -> Track (1) -> None (0)
                                        let next = match current {
                                            0 => MediaPlaybackAutoRepeatMode::List,
                                            2 => MediaPlaybackAutoRepeatMode::Track,
                                            _ => MediaPlaybackAutoRepeatMode::None,
                                        };
                                        let _ = session
                                            .TryChangeAutoRepeatModeAsync(next)
                                            .and_then(|op| op.join());
                                    } else {
                                        // Browser / web source without native GSMTC repeat: toggle Repeat-One Assist
                                        browser_repeat_one_assist = !browser_repeat_one_assist;
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }

        if command_executed {
            std::thread::sleep(Duration::from_millis(60));
        }

        if cancel.is_cancelled() {
            break;
        }

        let now_ms = now_unix_ms();
        let next_state = if let Some(mgr) = &manager {
            if let Some(session) = pick_active_session(mgr) {
                let source_app_id = session
                    .SourceAppUserModelId()
                    .map(|s| s.to_string_lossy())
                    .unwrap_or_default();
                let source_name = normalize_media_source_name(&source_app_id);

                let (
                    is_playing,
                    playback_status,
                    shuffle_active,
                    native_repeat_mode,
                    can_seek,
                    can_next,
                    can_prev,
                    can_repeat,
                    can_shuffle,
                ) = match session.GetPlaybackInfo() {
                    Ok(info) => {
                        let status_enum = info.PlaybackStatus().ok();
                        let playing = status_enum
                            == Some(
                                GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing,
                            );
                        let status_str = match status_enum {
                            Some(
                                GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing,
                            ) => "PLAYING",
                            Some(
                                GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused,
                            ) => "PAUSED",
                            Some(
                                GlobalSystemMediaTransportControlsSessionPlaybackStatus::Closed,
                            ) => "CLOSED",
                            _ => "STOPPED",
                        }
                        .to_owned();
                        let shuffle = info
                            .IsShuffleActive()
                            .and_then(|r| r.GetBoolean())
                            .unwrap_or(false);
                        let repeat = match info
                            .AutoRepeatMode()
                            .and_then(|r| r.GetInt32())
                            .unwrap_or(0)
                        {
                            1 => "one".to_owned(),
                            2 => "all".to_owned(),
                            _ => "off".to_owned(),
                        };
                        let (c_seek, c_next, c_prev, c_repeat, c_shuffle) = match info.Controls() {
                            Ok(ctrl) => (
                                ctrl.IsPlaybackPositionEnabled().unwrap_or(false),
                                ctrl.IsNextEnabled().unwrap_or(false),
                                ctrl.IsPreviousEnabled().unwrap_or(false),
                                ctrl.IsRepeatEnabled().unwrap_or(false),
                                ctrl.IsShuffleEnabled().unwrap_or(false),
                            ),
                            Err(_) => (false, false, false, false, false),
                        };
                        (
                            playing, status_str, shuffle, repeat, c_seek, c_next, c_prev, c_repeat,
                            c_shuffle,
                        )
                    }
                    Err(_) => (
                        false,
                        "STOPPED".to_owned(),
                        false,
                        "off".to_owned(),
                        false,
                        false,
                        false,
                        false,
                        false,
                    ),
                };

                let media_props = session
                    .TryGetMediaPropertiesAsync()
                    .ok()
                    .and_then(|op| op.join().ok());

                let (title, artist, album) = media_props
                    .as_ref()
                    .map(|props| {
                        let t = props
                            .Title()
                            .map(|s| s.to_string_lossy())
                            .unwrap_or_default();
                        let a = props
                            .Artist()
                            .map(|s| s.to_string_lossy())
                            .unwrap_or_default();
                        let al = props
                            .AlbumTitle()
                            .map(|s| s.to_string_lossy())
                            .unwrap_or_default();
                        (t, a, al)
                    })
                    .unwrap_or_default();

                // Strictly clear state & caches when session is closed or stopped with empty metadata
                if is_session_cleared_state(&playback_status, &title) {
                    cached_art_key.clear();
                    cached_art_url = None;
                    cached_art_hash = None;
                    art_fetch_state = ArtworkFetchState::default();
                    browser_repeat_one_assist = false;
                    prev_is_playing = false;
                    cleared_media_state()
                } else {
                    let track_key = build_track_key(&title, &artist, &album);
                    let resumed_playback = !prev_is_playing && is_playing;
                    prev_is_playing = is_playing;

                    // Artwork cache with bounded async retries (never permanently caching `None`)
                    // and stale previous-track thumbnail verification.
                    if track_key.is_empty() {
                        cached_art_key.clear();
                        cached_art_url = None;
                        cached_art_hash = None;
                        art_fetch_state = ArtworkFetchState::default();
                    } else if track_key != cached_art_key {
                        previous_track_art_hash = cached_art_hash;
                        cached_art_key = track_key.clone();
                        cached_art_url = None;
                        cached_art_hash = None;
                        art_fetch_state = ArtworkFetchState {
                            has_artwork: false,
                            missing_retry_count: 0,
                            last_attempt_ms: now_ms,
                            track_changed_at_ms: now_ms,
                            stale_matches_previous: false,
                            stale_recheck_count: 0,
                        };

                        if let Some((url, hash)) =
                            media_props.as_ref().and_then(read_thumbnail_from_props)
                        {
                            let matches_prev = previous_track_art_hash == Some(hash);
                            cached_art_url = Some(url);
                            cached_art_hash = Some(hash);
                            art_fetch_state.has_artwork = true;
                            art_fetch_state.stale_matches_previous = matches_prev;
                        } else {
                            art_fetch_state.missing_retry_count = 1;
                        }
                    } else if should_retry_artwork_fetch(&art_fetch_state, now_ms, resumed_playback)
                    {
                        let was_stale_recheck = art_fetch_state.has_artwork;
                        art_fetch_state.last_attempt_ms = now_ms;
                        if was_stale_recheck {
                            art_fetch_state.stale_recheck_count =
                                art_fetch_state.stale_recheck_count.saturating_add(1);
                        } else {
                            art_fetch_state.missing_retry_count =
                                art_fetch_state.missing_retry_count.saturating_add(1);
                        }

                        if let Some((url, hash)) =
                            media_props.as_ref().and_then(read_thumbnail_from_props)
                        {
                            let matches_prev = previous_track_art_hash == Some(hash);
                            if !was_stale_recheck || cached_art_hash != Some(hash) {
                                cached_art_url = Some(url);
                                cached_art_hash = Some(hash);
                            }
                            art_fetch_state.has_artwork = true;
                            art_fetch_state.stale_matches_previous = matches_prev;
                        }
                        // Never overwrite existing valid `cached_art_url` with `None` on transient COM errors.
                    }

                    let (position_ms, duration_ms, min_seek_ms, max_seek_ms) =
                        read_projected_timeline(&session, is_playing, now_ms);

                    if can_repeat {
                        browser_repeat_one_assist = false;
                    } else if should_trigger_browser_repeat_loop(
                        browser_repeat_one_assist,
                        is_playing,
                        position_ms,
                        duration_ms,
                        now_ms.saturating_sub(last_browser_loop_at_ms),
                    ) {
                        let _ = session
                            .TryChangePlaybackPositionAsync(0)
                            .and_then(|op| op.join());
                        last_browser_loop_at_ms = now_ms;
                    }

                    let effective_repeat_mode = if can_repeat {
                        native_repeat_mode
                    } else if browser_repeat_one_assist {
                        "one".to_owned()
                    } else {
                        "off".to_owned()
                    };

                    let has_active = !title.trim().is_empty() || is_playing;

                    SystemMediaState {
                        has_session: has_active,
                        has_active_session: has_active,
                        playback_status,
                        track_key,
                        title,
                        artist,
                        album,
                        is_playing,
                        position_ms,
                        duration_ms,
                        min_seek_ms,
                        max_seek_ms,
                        last_updated_ms: now_ms,
                        source_app_id,
                        source_name,
                        artwork_data_url: cached_art_url.clone(),
                        shuffle_active,
                        is_shuffle_active: shuffle_active,
                        repeat_mode: effective_repeat_mode,
                        can_seek: can_seek || duration_ms > 0,
                        can_next,
                        can_prev,
                        can_repeat,
                        can_shuffle,
                    }
                }
            } else {
                cached_art_key.clear();
                cached_art_url = None;
                cached_art_hash = None;
                art_fetch_state = ArtworkFetchState::default();
                browser_repeat_one_assist = false;
                prev_is_playing = false;
                cleared_media_state()
            }
        } else {
            browser_repeat_one_assist = false;
            cleared_media_state()
        };

        let metadata_changed = next_state.has_active_session != last_emitted.has_active_session
            || next_state.playback_status != last_emitted.playback_status
            || next_state.track_key != last_emitted.track_key
            || next_state.is_playing != last_emitted.is_playing
            || next_state.source_name != last_emitted.source_name
            || next_state.artwork_data_url != last_emitted.artwork_data_url
            || next_state.duration_ms != last_emitted.duration_ms
            || next_state.is_shuffle_active != last_emitted.is_shuffle_active
            || next_state.repeat_mode != last_emitted.repeat_mode
            || next_state.can_seek != last_emitted.can_seek
            || next_state.can_next != last_emitted.can_next
            || next_state.can_prev != last_emitted.can_prev
            || next_state.can_repeat != last_emitted.can_repeat
            || next_state.can_shuffle != last_emitted.can_shuffle;

        let pos_jumped = next_state.position_ms.abs_diff(last_emitted.position_ms) >= 1200;
        let periodic_sync = next_state.is_playing && now_ms.saturating_sub(last_emit_at_ms) >= 1000;

        if command_executed || metadata_changed || pos_jumped || periodic_sync {
            if let Ok(mut guard) = latest.write() {
                *guard = next_state.clone();
            }
            if let Err(err) = app.emit(EVENT_MEDIA_STATE, &next_state) {
                warn!(error = %err, "Failed to emit media:state event");
            }
            last_emitted = next_state;
            last_emit_at_ms = now_ms;
        }
    }

    if com_initialized {
        // SAFETY: Paired with the successful `CoInitializeEx` on this worker thread.
        unsafe { CoUninitialize() };
    }
    debug!("Windows GSMTC monitor worker stopped");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_common_windows_media_source_app_ids() {
        assert_eq!(normalize_media_source_name("Spotify.exe"), "Spotify");
        assert_eq!(
            normalize_media_source_name("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"),
            "Spotify"
        );
        assert_eq!(
            normalize_media_source_name("YouTube Music"),
            "YouTube Music"
        );
        assert_eq!(
            normalize_media_source_name("com.github.th-ch.youtube-music"),
            "YouTube Music"
        );
        assert_eq!(normalize_media_source_name("chrome.exe"), "Browser");
        assert_eq!(normalize_media_source_name("msedge.exe"), "Browser");
        assert_eq!(normalize_media_source_name("firefox.exe"), "Browser");
        assert_eq!(normalize_media_source_name("SoundCloud.exe"), "SoundCloud");
        assert_eq!(
            normalize_media_source_name("AppleInc.AppleMusicWin_nzyj5cx40ttqa!App"),
            "Apple Music"
        );
        assert_eq!(normalize_media_source_name("vlc.exe"), "VLC");
        assert_eq!(normalize_media_source_name(""), "Media");
    }

    #[test]
    fn projects_timeline_position_ms_accurately_and_clamps_to_duration() {
        // Playing advances smoothly by elapsed_since_update_ms
        assert_eq!(
            project_timeline_position_ms(10_000, 180_000, true, 2_500),
            12_500
        );
        // Playing clamps at duration_ms
        assert_eq!(
            project_timeline_position_ms(179_000, 180_000, true, 5_000),
            180_000
        );
        // Paused holds steady without advancing
        assert_eq!(
            project_timeline_position_ms(42_000, 180_000, false, 8_000),
            42_000
        );
        // Unknown duration (0) still advances cleanly without clamping to 0
        assert_eq!(project_timeline_position_ms(5_000, 0, true, 1_500), 6_500);
    }

    #[test]
    fn detects_valid_image_mimes_and_rejects_empty_or_garbage_bytes() {
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        png.extend_from_slice(&[0u8; 8]);
        assert_eq!(detect_image_mime(&png), Some("image/png"));

        let mut jpg = vec![0xFF, 0xD8, 0xFF, 0xE0];
        jpg.extend_from_slice(&[0u8; 10]);
        assert_eq!(detect_image_mime(&jpg), Some("image/jpeg"));

        let webp = b"RIFF\x24\x00\x00\x00WEBPextra";
        assert_eq!(detect_image_mime(webp), Some("image/webp"));

        let gif87 = b"GIF87a0123456789";
        let gif89 = b"GIF89a0123456789";
        assert_eq!(detect_image_mime(gif87), Some("image/gif"));
        assert_eq!(detect_image_mime(gif89), Some("image/gif"));

        let bmp = b"BM\x36\x00\x00\x00\x00\x00\x00\x00\x36\x00\x00\x00";
        assert_eq!(detect_image_mime(bmp), Some("image/bmp"));

        // Reject empty, too short (< 12 bytes), and unrecognized payloads
        assert_eq!(detect_image_mime(&[]), None);
        assert_eq!(detect_image_mime(b"\x89PNG\r\n\x1a\n"), None);
        assert_eq!(detect_image_mime(b"not an image payload at all"), None);
    }

    #[test]
    fn hash_artwork_bytes_is_deterministic_and_sensitive_to_changes() {
        let a = b"album-cover-bytes-v1";
        let b = b"album-cover-bytes-v2";
        assert_eq!(hash_artwork_bytes(a), hash_artwork_bytes(a));
        assert_ne!(hash_artwork_bytes(a), hash_artwork_bytes(b));
    }

    #[test]
    fn should_retry_artwork_fetch_handles_missing_cap_resume_and_stale_window() {
        // Missing artwork retries every 400ms under cap
        let missing = ArtworkFetchState {
            has_artwork: false,
            missing_retry_count: 1,
            last_attempt_ms: 1_000,
            track_changed_at_ms: 1_000,
            stale_matches_previous: false,
            stale_recheck_count: 0,
        };
        assert!(!should_retry_artwork_fetch(&missing, 1_200, false));
        assert!(should_retry_artwork_fetch(&missing, 1_400, false));
        // Resuming playback triggers an immediate retry even before 400ms
        assert!(should_retry_artwork_fetch(&missing, 1_050, true));

        // Stops once max retry cap is reached
        let capped = ArtworkFetchState {
            missing_retry_count: ARTWORK_MAX_MISSING_RETRIES,
            ..missing
        };
        assert!(!should_retry_artwork_fetch(&capped, 10_000, true));

        // Stale previous-track artwork rechecks at +600ms, +1400ms, +2600ms
        let stale0 = ArtworkFetchState {
            has_artwork: true,
            missing_retry_count: 0,
            last_attempt_ms: 1_000,
            track_changed_at_ms: 1_000,
            stale_matches_previous: true,
            stale_recheck_count: 0,
        };
        assert!(!should_retry_artwork_fetch(&stale0, 1_500, false));
        assert!(should_retry_artwork_fetch(&stale0, 1_600, false));

        let stale2 = ArtworkFetchState {
            stale_recheck_count: 2,
            ..stale0
        };
        assert!(!should_retry_artwork_fetch(&stale2, 3_500, false));
        assert!(should_retry_artwork_fetch(&stale2, 3_600, false));

        // After 3 stale rechecks, stops retrying
        let stale_done = ArtworkFetchState {
            stale_recheck_count: 3,
            ..stale0
        };
        assert!(!should_retry_artwork_fetch(&stale_done, 9_000, false));

        // Fresh artwork stops retrying immediately
        let fresh = ArtworkFetchState {
            has_artwork: true,
            stale_matches_previous: false,
            ..stale0
        };
        assert!(!should_retry_artwork_fetch(&fresh, 9_000, true));
    }

    #[test]
    fn compute_relative_seek_target_ms_clamps_safely_without_underflow_or_overflow() {
        // Forward +10s
        assert_eq!(
            compute_relative_seek_target_ms(25_000, 10_000, 0, 180_000),
            35_000
        );
        // Backward -10s
        assert_eq!(
            compute_relative_seek_target_ms(25_000, -10_000, 0, 180_000),
            15_000
        );
        // Clamps at min_ms without underflow
        assert_eq!(
            compute_relative_seek_target_ms(4_000, -10_000, 0, 180_000),
            0
        );
        assert_eq!(
            compute_relative_seek_target_ms(12_000, -10_000, 5_000, 180_000),
            5_000
        );
        // Clamps at max_ms without overflow
        assert_eq!(
            compute_relative_seek_target_ms(175_000, 10_000, 0, 180_000),
            180_000
        );
        // Zero duration safety
        assert_eq!(compute_relative_seek_target_ms(0, 10_000, 0, 0), 0);
        assert_eq!(compute_relative_seek_target_ms(0, -10_000, 0, 0), 0);
    }

    #[test]
    fn should_trigger_browser_repeat_loop_enforces_playing_end_window_and_cooldown() {
        // Triggers near end of track when assist ON, playing, duration >= 5s, cooldown >= 2.5s
        assert!(should_trigger_browser_repeat_loop(
            true, true, 179_000, 180_000, 3_000
        ));
        // Does NOT trigger when assist OFF
        assert!(!should_trigger_browser_repeat_loop(
            false, true, 179_500, 180_000, 5_000
        ));
        // Does NOT trigger when paused
        assert!(!should_trigger_browser_repeat_loop(
            true, false, 179_500, 180_000, 5_000
        ));
        // Does NOT trigger for short tracks < 5s
        assert!(!should_trigger_browser_repeat_loop(
            true, true, 3_900, 4_000, 5_000
        ));
        // Does NOT trigger mid-track
        assert!(!should_trigger_browser_repeat_loop(
            true, true, 90_000, 180_000, 5_000
        ));
        // Does NOT trigger during 2.5s debounce cooldown
        assert!(!should_trigger_browser_repeat_loop(
            true, true, 179_500, 180_000, 1_200
        ));
    }

    #[test]
    fn is_session_cleared_state_clears_closed_or_empty_stopped_sessions() {
        assert!(is_session_cleared_state("CLOSED", "Some Track"));
        assert!(is_session_cleared_state("STOPPED", ""));
        assert!(is_session_cleared_state("STOPPED", "   "));
        assert!(!is_session_cleared_state("PAUSED", "Blinding Lights"));
        assert!(!is_session_cleared_state("PLAYING", "Blinding Lights"));

        let cleared = cleared_media_state();
        assert!(!cleared.has_active_session);
        assert!(!cleared.is_playing);
        assert_eq!(cleared.playback_status, "STOPPED");
        assert!(cleared.title.is_empty());
        assert!(cleared.artwork_data_url.is_none());
    }
}
