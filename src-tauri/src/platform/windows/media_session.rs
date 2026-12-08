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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct SystemMediaState {
    pub has_session: bool,
    pub track_key: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub is_playing: bool,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub last_updated_ms: u64,
    pub source_app_id: String,
    pub source_name: String,
    pub artwork_data_url: Option<String>,
    pub shuffle_active: bool,
    pub repeat_mode: String,
}

#[derive(Debug, Clone, Copy)]
pub enum MediaCommand {
    TogglePlayPause,
    Next,
    Prev,
    Seek(u64),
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
    let mut last_emitted = SystemMediaState::default();
    let mut last_emit_at_ms: u64 = 0;

    let pick_active_session = |mgr: &GlobalSystemMediaTransportControlsSessionManager| -> Option<GlobalSystemMediaTransportControlsSession> {
        if let Ok(current) = mgr.GetCurrentSession() {
            let playing = current
                .GetPlaybackInfo()
                .and_then(|info| info.PlaybackStatus())
                .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                .unwrap_or(false);
            if playing {
                return Some(current);
            }
            // Prefer any other actively playing session if current session is paused/idle
            if let Ok(sessions) = mgr.GetSessions() {
                let count = sessions.Size().unwrap_or(0);
                for idx in 0..count {
                    if let Ok(sess) = sessions.GetAt(idx) {
                        let is_sess_playing = sess
                            .GetPlaybackInfo()
                            .and_then(|info| info.PlaybackStatus())
                            .map(|st| {
                                st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
                            })
                            .unwrap_or(false);
                        if is_sess_playing {
                            return Some(sess);
                        }
                    }
                }
            }
            return Some(current);
        }
        if let Ok(sessions) = mgr.GetSessions() {
            if sessions.Size().unwrap_or(0) > 0 {
                return sessions.GetAt(0).ok();
            }
        }
        None
    };

    let read_thumbnail_data_url =
        |session: &GlobalSystemMediaTransportControlsSession| -> Option<String> {
            let props = session.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
            let thumb_ref = props.Thumbnail().ok()?;
            let stream = thumb_ref.OpenReadAsync().ok()?.join().ok()?;
            let size = stream.Size().ok()? as usize;
            if size == 0 || size > 4 * 1024 * 1024 {
                return None;
            }
            let reader = DataReader::CreateDataReader(&stream).ok()?;
            let loaded = reader.LoadAsync(size as u32).ok()?.join().ok()? as usize;
            if loaded == 0 {
                return None;
            }
            let mut bytes = vec![0u8; loaded];
            reader.ReadBytes(&mut bytes).ok()?;
            let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                "image/png"
            } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
                "image/webp"
            } else {
                "image/jpeg"
            };
            let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
            Some(format!("data:{mime};base64,{encoded}"))
        };

    debug!("Windows GSMTC monitor worker started");

    while !cancel.is_cancelled() {
        if manager.is_none() {
            manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
                .ok()
                .and_then(|op| op.join().ok());
        }

        // Wait up to 350ms for a control command, then poll GSMTC state
        match cmd_rx.recv_timeout(Duration::from_millis(350)) {
            Ok(cmd) => {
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
                            MediaCommand::ToggleShuffle => {
                                let current = session
                                    .GetPlaybackInfo()
                                    .and_then(|i| i.IsShuffleActive())
                                    .and_then(|r| r.GetBoolean())
                                    .unwrap_or(false);
                                let _ = session
                                    .TryChangeShuffleActiveAsync(!current)
                                    .and_then(|op| op.join());
                            }
                            MediaCommand::CycleRepeat => {
                                let current = session
                                    .GetPlaybackInfo()
                                    .and_then(|i| i.AutoRepeatMode())
                                    .and_then(|r| r.GetInt32())
                                    .unwrap_or(0);
                                let next = match current {
                                    0 => MediaPlaybackAutoRepeatMode::List,
                                    2 => MediaPlaybackAutoRepeatMode::Track,
                                    _ => MediaPlaybackAutoRepeatMode::None,
                                };
                                let _ = session
                                    .TryChangeAutoRepeatModeAsync(next)
                                    .and_then(|op| op.join());
                            }
                        }
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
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

                let (is_playing, shuffle_active, repeat_mode) = match session.GetPlaybackInfo() {
                    Ok(info) => {
                        let playing = info
                            .PlaybackStatus()
                            .map(|st| {
                                st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
                            })
                            .unwrap_or(false);
                        let shuffle = info
                            .IsShuffleActive()
                            .and_then(|r| r.GetBoolean())
                            .unwrap_or(false);
                        let repeat = match info
                            .AutoRepeatMode()
                            .and_then(|r| r.GetInt32())
                            .unwrap_or(0)
                        {
                            1 => "ONE".to_owned(),
                            2 => "ALL".to_owned(),
                            _ => "OFF".to_owned(),
                        };
                        (playing, shuffle, repeat)
                    }
                    Err(_) => (false, false, "OFF".to_owned()),
                };

                let (title, artist, album) = session
                    .TryGetMediaPropertiesAsync()
                    .ok()
                    .and_then(|op| op.join().ok())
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

                let track_key = build_track_key(&title, &artist, &album);

                // Cache artwork by track_key so thumbnail stream is never re-read on every tick
                if track_key.is_empty() {
                    cached_art_key.clear();
                    cached_art_url = None;
                } else if track_key != cached_art_key {
                    cached_art_url = read_thumbnail_data_url(&session);
                    cached_art_key = track_key.clone();
                }

                let (position_ms, duration_ms) = match session.GetTimelineProperties() {
                    Ok(tl) => {
                        let raw_pos_ticks = tl.Position().map(|t| t.Duration).unwrap_or(0);
                        let end_ticks = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
                        let last_updated_ft =
                            tl.LastUpdatedTime().map(|dt| dt.UniversalTime).unwrap_or(0);

                        let raw_pos_ms = (raw_pos_ticks / 10_000).max(0) as u64;
                        let dur_ms = (end_ticks / 10_000).max(0) as u64;

                        // Windows FILETIME epoch offset (1601-01-01 to 1970-01-01 = 11_644_473_600s)
                        let elapsed_ms = if last_updated_ft > 0 {
                            let now_ft = (now_ms as i64 + 11_644_473_600_000) * 10_000;
                            ((now_ft - last_updated_ft) / 10_000).clamp(0, 600_000) as u64
                        } else {
                            0
                        };

                        let proj = project_timeline_position_ms(
                            raw_pos_ms, dur_ms, is_playing, elapsed_ms,
                        );
                        (proj, dur_ms)
                    }
                    Err(_) => (0, 0),
                };

                SystemMediaState {
                    has_session: !title.trim().is_empty() || is_playing,
                    track_key,
                    title,
                    artist,
                    album,
                    is_playing,
                    position_ms,
                    duration_ms,
                    last_updated_ms: now_ms,
                    source_app_id,
                    source_name,
                    artwork_data_url: cached_art_url.clone(),
                    shuffle_active,
                    repeat_mode,
                }
            } else {
                cached_art_key.clear();
                cached_art_url = None;
                SystemMediaState::default()
            }
        } else {
            SystemMediaState::default()
        };

        let metadata_changed = next_state.has_session != last_emitted.has_session
            || next_state.track_key != last_emitted.track_key
            || next_state.is_playing != last_emitted.is_playing
            || next_state.source_name != last_emitted.source_name
            || next_state.artwork_data_url != last_emitted.artwork_data_url
            || next_state.duration_ms != last_emitted.duration_ms
            || next_state.shuffle_active != last_emitted.shuffle_active
            || next_state.repeat_mode != last_emitted.repeat_mode;

        let pos_jumped = next_state.position_ms.abs_diff(last_emitted.position_ms) >= 1200;
        let periodic_sync = next_state.is_playing && now_ms.saturating_sub(last_emit_at_ms) >= 1000;

        if metadata_changed || pos_jumped || periodic_sync {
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
}
