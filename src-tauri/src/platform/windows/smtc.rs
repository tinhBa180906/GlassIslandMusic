//! Windows System Media Transport Controls (SMTC) integration (`FR-D01`).
//!
//! Binds to the `"island"` HWND via `ISystemMediaTransportControlsInterop::GetForWindow`,
//! dispatches hardware media keys & Bluetooth AVRCP button events (`Play`, `Pause`, `Next`,
//! `Previous`, `Stop`) into `PlaybackOrchestrator`, and synchronizes live track metadata,
//! album artwork URI, and playback status to the Windows media flyout and Lock Screen.

use crate::core::{PlaybackAction, PlaybackSnapshot, PlaybackStatus};

/// Pure-Rust representation of the metadata pushed to Windows SMTC `DisplayUpdater`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SmtcMetadata {
    pub track_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub thumbnail_uri: Option<String>,
    pub is_playing: bool,
    pub is_stopped: bool,
}

/// Platform-independent classification of SMTC hardware media transport buttons.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SmtcButtonKind {
    Play,
    Pause,
    Next,
    Previous,
    Stop,
    Other,
}

/// Maps a `PlaybackSnapshot` into sanitized SMTC metadata.
///
/// Only `http://` and `https://` artwork URLs are accepted for SMTC thumbnail creation;
/// empty or non-HTTP(S) URIs are filtered out safely.
pub fn map_snapshot_to_smtc(snapshot: &PlaybackSnapshot) -> SmtcMetadata {
    let is_playing = matches!(
        snapshot.status,
        PlaybackStatus::Playing | PlaybackStatus::Buffering
    );
    let is_stopped = matches!(snapshot.status, PlaybackStatus::Stopped);

    match &snapshot.current_track {
        Some(track) => {
            let title = clamp_or_default(&track.title, "Unknown Track");
            let artist = clamp_or_default(&track.artist, "Unknown Artist");
            let album = track
                .album
                .as_deref()
                .map(str::trim)
                .unwrap_or_default()
                .to_owned();
            let thumbnail_uri = track
                .artwork_url
                .as_deref()
                .and_then(sanitize_http_thumbnail_uri);

            SmtcMetadata {
                track_id: Some(track.track_id.clone()),
                title,
                artist,
                album,
                thumbnail_uri,
                is_playing,
                is_stopped,
            }
        }
        None => SmtcMetadata {
            track_id: None,
            title: "GlassIsland Music".to_owned(),
            artist: String::new(),
            album: String::new(),
            thumbnail_uri: None,
            is_playing: false,
            is_stopped: true,
        },
    }
}

/// Maps an SMTC hardware/AVRCP button press into the corresponding `PlaybackAction`.
pub fn map_smtc_button_to_action(button: SmtcButtonKind) -> Option<PlaybackAction> {
    match button {
        SmtcButtonKind::Play => Some(PlaybackAction::Play),
        SmtcButtonKind::Pause | SmtcButtonKind::Stop => Some(PlaybackAction::Pause),
        SmtcButtonKind::Next => Some(PlaybackAction::Next),
        SmtcButtonKind::Previous => Some(PlaybackAction::Prev),
        SmtcButtonKind::Other => None,
    }
}

fn clamp_or_default(value: &str, fallback: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        fallback.to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn sanitize_http_thumbnail_uri(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let is_https = trimmed.len() >= 8 && trimmed[..8].eq_ignore_ascii_case("https://");
    let is_http = trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("http://");
    if is_https || is_http {
        Some(trimmed.to_owned())
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
mod winrt_impl {
    use std::sync::Arc;

    use tokio::sync::broadcast::error::RecvError;
    use tokio_util::sync::CancellationToken;
    use tracing::{debug, info, warn};
    use windows::core::{factory, HSTRING};
    use windows::Foundation::{TypedEventHandler, Uri};
    use windows::Media::{
        MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls,
        SystemMediaTransportControlsButton, SystemMediaTransportControlsButtonPressedEventArgs,
    };
    use windows::Storage::Streams::RandomAccessStreamReference;
    use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;

    use super::{map_smtc_button_to_action, map_snapshot_to_smtc, SmtcButtonKind, SmtcMetadata};
    use crate::core::CoreError;
    use crate::platform::windows::win32_window::hwnd_from_raw;
    use crate::playback::PlaybackOrchestrator;

    #[derive(Debug, Clone, PartialEq, Eq)]
    struct MetadataFingerprint {
        track_id: Option<String>,
        title: String,
        artist: String,
        album: String,
        thumbnail_uri: Option<String>,
    }

    impl From<&SmtcMetadata> for MetadataFingerprint {
        fn from(meta: &SmtcMetadata) -> Self {
            Self {
                track_id: meta.track_id.clone(),
                title: meta.title.clone(),
                artist: meta.artist.clone(),
                album: meta.album.clone(),
                thumbnail_uri: meta.thumbnail_uri.clone(),
            }
        }
    }

    fn classify_winrt_button(button: SystemMediaTransportControlsButton) -> SmtcButtonKind {
        match button {
            SystemMediaTransportControlsButton::Play => SmtcButtonKind::Play,
            SystemMediaTransportControlsButton::Pause => SmtcButtonKind::Pause,
            SystemMediaTransportControlsButton::Next => SmtcButtonKind::Next,
            SystemMediaTransportControlsButton::Previous => SmtcButtonKind::Previous,
            SystemMediaTransportControlsButton::Stop => SmtcButtonKind::Stop,
            _ => SmtcButtonKind::Other,
        }
    }

    fn to_winrt_status(meta: &SmtcMetadata) -> MediaPlaybackStatus {
        if meta.is_playing {
            MediaPlaybackStatus::Playing
        } else if meta.is_stopped {
            MediaPlaybackStatus::Stopped
        } else {
            MediaPlaybackStatus::Paused
        }
    }

    fn apply_smtc_update(
        smtc: &SystemMediaTransportControls,
        meta: &SmtcMetadata,
        last_fingerprint: &mut Option<MetadataFingerprint>,
        last_status: &mut Option<MediaPlaybackStatus>,
    ) {
        let status = to_winrt_status(meta);
        if *last_status != Some(status) {
            if let Err(err) = smtc.SetPlaybackStatus(status) {
                warn!(error = %err, "Failed to update SMTC playback status");
            } else {
                *last_status = Some(status);
            }
        }

        let fp = MetadataFingerprint::from(meta);
        if last_fingerprint.as_ref() == Some(&fp) {
            return;
        }

        let Ok(updater) = smtc.DisplayUpdater() else {
            warn!("Failed to acquire SMTC DisplayUpdater");
            return;
        };

        if let Err(err) = updater.SetType(MediaPlaybackType::Music) {
            warn!(error = %err, "Failed to set SMTC MediaPlaybackType::Music");
            return;
        }

        if let Ok(music_props) = updater.MusicProperties() {
            let _ = music_props.SetTitle(&HSTRING::from(&meta.title));
            let _ = music_props.SetArtist(&HSTRING::from(&meta.artist));
            let _ = music_props.SetAlbumTitle(&HSTRING::from(&meta.album));
        }

        if let Some(uri_str) = &meta.thumbnail_uri {
            if let Ok(uri) = Uri::CreateUri(&HSTRING::from(uri_str)) {
                if let Ok(stream_ref) = RandomAccessStreamReference::CreateFromUri(&uri) {
                    let _ = updater.SetThumbnail(&stream_ref);
                }
            }
        } else {
            let _ = updater.SetThumbnail(None);
        }

        if let Err(err) = updater.Update() {
            warn!(error = %err, "Failed to commit SMTC DisplayUpdater::Update");
        } else {
            *last_fingerprint = Some(fp);
        }
    }

    /// Initializes Windows SMTC bound to the `"island"` HWND and spawns an async bridge task
    /// that mirrors `PlaybackOrchestrator` state until `cancel` is triggered.
    pub fn spawn_smtc_bridge(
        hwnd_raw: isize,
        orchestrator: Arc<PlaybackOrchestrator>,
        tokio_handle: tokio::runtime::Handle,
        cancel: CancellationToken,
    ) -> Result<(), CoreError> {
        let hwnd = hwnd_from_raw(hwnd_raw);
        let interop =
            factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>()
                .map_err(|err| {
                    CoreError::Internal(format!("SMTC interop factory failed: {err}"))
                })?;

        // SAFETY: `hwnd` is the live Tauri `"island"` top-level window handle acquired on the
        // UI thread during `.setup(...)`. `ISystemMediaTransportControlsInterop::GetForWindow`
        // returns an agile WinRT `SystemMediaTransportControls` instance scoped to this window.
        let smtc: SystemMediaTransportControls = unsafe { interop.GetForWindow(hwnd) }
            .map_err(|err| CoreError::Internal(format!("SMTC GetForWindow failed: {err}")))?;

        smtc.SetIsEnabled(true)
            .map_err(|err| CoreError::Internal(format!("SMTC SetIsEnabled failed: {err}")))?;
        let _ = smtc.SetIsPlayEnabled(true);
        let _ = smtc.SetIsPauseEnabled(true);
        let _ = smtc.SetIsNextEnabled(true);
        let _ = smtc.SetIsPreviousEnabled(true);
        let _ = smtc.SetIsStopEnabled(true);

        let button_orch = Arc::clone(&orchestrator);
        let button_handle = tokio_handle.clone();
        let handler = TypedEventHandler::<
            SystemMediaTransportControls,
            SystemMediaTransportControlsButtonPressedEventArgs,
        >::new(move |_sender, args| {
            if let Some(args) = args.as_ref() {
                if let Ok(btn) = args.Button() {
                    let kind = classify_winrt_button(btn);
                    if let Some(action) = map_smtc_button_to_action(kind) {
                        debug!(?action, "SMTC hardware button pressed");
                        let orch = Arc::clone(&button_orch);
                        button_handle.spawn(async move {
                            if let Err(err) = orch.control(action, None, None).await {
                                warn!(?action, error = %err, "SMTC button dispatch failed");
                            }
                        });
                    }
                }
            }
            Ok(())
        });

        let event_token = smtc.ButtonPressed(&handler).map_err(|err| {
            CoreError::Internal(format!("SMTC ButtonPressed registration failed: {err}"))
        })?;

        let mut last_fingerprint: Option<MetadataFingerprint> = None;
        let mut last_status: Option<MediaPlaybackStatus> = None;
        if let Ok(initial_snap) = orchestrator.snapshot() {
            let initial_meta = map_snapshot_to_smtc(&initial_snap);
            apply_smtc_update(
                &smtc,
                &initial_meta,
                &mut last_fingerprint,
                &mut last_status,
            );
        }

        let mut rx = orchestrator.subscribe_snapshots();
        let sync_orch = Arc::clone(&orchestrator);

        tokio_handle.spawn(async move {
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => {
                        let _ = smtc.RemoveButtonPressed(event_token);
                        let _ = smtc.SetIsEnabled(false);
                        info!("Windows SMTC bridge shut down cleanly");
                        break;
                    }
                    recv = rx.recv() => {
                        match recv {
                            Ok(snapshot) => {
                                let meta = map_snapshot_to_smtc(&snapshot);
                                apply_smtc_update(
                                    &smtc,
                                    &meta,
                                    &mut last_fingerprint,
                                    &mut last_status,
                                );
                            }
                            Err(RecvError::Lagged(_)) => {
                                if let Ok(latest_snap) = sync_orch.snapshot() {
                                    let meta = map_snapshot_to_smtc(&latest_snap);
                                    apply_smtc_update(
                                        &smtc,
                                        &meta,
                                        &mut last_fingerprint,
                                        &mut last_status,
                                    );
                                }
                            }
                            Err(RecvError::Closed) => {
                                let _ = smtc.RemoveButtonPressed(event_token);
                                let _ = smtc.SetIsEnabled(false);
                                break;
                            }
                        }
                    }
                }
            }
        });

        info!("Windows SMTC bridge initialized for island HWND");
        Ok(())
    }
}

#[cfg(target_os = "windows")]
pub use winrt_impl::spawn_smtc_bridge;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{ProviderKind, RepeatMode, UnifiedTrack};

    fn sample_track(artwork_url: Option<&str>, album: Option<&str>) -> UnifiedTrack {
        UnifiedTrack {
            track_id: "ytm:abc123".to_owned(),
            provider: ProviderKind::Ytm,
            provider_track_id: "abc123".to_owned(),
            title: "  Starlight  ".to_owned(),
            artist: "  Muse ".to_owned(),
            album: album.map(str::to_owned),
            duration_ms: 240_000,
            artwork_url: artwork_url.map(str::to_owned),
            isrc_code: None,
            is_preview: false,
            is_liked: false,
        }
    }

    fn sample_snapshot(status: PlaybackStatus, track: Option<UnifiedTrack>) -> PlaybackSnapshot {
        PlaybackSnapshot {
            status,
            current_queue_item_id: track.as_ref().map(|_| "q-1".to_owned()),
            current_track: track,
            position_ms: 15_000,
            duration_ms: 240_000,
            volume_pct: 80,
            is_muted: false,
            shuffle_mode: false,
            repeat_mode: RepeatMode::Off,
            is_cross_matched: false,
        }
    }

    #[test]
    fn map_snapshot_to_smtc_handles_playing_paused_stopped_and_thumbnail_filtering() {
        let playing = map_snapshot_to_smtc(&sample_snapshot(
            PlaybackStatus::Playing,
            Some(sample_track(
                Some("https://img.example.com/cover.jpg"),
                Some("Black Holes"),
            )),
        ));
        assert_eq!(playing.track_id.as_deref(), Some("ytm:abc123"));
        assert_eq!(playing.title, "Starlight");
        assert_eq!(playing.artist, "Muse");
        assert_eq!(playing.album, "Black Holes");
        assert_eq!(
            playing.thumbnail_uri.as_deref(),
            Some("https://img.example.com/cover.jpg")
        );
        assert!(playing.is_playing);
        assert!(!playing.is_stopped);

        let paused_bad_thumb = map_snapshot_to_smtc(&sample_snapshot(
            PlaybackStatus::Paused,
            Some(sample_track(Some("javascript:alert(1)"), None)),
        ));
        assert!(!paused_bad_thumb.is_playing);
        assert!(!paused_bad_thumb.is_stopped);
        assert_eq!(paused_bad_thumb.album, "");
        assert!(paused_bad_thumb.thumbnail_uri.is_none());

        let stopped_empty = map_snapshot_to_smtc(&sample_snapshot(PlaybackStatus::Stopped, None));
        assert_eq!(stopped_empty.title, "GlassIsland Music");
        assert!(!stopped_empty.is_playing);
        assert!(stopped_empty.is_stopped);
        assert!(stopped_empty.thumbnail_uri.is_none());
    }

    #[test]
    fn map_smtc_button_to_action_maps_all_hardware_media_buttons() {
        assert_eq!(
            map_smtc_button_to_action(SmtcButtonKind::Play),
            Some(PlaybackAction::Play)
        );
        assert_eq!(
            map_smtc_button_to_action(SmtcButtonKind::Pause),
            Some(PlaybackAction::Pause)
        );
        assert_eq!(
            map_smtc_button_to_action(SmtcButtonKind::Next),
            Some(PlaybackAction::Next)
        );
        assert_eq!(
            map_smtc_button_to_action(SmtcButtonKind::Previous),
            Some(PlaybackAction::Prev)
        );
        assert_eq!(
            map_smtc_button_to_action(SmtcButtonKind::Stop),
            Some(PlaybackAction::Pause)
        );
        assert_eq!(map_smtc_button_to_action(SmtcButtonKind::Other), None);
    }
}
