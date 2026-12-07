use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use reqwest::Client;
use tauri::{AppHandle, Emitter};
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;
use tracing::{debug, info, warn};

use crate::audio::{AudioEngine, AudioEngineEvent, AudioSourceInput};
use crate::core::{
    CoreError, EventSeverity, IslandSystemEvent, PlaybackAction, PlaybackSnapshot, PlaybackStatus,
    ProviderKind, QueueItem, QueueUpdatedEvent, RepeatMode, SystemEventType, UnifiedTrack,
    EVENT_ISLAND_SYSTEM, EVENT_PLAYBACK_STATE, EVENT_QUEUE_UPDATED,
};
use crate::playback::queue_service::{
    enqueue_track_async, remove_queue_item_async, reorder_queue_async, resolve_next_index,
    resolve_prev_navigation, PrevNavigation,
};
use crate::playback::session_service::{
    flush_state_async, flush_state_sync, hydrate_session_sync, record_play_history_async,
    should_flush_position, update_position_async, ListenTracker,
};
use crate::providers::color::fetch_dominant_color_hex;
use crate::providers::cross_match::CrossMatcher;
use crate::providers::http_source::open_resolved_stream_source;
use crate::providers::traits::{ProviderRegistry, ResolvedPlaybackAudio};
use crate::storage::repositories::settings::SettingsRepository;
use crate::storage::repositories::tracks::TracksRepository;
use crate::storage::Database;

pub const SC_PREVIEW_CROSSMATCH_SETTING_KEY: &str = "sc_preview_auto_crossmatch";

const TICK_INTERVAL_MS: u64 = 250;
const DEFAULT_RETRY_DELAYS_SECS: [u64; 3] = [2, 4, 8];

/// Abstract event sink decoupled from Tauri `AppHandle` for deterministic testing.
pub trait PlaybackEventSink: Send + Sync {
    fn emit_playback_state(&self, snapshot: &PlaybackSnapshot);
    fn emit_queue_updated(&self, event: &QueueUpdatedEvent);
    fn emit_system_event(&self, event: &IslandSystemEvent);
}

/// Production Tauri v2 event sink emitting to all listening windows.
pub struct TauriPlaybackEventSink {
    app: AppHandle,
}

impl TauriPlaybackEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl PlaybackEventSink for TauriPlaybackEventSink {
    fn emit_playback_state(&self, snapshot: &PlaybackSnapshot) {
        if let Err(err) = self.app.emit(EVENT_PLAYBACK_STATE, snapshot) {
            warn!(error = %err, "Failed to emit playback:state event");
        }
    }

    fn emit_queue_updated(&self, event: &QueueUpdatedEvent) {
        if let Err(err) = self.app.emit(EVENT_QUEUE_UPDATED, event) {
            warn!(error = %err, "Failed to emit queue:updated event");
        }
    }

    fn emit_system_event(&self, event: &IslandSystemEvent) {
        if let Err(err) = self.app.emit(EVENT_ISLAND_SYSTEM, event) {
            warn!(error = %err, "Failed to emit island:system_event");
        }
    }
}

struct OrchestratorInner {
    status: PlaybackStatus,
    queue: Vec<QueueItem>,
    current_queue_item_id: Option<String>,
    position_ms: u64,
    volume_pct: u8,
    is_muted: bool,
    shuffle_mode: bool,
    repeat_mode: RepeatMode,
    is_cross_matched: bool,
    stream_loaded_for_item_id: Option<String>,
    last_position_persist: Option<Instant>,
    listen_tracker: ListenTracker,
    shuffle_counter: u64,
}

impl OrchestratorInner {
    fn current_index(&self) -> Option<usize> {
        let target = self.current_queue_item_id.as_deref()?;
        self.queue
            .iter()
            .position(|item| item.queue_item_id == target)
    }

    fn current_item(&self) -> Option<&QueueItem> {
        let idx = self.current_index()?;
        self.queue.get(idx)
    }

    fn build_snapshot(&self, live_position_ms: Option<u64>) -> PlaybackSnapshot {
        let current_item = self.current_item();
        let current_track = current_item.map(|i| i.track.clone());
        let duration_ms = current_track.as_ref().map_or(0, |t| t.duration_ms);
        let pos = live_position_ms.unwrap_or(self.position_ms);

        PlaybackSnapshot {
            status: self.status,
            current_queue_item_id: self.current_queue_item_id.clone(),
            current_track,
            position_ms: pos,
            duration_ms,
            volume_pct: self.volume_pct,
            is_muted: self.is_muted,
            shuffle_mode: self.shuffle_mode,
            repeat_mode: self.repeat_mode,
            is_cross_matched: self.is_cross_matched,
        }
    }

    fn build_queue_event(&self) -> QueueUpdatedEvent {
        QueueUpdatedEvent {
            current_queue_item_id: self.current_queue_item_id.clone(),
            items: self.queue.clone(),
        }
    }
}

/// Central playback state machine coordinating `AudioEngine`, `ProviderRegistry`, and SQLite WAL.
pub struct PlaybackOrchestrator {
    audio: Arc<AudioEngine>,
    providers: Arc<ProviderRegistry>,
    db: Arc<Database>,
    http_client: Client,
    event_sink: Arc<dyn PlaybackEventSink>,
    cancel: CancellationToken,
    inner: Mutex<OrchestratorInner>,
    load_generation: AtomicU64,
    retry_delays: Vec<Duration>,
    snapshot_tx: broadcast::Sender<PlaybackSnapshot>,
    cross_matcher: Mutex<Option<Arc<CrossMatcher>>>,
}

impl PlaybackOrchestrator {
    pub fn new(
        audio: Arc<AudioEngine>,
        providers: Arc<ProviderRegistry>,
        db: Arc<Database>,
        http_client: Client,
        event_sink: Arc<dyn PlaybackEventSink>,
        cancel: CancellationToken,
    ) -> Result<Arc<Self>, CoreError> {
        let retry_delays = DEFAULT_RETRY_DELAYS_SECS
            .iter()
            .map(|&secs| Duration::from_secs(secs))
            .collect();
        Self::with_retry_delays(
            audio,
            providers,
            db,
            http_client,
            event_sink,
            cancel,
            retry_delays,
        )
    }

    pub fn with_retry_delays(
        audio: Arc<AudioEngine>,
        providers: Arc<ProviderRegistry>,
        db: Arc<Database>,
        http_client: Client,
        event_sink: Arc<dyn PlaybackEventSink>,
        cancel: CancellationToken,
        retry_delays: Vec<Duration>,
    ) -> Result<Arc<Self>, CoreError> {
        let hydrated = hydrate_session_sync(&db)?;

        // Sync restored volume/mute to AudioEngine; always launch PAUSED/STOPPED (FR-E01).
        audio.set_volume(hydrated.state.volume_pct);
        audio.set_muted(hydrated.state.is_muted);

        let initial_status =
            if hydrated.state.current_queue_item_id.is_some() && !hydrated.queue.is_empty() {
                PlaybackStatus::Paused
            } else {
                PlaybackStatus::Stopped
            };

        let (snapshot_tx, _) = broadcast::channel(32);

        Ok(Arc::new(Self {
            audio,
            providers,
            db,
            http_client,
            event_sink,
            cancel,
            inner: Mutex::new(OrchestratorInner {
                status: initial_status,
                queue: hydrated.queue,
                current_queue_item_id: hydrated.state.current_queue_item_id,
                position_ms: hydrated.state.position_ms,
                volume_pct: hydrated.state.volume_pct,
                is_muted: hydrated.state.is_muted,
                shuffle_mode: hydrated.state.shuffle_mode,
                repeat_mode: hydrated.state.repeat_mode,
                is_cross_matched: false,
                stream_loaded_for_item_id: None,
                last_position_persist: None,
                listen_tracker: ListenTracker::default(),
                shuffle_counter: 1,
            }),
            load_generation: AtomicU64::new(0),
            retry_delays,
            snapshot_tx,
            cross_matcher: Mutex::new(None),
        }))
    }

    /// Attaches `CrossMatcher` for optional `ASM-06` SoundCloud Go+ 30s preview resolution.
    pub fn set_cross_matcher(&self, matcher: Arc<CrossMatcher>) {
        if let Ok(mut guard) = self.cross_matcher.lock() {
            *guard = Some(matcher);
        }
    }

    /// Clean broadcast observer seam for `WBS-2.5` Windows SMTC integration.
    pub fn subscribe_snapshots(&self) -> broadcast::Receiver<PlaybackSnapshot> {
        self.snapshot_tx.subscribe()
    }

    /// Starts the background `AudioEngineEvent` listener and `250ms` playback/persistence tick loop.
    pub fn start_background_loops(
        self: &Arc<Self>,
        audio_event_rx: Receiver<AudioEngineEvent>,
        tokio_handle: tokio::runtime::Handle,
    ) {
        // 1. Bridge std::sync::mpsc::Receiver<AudioEngineEvent> cleanly to Tokio without blocking workers.
        let orchestrator_evt = Arc::clone(self);
        let cancel_evt = self.cancel.clone();
        let handle_evt = tokio_handle.clone();
        let _ = std::thread::Builder::new()
            .name("playback-audio-events".to_owned())
            .spawn(move || {
                while !cancel_evt.is_cancelled() {
                    match audio_event_rx.recv_timeout(Duration::from_millis(100)) {
                        Ok(AudioEngineEvent::TrackEnded) => {
                            let orch = Arc::clone(&orchestrator_evt);
                            handle_evt.spawn(async move {
                                if let Err(err) = orch.handle_track_ended().await {
                                    warn!(error = %err, "Error advancing queue on TrackEnded");
                                }
                            });
                        }
                        Ok(AudioEngineEvent::DeviceRecovered { sample_rate }) => {
                            info!(sample_rate, "Audio output recovered cleanly");
                        }
                        Ok(AudioEngineEvent::Error(err)) => {
                            warn!(error = %err, "Audio engine reported playback error");
                            let err_msg = err.to_string();
                            let orch = Arc::clone(&orchestrator_evt);
                            handle_evt.spawn(async move {
                                orch.handle_audio_error(err_msg).await;
                            });
                        }
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                }
            });

        // 2. 250ms tick loop for live position broadcast, play history threshold, and 5s throttled DB writes.
        let orchestrator_tick = Arc::clone(self);
        let cancel_tick = self.cancel.clone();
        tokio_handle.spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(TICK_INTERVAL_MS));
            loop {
                tokio::select! {
                    _ = cancel_tick.cancelled() => break,
                    _ = interval.tick() => {
                        orchestrator_tick.on_tick().await;
                    }
                }
            }
        });
    }

    pub fn snapshot(&self) -> Result<PlaybackSnapshot, CoreError> {
        let guard = self.lock_inner()?;
        let live_pos = if guard.status == PlaybackStatus::Playing
            && guard.stream_loaded_for_item_id == guard.current_queue_item_id
        {
            Some(self.audio.position_ms())
        } else {
            None
        };
        Ok(guard.build_snapshot(live_pos))
    }

    pub fn queue_snapshot(&self) -> Result<QueueUpdatedEvent, CoreError> {
        let guard = self.lock_inner()?;
        Ok(guard.build_queue_event())
    }

    /// Enqueues (or replaces queue with) a track and begins playback immediately.
    pub async fn play_track(
        self: &Arc<Self>,
        track_id: String,
        track_metadata: Option<UnifiedTrack>,
        replace_queue: bool,
    ) -> Result<String, CoreError> {
        let (queue_item_id, updated_queue) = enqueue_track_async(
            Arc::clone(&self.db),
            track_id,
            track_metadata,
            replace_queue,
        )
        .await?;

        let queue_event = {
            let mut guard = self.lock_inner()?;
            guard.queue = updated_queue;
            guard.current_queue_item_id = Some(queue_item_id.clone());
            guard.position_ms = 0;
            guard.stream_loaded_for_item_id = None;
            guard.build_queue_event()
        };

        self.event_sink.emit_queue_updated(&queue_event);
        self.start_loading_item(queue_item_id.clone(), 0, 0).await?;
        Ok(queue_item_id)
    }

    /// Selects and starts playing a specific item already in the queue by `queue_item_id` (`ASM-01`).
    pub async fn play_queue_item(self: &Arc<Self>, queue_item_id: String) -> Result<(), CoreError> {
        let exists = {
            let guard = self.lock_inner()?;
            guard
                .queue
                .iter()
                .any(|item| item.queue_item_id == queue_item_id)
        };
        if !exists {
            return Err(CoreError::NotFound(format!(
                "Queue item '{queue_item_id}' not found"
            )));
        }

        {
            let mut guard = self.lock_inner()?;
            guard.current_queue_item_id = Some(queue_item_id.clone());
            guard.position_ms = 0;
            guard.stream_loaded_for_item_id = None;
        }

        self.start_loading_item(queue_item_id, 0, 0).await
    }

    /// Replaces the entire queue with `tracks` and starts playing at `start_track_id` (or index 0).
    pub async fn replace_queue_and_play(
        self: &Arc<Self>,
        tracks: Vec<UnifiedTrack>,
        start_track_id: Option<&str>,
    ) -> Result<PlaybackSnapshot, CoreError> {
        if tracks.is_empty() {
            return Err(CoreError::Validation(
                "Playlist has no tracks to play".to_owned(),
            ));
        }

        let db = Arc::clone(&self.db);
        let start_id_owned = start_track_id.map(str::to_owned);
        let (target_queue_item_id, updated_queue) = tokio::task::spawn_blocking(move || {
            use crate::storage::repositories::queue::QueueRepository;
            use crate::storage::repositories::tracks::UpsertTrackInput;

            let tracks_repo = TracksRepository::new(&db);
            let queue_repo = QueueRepository::new(&db);
            let mut canonical_ids = Vec::with_capacity(tracks.len());
            for track in &tracks {
                let id = tracks_repo.upsert(&UpsertTrackInput {
                    provider: track.provider,
                    provider_track_id: track.provider_track_id.clone(),
                    title: track.title.clone(),
                    artist: track.artist.clone(),
                    album: track.album.clone(),
                    duration_ms: track.duration_ms,
                    artwork_url: track.artwork_url.clone(),
                    isrc_code: track.isrc_code.clone(),
                    is_preview: track.is_preview,
                })?;
                canonical_ids.push(id);
            }

            let created_item_ids = queue_repo.replace_queue(&canonical_ids)?;
            let ordered = queue_repo.list_ordered()?;

            let chosen = start_id_owned
                .as_deref()
                .and_then(|wanted| {
                    ordered
                        .iter()
                        .find(|item| {
                            item.track.track_id == wanted || item.track.provider_track_id == wanted
                        })
                        .map(|item| item.queue_item_id.clone())
                })
                .or_else(|| created_item_ids.into_iter().next())
                .ok_or_else(|| CoreError::Internal("Failed to create queue items".to_owned()))?;

            Ok::<_, CoreError>((chosen, ordered))
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        let queue_event = {
            let mut guard = self.lock_inner()?;
            guard.queue = updated_queue;
            guard.current_queue_item_id = Some(target_queue_item_id.clone());
            guard.position_ms = 0;
            guard.stream_loaded_for_item_id = None;
            guard.build_queue_event()
        };

        self.event_sink.emit_queue_updated(&queue_event);
        self.start_loading_item(target_queue_item_id, 0, 0).await?;
        self.snapshot()
    }

    /// Stops audio and resets in-memory playback & queue state cleanly (used during Factory Reset).
    pub fn reset_in_memory_state(&self) {
        self.load_generation.fetch_add(1, Ordering::AcqRel);
        let _ = self.audio.stop();
        self.audio.set_volume(80);
        self.audio.set_muted(false);

        let (snap, q_evt) = {
            let Ok(mut guard) = self.inner.lock() else {
                return;
            };
            guard.status = PlaybackStatus::Stopped;
            guard.queue.clear();
            guard.current_queue_item_id = None;
            guard.position_ms = 0;
            guard.volume_pct = 80;
            guard.is_muted = false;
            guard.shuffle_mode = false;
            guard.repeat_mode = RepeatMode::Off;
            guard.is_cross_matched = false;
            guard.stream_loaded_for_item_id = None;
            guard.listen_tracker.reset_for_track(None, 0);
            (guard.build_snapshot(Some(0)), guard.build_queue_event())
        };
        self.publish_snapshot(&snap);
        self.event_sink.emit_queue_updated(&q_evt);
    }

    /// Unified transport control handler (`FR-C01`).
    pub async fn control(
        self: &Arc<Self>,
        action: PlaybackAction,
        position_ms: Option<u64>,
        volume_pct: Option<u8>,
    ) -> Result<(), CoreError> {
        match action {
            PlaybackAction::Play => self.handle_play().await?,
            PlaybackAction::Pause => self.handle_pause().await?,
            PlaybackAction::Toggle => {
                let is_playing = self.lock_inner()?.status == PlaybackStatus::Playing;
                if is_playing {
                    self.handle_pause().await?;
                } else {
                    self.handle_play().await?;
                }
            }
            PlaybackAction::Next => self.advance_queue(false, 0).await?,
            PlaybackAction::Prev => self.handle_prev().await?,
            PlaybackAction::Seek => {
                let target_ms = position_ms.ok_or_else(|| {
                    CoreError::Validation("SEEK action requires position_ms".to_owned())
                })?;
                self.handle_seek(target_ms).await?;
            }
            PlaybackAction::Volume => {
                let vol = volume_pct.ok_or_else(|| {
                    CoreError::Validation("VOLUME action requires volume_pct".to_owned())
                })?;
                if vol > 100 {
                    return Err(CoreError::Validation(format!(
                        "volume_pct must be 0..=100, got {vol}"
                    )));
                }
                self.audio.set_volume(vol);
                {
                    let mut guard = self.lock_inner()?;
                    guard.volume_pct = vol;
                    if vol > 0 && guard.is_muted {
                        guard.is_muted = false;
                        self.audio.set_muted(false);
                    }
                }
                self.broadcast_state_and_flush().await?;
            }
            PlaybackAction::MuteToggle => {
                let next_muted = {
                    let mut guard = self.lock_inner()?;
                    guard.is_muted = !guard.is_muted;
                    guard.is_muted
                };
                self.audio.set_muted(next_muted);
                self.broadcast_state_and_flush().await?;
            }
            PlaybackAction::ShuffleToggle => {
                {
                    let mut guard = self.lock_inner()?;
                    guard.shuffle_mode = !guard.shuffle_mode;
                }
                self.broadcast_state_and_flush().await?;
            }
            PlaybackAction::RepeatCycle => {
                {
                    let mut guard = self.lock_inner()?;
                    guard.repeat_mode = match guard.repeat_mode {
                        RepeatMode::Off => RepeatMode::All,
                        RepeatMode::All => RepeatMode::One,
                        RepeatMode::One => RepeatMode::Off,
                    };
                }
                self.broadcast_state_and_flush().await?;
            }
        }
        Ok(())
    }

    pub async fn reorder_queue(&self, from_index: u32, to_index: u32) -> Result<(), CoreError> {
        let updated = reorder_queue_async(Arc::clone(&self.db), from_index, to_index).await?;
        let evt = {
            let mut guard = self.lock_inner()?;
            guard.queue = updated;
            guard.build_queue_event()
        };
        self.event_sink.emit_queue_updated(&evt);
        Ok(())
    }

    pub async fn remove_queue_item(
        self: &Arc<Self>,
        queue_item_id: String,
    ) -> Result<(), CoreError> {
        let was_current = {
            let guard = self.lock_inner()?;
            guard.current_queue_item_id.as_deref() == Some(queue_item_id.as_str())
        };

        let (_removed, updated) =
            remove_queue_item_async(Arc::clone(&self.db), queue_item_id).await?;

        let (evt, snapshot_opt) = {
            let mut guard = self.lock_inner()?;
            guard.queue = updated;
            if was_current {
                self.load_generation.fetch_add(1, Ordering::AcqRel);
                let _ = self.audio.stop();
                guard.current_queue_item_id = None;
                guard.stream_loaded_for_item_id = None;
                guard.position_ms = 0;
                guard.status = PlaybackStatus::Stopped;
                (guard.build_queue_event(), Some(guard.build_snapshot(None)))
            } else {
                (guard.build_queue_event(), None)
            }
        };

        self.event_sink.emit_queue_updated(&evt);
        if let Some(snap) = snapshot_opt {
            self.publish_snapshot(&snap);
            self.flush_current_state_async().await?;
        }
        Ok(())
    }

    /// Synchronously persists exact final playback session state during graceful shutdown (`FR-E01`).
    pub fn shutdown_flush(&self) {
        self.load_generation.fetch_add(1, Ordering::AcqRel);
        let _ = self.audio.pause();
        if let Ok(guard) = self.inner.lock() {
            let final_pos = if guard.stream_loaded_for_item_id == guard.current_queue_item_id {
                self.audio.position_ms()
            } else {
                guard.position_ms
            };
            if let Err(err) = flush_state_sync(
                &self.db,
                guard.current_queue_item_id.clone(),
                final_pos,
                guard.volume_pct,
                guard.is_muted,
                guard.shuffle_mode,
                guard.repeat_mode,
            ) {
                warn!(error = %err, "Failed to flush playback_state on shutdown");
            }
        }
    }

    async fn handle_play(self: &Arc<Self>) -> Result<(), CoreError> {
        let (target_to_load, resume_pos_ms, already_loaded) = {
            let guard = self.lock_inner()?;
            let current_id = guard
                .current_queue_item_id
                .clone()
                .or_else(|| guard.queue.first().map(|i| i.queue_item_id.clone()));
            let loaded = current_id.is_some() && guard.stream_loaded_for_item_id == current_id;
            (current_id, guard.position_ms, loaded)
        };

        let Some(item_id) = target_to_load else {
            return Ok(());
        };

        if already_loaded {
            self.audio.play()?;
            let snap = {
                let mut guard = self.lock_inner()?;
                guard.status = PlaybackStatus::Playing;
                guard.build_snapshot(Some(self.audio.position_ms()))
            };
            self.publish_snapshot(&snap);
            Ok(())
        } else {
            {
                let mut guard = self.lock_inner()?;
                guard.current_queue_item_id = Some(item_id.clone());
            }
            self.start_loading_item(item_id, resume_pos_ms, 0).await
        }
    }

    async fn handle_pause(&self) -> Result<(), CoreError> {
        self.audio.pause()?;
        let live_pos = self.audio.position_ms();
        let snap = {
            let mut guard = self.lock_inner()?;
            if guard.stream_loaded_for_item_id == guard.current_queue_item_id {
                guard.position_ms = live_pos;
            }
            if guard.current_queue_item_id.is_some() {
                guard.status = PlaybackStatus::Paused;
            }
            guard.last_position_persist = Some(Instant::now());
            guard.build_snapshot(None)
        };
        self.publish_snapshot(&snap);
        self.flush_current_state_async().await
    }

    async fn handle_seek(&self, target_ms: u64) -> Result<(), CoreError> {
        let is_loaded = {
            let guard = self.lock_inner()?;
            guard.stream_loaded_for_item_id.is_some()
                && guard.stream_loaded_for_item_id == guard.current_queue_item_id
        };
        if is_loaded {
            self.audio.seek(target_ms)?;
        }
        let snap = {
            let mut guard = self.lock_inner()?;
            guard.position_ms = target_ms;
            guard.last_position_persist = Some(Instant::now());
            guard.build_snapshot(Some(target_ms))
        };
        self.publish_snapshot(&snap);
        self.flush_current_state_async().await
    }

    async fn handle_prev(self: &Arc<Self>) -> Result<(), CoreError> {
        let nav = {
            let guard = self.lock_inner()?;
            let pos = if guard.stream_loaded_for_item_id == guard.current_queue_item_id {
                self.audio.position_ms()
            } else {
                guard.position_ms
            };
            resolve_prev_navigation(
                guard.current_index(),
                guard.queue.len(),
                pos,
                guard.repeat_mode,
            )
        };

        match nav {
            PrevNavigation::NoOp => Ok(()),
            PrevNavigation::RestartCurrent => self.handle_seek(0).await,
            PrevNavigation::GoToIndex(idx) => {
                let item_id = {
                    let mut guard = self.lock_inner()?;
                    let Some(item) = guard.queue.get(idx) else {
                        return Ok(());
                    };
                    let id = item.queue_item_id.clone();
                    guard.current_queue_item_id = Some(id.clone());
                    guard.position_ms = 0;
                    guard.stream_loaded_for_item_id = None;
                    id
                };
                self.start_loading_item(item_id, 0, 0).await
            }
        }
    }

    async fn handle_audio_error(self: &Arc<Self>, err: String) {
        if is_unsupported_codec_or_probe_message(&err) {
            let candidate = self.lock_inner().ok().and_then(|guard| {
                if guard.is_cross_matched {
                    return None;
                }
                let q_id = guard.current_queue_item_id.clone()?;
                let item = guard.queue.iter().find(|i| i.queue_item_id == q_id)?;
                if item.track.provider == ProviderKind::Sc {
                    Some((q_id, item.track.clone()))
                } else {
                    None
                }
            });

            if let Some((queue_item_id, track)) = candidate {
                let generation = self.load_generation.load(Ordering::Acquire);
                if let Some(Ok(())) = self
                    .try_soundcloud_crossmatch_fallback(generation, &queue_item_id, &track, 0)
                    .await
                {
                    return;
                }
            }
        }

        self.emit_toast(format!("Playback error: {err}"), EventSeverity::Error);
    }

    async fn handle_track_ended(self: &Arc<Self>) -> Result<(), CoreError> {
        let should_advance = {
            let guard = self.lock_inner()?;
            guard.status == PlaybackStatus::Playing && guard.stream_loaded_for_item_id.is_some()
        };
        if !should_advance {
            return Ok(());
        }
        self.advance_queue(true, 0).await
    }

    async fn advance_queue(
        self: &Arc<Self>,
        is_auto_advance: bool,
        consecutive_failures: usize,
    ) -> Result<(), CoreError> {
        let next_item_id = {
            let mut guard = self.lock_inner()?;
            let seed = guard.shuffle_counter;
            guard.shuffle_counter = guard.shuffle_counter.wrapping_add(1);
            let next_idx = resolve_next_index(
                guard.current_index(),
                guard.queue.len(),
                guard.repeat_mode,
                guard.shuffle_mode,
                seed,
                is_auto_advance,
            );
            match next_idx.and_then(|idx| guard.queue.get(idx)) {
                Some(item) => {
                    let id = item.queue_item_id.clone();
                    guard.current_queue_item_id = Some(id.clone());
                    guard.position_ms = 0;
                    guard.stream_loaded_for_item_id = None;
                    Some(id)
                }
                None => {
                    // ASM-03: Clean stop at end of queue when RepeatMode::Off
                    let _ = self.audio.stop();
                    guard.status = PlaybackStatus::Stopped;
                    guard.position_ms = 0;
                    guard.stream_loaded_for_item_id = None;
                    None
                }
            }
        };

        if let Some(item_id) = next_item_id {
            self.start_loading_item(item_id, 0, consecutive_failures)
                .await
        } else {
            self.broadcast_state_and_flush().await
        }
    }

    async fn start_loading_item(
        self: &Arc<Self>,
        queue_item_id: String,
        start_position_ms: u64,
        consecutive_failures: usize,
    ) -> Result<(), CoreError> {
        let generation = self.load_generation.fetch_add(1, Ordering::AcqRel) + 1;

        let (track, queue_len, buffering_snap) = {
            let mut guard = self.lock_inner()?;
            let Some(item) = guard
                .queue
                .iter()
                .find(|i| i.queue_item_id == queue_item_id)
                .cloned()
            else {
                return Err(CoreError::NotFound(format!(
                    "Queue item '{queue_item_id}' not found"
                )));
            };
            guard.current_queue_item_id = Some(queue_item_id.clone());
            guard.status = PlaybackStatus::Buffering;
            guard.position_ms = start_position_ms;
            guard.is_cross_matched = item.resolved_provider.is_some();
            guard
                .listen_tracker
                .reset_for_track(Some(item.track.track_id.clone()), item.track.duration_ms);
            (
                item.track,
                guard.queue.len(),
                guard.build_snapshot(Some(start_position_ms)),
            )
        };

        self.publish_snapshot(&buffering_snap);
        self.flush_current_state_async().await?;

        // Spawn async resolution so rapid Next/Prev clicks never block the UI command handler.
        let orch = Arc::clone(self);
        tokio::spawn(async move {
            orch.load_stream_with_backoff(
                generation,
                queue_item_id,
                track,
                start_position_ms,
                consecutive_failures,
                queue_len,
            )
            .await;
        });

        Ok(())
    }

    async fn load_stream_with_backoff(
        self: Arc<Self>,
        mut generation: u64,
        mut queue_item_id: String,
        mut track: UnifiedTrack,
        mut start_position_ms: u64,
        mut consecutive_failures: usize,
        mut queue_len: usize,
    ) {
        loop {
            if self.is_stale_generation(generation) || self.cancel.is_cancelled() {
                return;
            }

            let Some(provider) = self.providers.get(track.provider) else {
                let err =
                    CoreError::Provider(format!("Provider {:?} is not registered", track.provider));
                match self
                    .recover_after_load_failure(
                        generation,
                        &track,
                        err,
                        consecutive_failures,
                        queue_len,
                    )
                    .await
                {
                    Some((next_gen, next_id, next_track, next_qlen)) => {
                        generation = next_gen;
                        queue_item_id = next_id;
                        track = next_track;
                        start_position_ms = 0;
                        consecutive_failures += 1;
                        queue_len = next_qlen;
                        continue;
                    }
                    None => return,
                }
            };

            let mut last_err: Option<CoreError> = None;
            let max_attempts = self.retry_delays.len() + 1;

            for attempt in 0..max_attempts {
                if self.is_stale_generation(generation) || self.cancel.is_cancelled() {
                    return;
                }

                let resolve_res = self.resolve_audio_for_track(&provider, &track).await;
                match resolve_res {
                    Ok(resolved) => {
                        if self.is_stale_generation(generation) || self.cancel.is_cancelled() {
                            return;
                        }
                        if let Err(err) = self
                            .open_and_play_resolved(
                                generation,
                                &queue_item_id,
                                &track,
                                resolved,
                                start_position_ms,
                            )
                            .await
                        {
                            if track.provider == ProviderKind::Sc
                                && is_unsupported_codec_or_probe_error(&err)
                            {
                                if let Some(Ok(())) = self
                                    .try_soundcloud_crossmatch_fallback(
                                        generation,
                                        &queue_item_id,
                                        &track,
                                        start_position_ms,
                                    )
                                    .await
                                {
                                    return;
                                }
                            }
                            last_err = Some(err);
                        } else {
                            return;
                        }
                    }
                    Err(err) => {
                        warn!(
                            attempt = attempt + 1,
                            max_attempts,
                            track = %track.title,
                            error = %err,
                            "Stream resolution attempt failed"
                        );
                        if track.provider == ProviderKind::Sc && attempt == 0 {
                            if let Some(Ok(())) = self
                                .try_soundcloud_crossmatch_fallback(
                                    generation,
                                    &queue_item_id,
                                    &track,
                                    start_position_ms,
                                )
                                .await
                            {
                                return;
                            }
                        }
                        last_err = Some(err);
                    }
                }

                if let Some(delay) = self.retry_delays.get(attempt).copied() {
                    tokio::select! {
                        _ = self.cancel.cancelled() => return,
                        _ = tokio::time::sleep(delay) => {}
                    }
                }
            }

            let Some(err) = last_err else {
                return;
            };

            match self
                .recover_after_load_failure(
                    generation,
                    &track,
                    err,
                    consecutive_failures,
                    queue_len,
                )
                .await
            {
                Some((next_gen, next_id, next_track, next_qlen)) => {
                    generation = next_gen;
                    queue_item_id = next_id;
                    track = next_track;
                    start_position_ms = 0;
                    consecutive_failures += 1;
                    queue_len = next_qlen;
                }
                None => return,
            }
        }
    }

    /// Automatically routes a failed or unsupported (ADTS/Opus/404) SoundCloud track
    /// through `CrossMatcher` -> YouTube Music while preserving original SoundCloud metadata.
    async fn try_soundcloud_crossmatch_fallback(
        &self,
        generation: u64,
        queue_item_id: &str,
        track: &UnifiedTrack,
        start_position_ms: u64,
    ) -> Option<Result<(), CoreError>> {
        let matcher = self.cross_matcher.lock().ok().and_then(|g| g.clone())?;
        let outcome = match matcher.resolve_target_track(track).await {
            Ok(outcome) => outcome,
            Err(err) => {
                warn!(
                    track = %track.title,
                    error = %err,
                    "SoundCloud CrossMatcher fallback found no YTM match"
                );
                return Some(Err(err));
            }
        };

        let target_provider = matcher.target_provider();
        let stream = match target_provider
            .resolve_stream(&outcome.target_track.provider_track_id)
            .await
        {
            Ok(stream) => stream,
            Err(err) => {
                warn!(
                    track = %track.title,
                    error = %err,
                    "SoundCloud CrossMatcher YTM target stream resolution failed"
                );
                return Some(Err(err));
            }
        };

        let fallback_audio = ResolvedPlaybackAudio::Encoded {
            stream,
            active_audio_source: target_provider.provider_id(),
            is_cross_matched: true,
        };

        match self
            .open_and_play_resolved(
                generation,
                queue_item_id,
                track,
                fallback_audio,
                start_position_ms,
            )
            .await
        {
            Ok(()) => {
                tracing::info!(
                    track = %track.title,
                    matched_ytm = %outcome.target_track.title,
                    "SoundCloud track fell back to CrossMatcher -> YTM"
                );
                Some(Ok(()))
            }
            Err(err) => Some(Err(err)),
        }
    }

    async fn resolve_audio_for_track(
        &self,
        provider: &Arc<dyn crate::providers::traits::MusicProvider>,
        track: &UnifiedTrack,
    ) -> Result<ResolvedPlaybackAudio, CoreError> {
        // ASM-06: Optional SoundCloud Go+ 30s preview auto-crossmatch to YouTube Music
        if track.provider == ProviderKind::Sc && track.is_preview {
            let db = Arc::clone(&self.db);
            let auto_cm = tokio::task::spawn_blocking(move || {
                SettingsRepository::new(&db)
                    .get_by_key(SC_PREVIEW_CROSSMATCH_SETTING_KEY)
                    .ok()
                    .flatten()
                    .map(|s| s.value.eq_ignore_ascii_case("true"))
                    .unwrap_or(false)
            })
            .await
            .unwrap_or(false);

            if auto_cm {
                let maybe_matcher = self.cross_matcher.lock().ok().and_then(|g| g.clone());
                if let Some(matcher) = maybe_matcher {
                    match matcher.resolve_target_track(track).await {
                        Ok(outcome) => {
                            let target_provider = matcher.target_provider();
                            if let Ok(stream) = target_provider
                                .resolve_stream(&outcome.target_track.provider_track_id)
                                .await
                            {
                                debug!(
                                    track = %track.title,
                                    "ASM-06: Cross-matched SoundCloud Go+ preview to YTM"
                                );
                                return Ok(ResolvedPlaybackAudio::Encoded {
                                    stream,
                                    active_audio_source: target_provider.provider_id(),
                                    is_cross_matched: true,
                                });
                            }
                        }
                        Err(err) => {
                            warn!(
                                track = %track.title,
                                error = %err,
                                "ASM-06 SoundCloud preview cross-match failed; playing native preview"
                            );
                        }
                    }
                }
            }
        }

        provider.resolve_playback_audio(track).await
    }

    async fn open_and_play_resolved(
        &self,
        generation: u64,
        queue_item_id: &str,
        track: &UnifiedTrack,
        resolved: ResolvedPlaybackAudio,
        start_position_ms: u64,
    ) -> Result<(), CoreError> {
        let (is_cross_matched, resolved_duration_ms) = match resolved {
            ResolvedPlaybackAudio::Encoded {
                stream,
                is_cross_matched,
                ..
            } => {
                let client = self.http_client.clone();
                let handle = tokio::runtime::Handle::current();
                let stream_clone = stream.clone();

                let source = tokio::task::spawn_blocking(move || {
                    open_resolved_stream_source(client, handle, &stream_clone)
                })
                .await
                .map_err(|err| {
                    CoreError::Internal(format!("spawn_blocking open stream failed: {err}"))
                })??;

                if self.is_stale_generation(generation) || self.cancel.is_cancelled() {
                    return Ok(());
                }

                let stream_dur = stream.duration_ms.filter(|&d| d > 0);
                let duration_ms = stream_dur.or(if track.duration_ms > 0 {
                    Some(track.duration_ms)
                } else {
                    None
                });
                self.audio
                    .load_encoded(source, stream.hint_ext, duration_ms, true)?;

                if start_position_ms > 0 {
                    let _ = self.audio.seek(start_position_ms);
                }
                (is_cross_matched, stream_dur)
            }
            ResolvedPlaybackAudio::RawPcm {
                input,
                is_cross_matched,
                ..
            } => {
                if self.is_stale_generation(generation) || self.cancel.is_cancelled() {
                    return Ok(());
                }
                let stream_dur = match input {
                    AudioSourceInput::RawPcm {
                        receiver,
                        sample_rate,
                        channels,
                        duration_ms,
                    } => {
                        let dur = duration_ms.filter(|&d| d > 0);
                        self.audio.load_raw_pcm(
                            receiver,
                            sample_rate,
                            channels,
                            dur.or(if track.duration_ms > 0 {
                                Some(track.duration_ms)
                            } else {
                                None
                            }),
                            true,
                        )?;
                        dur
                    }
                    AudioSourceInput::Encoded {
                        reader,
                        hint_ext,
                        duration_ms,
                    } => {
                        let dur = duration_ms.filter(|&d| d > 0);
                        self.audio.load_encoded(
                            reader,
                            hint_ext,
                            dur.or(if track.duration_ms > 0 {
                                Some(track.duration_ms)
                            } else {
                                None
                            }),
                            true,
                        )?;
                        dur
                    }
                };
                (is_cross_matched, stream_dur)
            }
        };

        let snap = {
            let mut guard = self.lock_inner()?;
            if let Some(dur) = resolved_duration_ms {
                if let Some(item) = guard
                    .queue
                    .iter_mut()
                    .find(|i| i.queue_item_id == queue_item_id)
                {
                    if item.track.duration_ms == 0 {
                        item.track.duration_ms = dur;
                    }
                }
            }
            guard.status = PlaybackStatus::Playing;
            guard.stream_loaded_for_item_id = Some(queue_item_id.to_owned());
            guard.position_ms = start_position_ms;
            guard.is_cross_matched = is_cross_matched;
            guard.last_position_persist = Some(Instant::now());
            guard.build_snapshot(Some(start_position_ms))
        };
        self.publish_snapshot(&snap);

        // Background dominant color hydration (FR-B04) without blocking audio start.
        if let Some(art_url) = track.artwork_url.clone() {
            let client = self.http_client.clone();
            let db = Arc::clone(&self.db);
            let track_id = track.track_id.clone();
            tokio::spawn(async move {
                if let Ok(hex) = fetch_dominant_color_hex(&client, &art_url).await {
                    let _ = tokio::task::spawn_blocking(move || {
                        let _ = TracksRepository::new(&db)
                            .update_dominant_color_hex(&track_id, Some(&hex));
                    })
                    .await;
                }
            });
        }

        Ok(())
    }

    async fn recover_after_load_failure(
        &self,
        generation: u64,
        track: &UnifiedTrack,
        err: CoreError,
        consecutive_failures: usize,
        queue_len: usize,
    ) -> Option<(u64, String, UnifiedTrack, usize)> {
        if self.is_stale_generation(generation) || self.cancel.is_cancelled() {
            return None;
        }

        self.emit_toast(
            format!("Unable to play '{}': {err}", track.title),
            EventSeverity::Error,
        );

        let next_failures = consecutive_failures + 1;
        if queue_len > 1 && next_failures < queue_len {
            debug!(
                next_failures,
                queue_len, "Skipping failed track to next queue item"
            );
            let next_generation = self.load_generation.fetch_add(1, Ordering::AcqRel) + 1;
            let next_prepared = {
                let Ok(mut guard) = self.inner.lock() else {
                    return None;
                };
                let seed = guard.shuffle_counter;
                guard.shuffle_counter = guard.shuffle_counter.wrapping_add(1);
                let next_idx = resolve_next_index(
                    guard.current_index(),
                    guard.queue.len(),
                    guard.repeat_mode,
                    guard.shuffle_mode,
                    seed,
                    true,
                );
                if let Some(item) = next_idx.and_then(|idx| guard.queue.get(idx)).cloned() {
                    guard.current_queue_item_id = Some(item.queue_item_id.clone());
                    guard.status = PlaybackStatus::Buffering;
                    guard.position_ms = 0;
                    guard.stream_loaded_for_item_id = None;
                    guard.is_cross_matched = item.resolved_provider.is_some();
                    guard
                        .listen_tracker
                        .reset_for_track(Some(item.track.track_id.clone()), item.track.duration_ms);
                    let snap = guard.build_snapshot(Some(0));
                    Some((
                        next_generation,
                        item.queue_item_id,
                        item.track,
                        guard.queue.len(),
                        snap,
                    ))
                } else {
                    let _ = self.audio.stop();
                    guard.status = PlaybackStatus::Stopped;
                    guard.position_ms = 0;
                    guard.stream_loaded_for_item_id = None;
                    None
                }
            };

            if let Some((gen, id, next_track, qlen, snap)) = next_prepared {
                self.publish_snapshot(&snap);
                let _ = self.flush_current_state_async().await;
                return Some((gen, id, next_track, qlen));
            }
        }

        let snap = {
            if let Ok(mut guard) = self.inner.lock() {
                guard.status = PlaybackStatus::Stopped;
                guard.stream_loaded_for_item_id = None;
                Some(guard.build_snapshot(None))
            } else {
                None
            }
        };
        if let Some(s) = snap {
            self.publish_snapshot(&s);
        }
        None
    }

    async fn on_tick(&self) {
        let (snap_to_emit, history_to_record, pos_to_persist) = {
            let Ok(mut guard) = self.inner.lock() else {
                return;
            };
            if guard.status != PlaybackStatus::Playing
                || guard.stream_loaded_for_item_id != guard.current_queue_item_id
            {
                return;
            }

            let audio_snap = self.audio.snapshot();
            let live_pos = audio_snap.position_ms;
            guard.position_ms = live_pos;

            // Propagate decoder-probed duration when initial playlist metadata had 0ms
            if let Some(probed_dur) = audio_snap.duration_ms.filter(|&d| d > 0) {
                if let Some(active_id) = guard.current_queue_item_id.clone() {
                    if let Some(item) = guard
                        .queue
                        .iter_mut()
                        .find(|i| i.queue_item_id == active_id)
                    {
                        if item.track.duration_ms == 0 {
                            item.track.duration_ms = probed_dur;
                        }
                    }
                }
            }

            let history_hit = guard.listen_tracker.advance(TICK_INTERVAL_MS);
            let now = Instant::now();
            let persist_pos = if should_flush_position(guard.last_position_persist, now) {
                guard.last_position_persist = Some(now);
                Some(live_pos)
            } else {
                None
            };

            (
                Some(guard.build_snapshot(Some(live_pos))),
                history_hit,
                persist_pos,
            )
        };

        if let Some(snap) = snap_to_emit {
            self.publish_snapshot(&snap);
        }
        if let Some((track_id, listened_ms)) = history_to_record {
            if let Err(err) =
                record_play_history_async(Arc::clone(&self.db), track_id, listened_ms).await
            {
                warn!(error = %err, "Failed to record play_history entry");
            }
        }
        if let Some(pos_ms) = pos_to_persist {
            if let Err(err) = update_position_async(Arc::clone(&self.db), pos_ms).await {
                warn!(error = %err, "Failed to persist throttled playback position");
            }
        }
    }

    async fn broadcast_state_and_flush(&self) -> Result<(), CoreError> {
        let snap = self.snapshot()?;
        self.publish_snapshot(&snap);
        self.flush_current_state_async().await
    }

    async fn flush_current_state_async(&self) -> Result<(), CoreError> {
        let (item_id, pos, vol, muted, shuffle, repeat) = {
            let guard = self.lock_inner()?;
            (
                guard.current_queue_item_id.clone(),
                guard.position_ms,
                guard.volume_pct,
                guard.is_muted,
                guard.shuffle_mode,
                guard.repeat_mode,
            )
        };
        flush_state_async(
            Arc::clone(&self.db),
            item_id,
            pos,
            vol,
            muted,
            shuffle,
            repeat,
        )
        .await
    }

    fn publish_snapshot(&self, snapshot: &PlaybackSnapshot) {
        self.event_sink.emit_playback_state(snapshot);
        let _ = self.snapshot_tx.send(snapshot.clone());
    }

    fn emit_toast(&self, message: String, severity: EventSeverity) {
        self.event_sink.emit_system_event(&IslandSystemEvent {
            kind: SystemEventType::SplitPillToast,
            message: Some(message),
            severity: Some(severity),
        });
    }

    fn is_stale_generation(&self, generation: u64) -> bool {
        self.load_generation.load(Ordering::Acquire) != generation
    }

    fn lock_inner(&self) -> Result<std::sync::MutexGuard<'_, OrchestratorInner>, CoreError> {
        self.inner.lock().map_err(|err| {
            CoreError::Internal(format!("PlaybackOrchestrator lock poisoned: {err}"))
        })
    }
}

fn is_unsupported_codec_or_probe_message(msg: &str) -> bool {
    let lower = msg.to_ascii_lowercase();
    lower.contains("adts")
        || lower.contains("failed to probe audio container")
        || lower.contains("unsupported")
        || lower.contains("codec")
}

fn is_unsupported_codec_or_probe_error(err: &CoreError) -> bool {
    is_unsupported_codec_or_probe_message(&err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::decoder::test_helpers::generate_wav_bytes;
    use crate::core::{ProviderKind, UnifiedPlaylist};
    use crate::providers::traits::{
        MusicProvider, ProviderHealth, ResolvedStream, StreamResolverKind, StreamTransport,
    };
    use crate::storage::repositories::playback_state::{
        PlaybackStateRepository, UpdatePlaybackStateInput,
    };
    use crate::storage::repositories::queue::QueueRepository;
    use crate::storage::repositories::tracks::UpsertTrackInput;
    use async_trait::async_trait;
    use std::sync::atomic::AtomicUsize;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Default)]
    struct MockEventSink {
        states: Mutex<Vec<PlaybackSnapshot>>,
        queues: Mutex<Vec<QueueUpdatedEvent>>,
        system_events: Mutex<Vec<IslandSystemEvent>>,
    }

    impl PlaybackEventSink for MockEventSink {
        fn emit_playback_state(&self, snapshot: &PlaybackSnapshot) {
            if let Ok(mut g) = self.states.lock() {
                g.push(snapshot.clone());
            }
        }
        fn emit_queue_updated(&self, event: &QueueUpdatedEvent) {
            if let Ok(mut g) = self.queues.lock() {
                g.push(event.clone());
            }
        }
        fn emit_system_event(&self, event: &IslandSystemEvent) {
            if let Ok(mut g) = self.system_events.lock() {
                g.push(event.clone());
            }
        }
    }

    struct LocalWavProvider {
        kind: ProviderKind,
        stream_url: String,
    }

    #[async_trait]
    impl MusicProvider for LocalWavProvider {
        fn provider_id(&self) -> ProviderKind {
            self.kind
        }
        async fn search(&self, _q: &str, _l: usize) -> Result<Vec<UnifiedTrack>, CoreError> {
            Ok(Vec::new())
        }
        async fn resolve_stream(&self, _id: &str) -> Result<ResolvedStream, CoreError> {
            Ok(ResolvedStream {
                url: self.stream_url.clone(),
                hint_ext: Some("wav".into()),
                headers: Vec::new(),
                duration_ms: Some(300),
                is_preview_only: false,
                transport: StreamTransport::Progressive,
                resolved_via: StreamResolverKind::Native,
            })
        }
        async fn get_user_playlists(&self) -> Result<Vec<UnifiedPlaylist>, CoreError> {
            Ok(Vec::new())
        }
        async fn health_check(&self) -> ProviderHealth {
            ProviderHealth {
                provider: self.kind,
                healthy: true,
                detail: "mock".into(),
            }
        }
    }

    struct FailingProvider {
        kind: ProviderKind,
        attempts: Arc<AtomicUsize>,
    }

    #[async_trait]
    impl MusicProvider for FailingProvider {
        fn provider_id(&self) -> ProviderKind {
            self.kind
        }
        async fn search(&self, _q: &str, _l: usize) -> Result<Vec<UnifiedTrack>, CoreError> {
            Ok(Vec::new())
        }
        async fn resolve_stream(&self, _id: &str) -> Result<ResolvedStream, CoreError> {
            self.attempts.fetch_add(1, Ordering::Relaxed);
            Err(CoreError::Network("simulated 503".into()))
        }
        async fn get_user_playlists(&self) -> Result<Vec<UnifiedPlaylist>, CoreError> {
            Ok(Vec::new())
        }
        async fn health_check(&self) -> ProviderHealth {
            ProviderHealth {
                provider: self.kind,
                healthy: false,
                detail: "failing".into(),
            }
        }
    }

    async fn spawn_local_wav_server(wav_bytes: Vec<u8>) -> (String, tokio::task::JoinHandle<()>) {
        let data = Arc::new(wav_bytes);
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind local wav server");
        let addr = listener.local_addr().expect("addr");
        let task = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let buf = Arc::clone(&data);
                tokio::spawn(async move {
                    let mut req = [0u8; 1024];
                    let _ = socket.read(&mut req).await;
                    let total = buf.len();
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: {total}\r\nConnection: close\r\n\r\n"
                    );
                    let _ = socket.write_all(hdr.as_bytes()).await;
                    let _ = socket.write_all(&buf).await;
                });
            }
        });
        (format!("http://{addr}/test.wav"), task)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn hydrates_saved_session_in_paused_status_with_asm01_pointer() {
        let db = Arc::new(Database::open_in_memory().expect("open db"));
        let tracks_repo = TracksRepository::new(&db);
        let t1 = tracks_repo
            .upsert(&UpsertTrackInput {
                provider: ProviderKind::Ytm,
                provider_track_id: "yt1".into(),
                title: "Track One".into(),
                artist: "Artist A".into(),
                album: None,
                duration_ms: 180_000,
                artwork_url: None,
                isrc_code: None,
                is_preview: false,
            })
            .expect("t1");
        let t2 = tracks_repo
            .upsert(&UpsertTrackInput {
                provider: ProviderKind::Sc,
                provider_track_id: "sc2".into(),
                title: "Track Two".into(),
                artist: "Artist B".into(),
                album: None,
                duration_ms: 210_000,
                artwork_url: None,
                isrc_code: None,
                is_preview: true,
            })
            .expect("t2");

        let queue_ids = QueueRepository::new(&db)
            .replace_queue(&[t1, t2])
            .expect("replace queue");
        PlaybackStateRepository::new(&db)
            .update(&UpdatePlaybackStateInput {
                current_queue_item_id: Some(queue_ids[1].clone()),
                position_ms: 42_000,
                volume_pct: 64,
                is_muted: false,
                shuffle_mode: true,
                repeat_mode: RepeatMode::All,
            })
            .expect("save state");

        let cancel = CancellationToken::new();
        let audio =
            Arc::new(AudioEngine::new_headless(48_000, cancel.clone(), None).expect("audio"));
        let sink = Arc::new(MockEventSink::default());
        let orch = PlaybackOrchestrator::new(
            audio,
            Arc::new(ProviderRegistry::new()),
            db,
            Client::new(),
            sink,
            cancel.clone(),
        )
        .expect("create orchestrator");

        let snap = orch.snapshot().expect("snapshot");
        assert_eq!(snap.status, PlaybackStatus::Paused);
        assert_eq!(
            snap.current_queue_item_id.as_deref(),
            Some(queue_ids[1].as_str())
        );
        assert_eq!(snap.position_ms, 42_000);
        assert_eq!(snap.volume_pct, 64);
        assert!(snap.shuffle_mode);
        assert_eq!(snap.repeat_mode, RepeatMode::All);
        assert_eq!(
            snap.current_track.as_ref().map(|t| t.provider),
            Some(ProviderKind::Sc)
        );

        cancel.cancel();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn advances_cross_platform_queue_ytm_to_sc_on_track_ended() {
        let (wav_url, server_task) =
            spawn_local_wav_server(generate_wav_bytes(44_100, 0.25, 440.0)).await;

        let db = Arc::new(Database::open_in_memory().expect("open db"));
        let cancel = CancellationToken::new();
        let (evt_tx, evt_rx) = std::sync::mpsc::channel();
        let audio = Arc::new(
            AudioEngine::new_headless(48_000, cancel.clone(), Some(evt_tx)).expect("audio"),
        );

        let mut registry = ProviderRegistry::new();
        registry.register(Arc::new(LocalWavProvider {
            kind: ProviderKind::Ytm,
            stream_url: wav_url.clone(),
        }));
        registry.register(Arc::new(LocalWavProvider {
            kind: ProviderKind::Sc,
            stream_url: wav_url,
        }));

        let sink = Arc::new(MockEventSink::default());
        let orch = PlaybackOrchestrator::new(
            audio,
            Arc::new(registry),
            Arc::clone(&db),
            Client::new(),
            sink.clone(),
            cancel.clone(),
        )
        .expect("create orchestrator");
        orch.start_background_loops(evt_rx, tokio::runtime::Handle::current());

        let t1 = UnifiedTrack {
            track_id: "ytm:1".into(),
            provider: ProviderKind::Ytm,
            provider_track_id: "1".into(),
            title: "YTM Track".into(),
            artist: "YTM Artist".into(),
            album: None,
            duration_ms: 250,
            artwork_url: None,
            isrc_code: None,
            is_preview: false,
            is_liked: false,
        };
        let t2 = UnifiedTrack {
            track_id: "sc:2".into(),
            provider: ProviderKind::Sc,
            provider_track_id: "2".into(),
            title: "SC Track".into(),
            artist: "SC Artist".into(),
            album: None,
            duration_ms: 250,
            artwork_url: None,
            isrc_code: None,
            is_preview: false,
            is_liked: false,
        };

        // Enqueue both tracks (t1 replaces queue, then append t2 via DB before starting or play_track)
        let q1 = orch
            .play_track(t1.track_id.clone(), Some(t1), true)
            .await
            .expect("play t1");
        let (_q2_id, updated_q) =
            enqueue_track_async(Arc::clone(&db), t2.track_id.clone(), Some(t2), false)
                .await
                .expect("append t2");
        let q2 = updated_q[1].queue_item_id.clone();
        {
            let mut guard = orch.lock_inner().expect("lock");
            guard.queue = updated_q;
        }

        // Wait for YTM Track 1 to finish and automatically advance to SoundCloud Track 2
        let mut transitioned_to_sc = false;
        for _ in 0..40 {
            tokio::time::sleep(Duration::from_millis(75)).await;
            let snap = orch.snapshot().expect("snap");
            if snap.current_queue_item_id.as_deref() == Some(q2.as_str()) {
                assert_ne!(q1, q2);
                assert_eq!(
                    snap.current_track.as_ref().map(|t| t.provider),
                    Some(ProviderKind::Sc)
                );
                transitioned_to_sc = true;
                break;
            }
        }
        assert!(
            transitioned_to_sc,
            "expected automatic advance from YTM to SC"
        );

        cancel.cancel();
        server_task.abort();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn retries_with_backoff_emits_toast_and_skips_to_healthy_track() {
        let (wav_url, server_task) =
            spawn_local_wav_server(generate_wav_bytes(44_100, 0.25, 440.0)).await;

        let db = Arc::new(Database::open_in_memory().expect("open db"));
        let cancel = CancellationToken::new();
        let (evt_tx, evt_rx) = std::sync::mpsc::channel();
        let audio = Arc::new(
            AudioEngine::new_headless(48_000, cancel.clone(), Some(evt_tx)).expect("audio"),
        );

        let attempts = Arc::new(AtomicUsize::new(0));
        let mut registry = ProviderRegistry::new();
        registry.register(Arc::new(FailingProvider {
            kind: ProviderKind::Ytm,
            attempts: Arc::clone(&attempts),
        }));
        registry.register(Arc::new(LocalWavProvider {
            kind: ProviderKind::Sc,
            stream_url: wav_url,
        }));

        let sink = Arc::new(MockEventSink::default());
        let orch = PlaybackOrchestrator::with_retry_delays(
            audio,
            Arc::new(registry),
            Arc::clone(&db),
            Client::new(),
            sink.clone(),
            cancel.clone(),
            vec![
                Duration::from_millis(10),
                Duration::from_millis(20),
                Duration::from_millis(30),
            ],
        )
        .expect("create orchestrator");
        orch.start_background_loops(evt_rx, tokio::runtime::Handle::current());

        let failing_t1 = UnifiedTrack {
            track_id: "ytm:fail".into(),
            provider: ProviderKind::Ytm,
            provider_track_id: "fail".into(),
            title: "Broken Track".into(),
            artist: "Err".into(),
            album: None,
            duration_ms: 1000,
            artwork_url: None,
            isrc_code: None,
            is_preview: false,
            is_liked: false,
        };
        let healthy_t2 = UnifiedTrack {
            track_id: "sc:ok".into(),
            provider: ProviderKind::Sc,
            provider_track_id: "ok".into(),
            title: "Healthy SC".into(),
            artist: "Good".into(),
            album: None,
            duration_ms: 250,
            artwork_url: None,
            isrc_code: None,
            is_preview: false,
            is_liked: false,
        };

        let (_q1, _) = enqueue_track_async(
            Arc::clone(&db),
            failing_t1.track_id.clone(),
            Some(failing_t1),
            true,
        )
        .await
        .expect("enqueue t1");
        let (q2, full_q) = enqueue_track_async(
            Arc::clone(&db),
            healthy_t2.track_id.clone(),
            Some(healthy_t2),
            false,
        )
        .await
        .expect("enqueue t2");
        let q1 = full_q[0].queue_item_id.clone();
        {
            let mut guard = orch.lock_inner().expect("lock");
            guard.queue = full_q;
        }

        orch.play_queue_item(q1).await.expect("start failing t1");

        let mut skipped_to_t2 = false;
        for _ in 0..40 {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let snap = orch.snapshot().expect("snap");
            if snap.current_queue_item_id.as_deref() == Some(q2.as_str()) {
                skipped_to_t2 = true;
                break;
            }
        }

        assert!(
            skipped_to_t2,
            "expected skip to healthy track after backoff exhaustion"
        );
        assert_eq!(attempts.load(Ordering::Relaxed), 4); // 1 initial + 3 retries
        let has_error_toast = sink
            .system_events
            .lock()
            .expect("lock events")
            .iter()
            .any(|e| {
                e.kind == SystemEventType::SplitPillToast
                    && e.severity == Some(EventSeverity::Error)
            });
        assert!(has_error_toast, "expected SPLIT_PILL_TOAST error event");

        cancel.cancel();
        server_task.abort();
    }

    #[tokio::test]
    async fn advances_three_provider_queue_ytm_sc_spotify_free_cross_matched() {
        use crate::core::{AccountTier, SettingCategory};
        use crate::providers::{
            AccountEndpoints, AccountService, LibrespotPcmStreamer, SpotifyApiClient,
            SpotifyHybridProvider,
        };
        use crate::storage::repositories::accounts::{AccountsRepository, UpsertAccountInput};
        use crate::storage::{InMemoryVault, SecretVault, VaultKey};

        let wav = generate_wav_bytes(48_000, 1.5, 440.0);
        let (wav_url, server_task) = spawn_local_wav_server(wav).await;

        let db = Arc::new(Database::open_in_memory().expect("db"));
        let vault: Arc<dyn SecretVault> = Arc::new(InMemoryVault::new());
        let cancel = CancellationToken::new();
        let (evt_tx, evt_rx) = std::sync::mpsc::channel();
        let audio = Arc::new(
            AudioEngine::new_headless(48_000, cancel.clone(), Some(evt_tx)).expect("audio"),
        );

        let ytm_provider = Arc::new(LocalWavProvider {
            kind: ProviderKind::Ytm,
            stream_url: wav_url.clone(),
        });
        let sc_provider = Arc::new(LocalWavProvider {
            kind: ProviderKind::Sc,
            stream_url: wav_url.clone(),
        });

        // Seed Spotify Free account
        AccountsRepository::new(&db)
            .upsert(&UpsertAccountInput {
                provider: ProviderKind::Sp,
                external_user_id: "sp_free_u".to_owned(),
                display_name: "Free User".to_owned(),
                avatar_url: None,
                account_tier: AccountTier::Free,
                credential_ref: VaultKey::SpotifyOAuthTokens.as_str().to_owned(),
            })
            .expect("seed sp free");

        // Pre-seed cross_match_mappings cache so Spotify Free resolves cleanly via CrossMatcher -> YTM
        let sp_track = UnifiedTrack {
            track_id: "sp:trk3".to_owned(),
            provider: ProviderKind::Sp,
            provider_track_id: "trk3".to_owned(),
            title: "Midnight City".to_owned(),
            artist: "M83".to_owned(),
            album: None,
            duration_ms: 120,
            artwork_url: None,
            isrc_code: Some("FR9W11100456".to_owned()),
            is_preview: false,
            is_liked: false,
        };
        let ytm_target_id = TracksRepository::new(&db)
            .upsert(&crate::storage::repositories::tracks::UpsertTrackInput {
                provider: ProviderKind::Ytm,
                provider_track_id: "yt_m83".to_owned(),
                title: "Midnight City".to_owned(),
                artist: "M83".to_owned(),
                album: None,
                duration_ms: 120,
                artwork_url: None,
                isrc_code: Some("FR9W11100456".to_owned()),
                is_preview: false,
            })
            .expect("upsert ytm target");
        let sp_src_id = TracksRepository::new(&db)
            .upsert(&crate::storage::repositories::tracks::UpsertTrackInput {
                provider: ProviderKind::Sp,
                provider_track_id: "trk3".to_owned(),
                title: "Midnight City".to_owned(),
                artist: "M83".to_owned(),
                album: None,
                duration_ms: 120,
                artwork_url: None,
                isrc_code: Some("FR9W11100456".to_owned()),
                is_preview: false,
            })
            .expect("upsert sp src");
        crate::storage::repositories::cross_match::CrossMatchRepository::new(&db)
            .upsert(
                &crate::storage::repositories::cross_match::UpsertCrossMatchInput {
                    source_track_id: sp_src_id,
                    target_track_id: ytm_target_id.clone(),
                    match_method: crate::core::CrossMatchMethod::Isrc,
                    confidence: 1.0,
                    verified_by_user: false,
                },
            )
            .expect("seed cross match");

        let accounts = Arc::new(AccountService::with_endpoints(
            Arc::clone(&db),
            vault,
            Client::new(),
            AccountEndpoints::default(),
            cancel.clone(),
        ));
        let matcher = Arc::new(CrossMatcher::new(Arc::clone(&db), ytm_provider.clone()));
        let sp_provider = Arc::new(SpotifyHybridProvider::new(
            Arc::clone(&db),
            accounts,
            Arc::new(SpotifyApiClient::new(
                Client::new(),
                Arc::new(AccountService::with_endpoints(
                    Arc::clone(&db),
                    Arc::new(InMemoryVault::new()),
                    Client::new(),
                    AccountEndpoints::default(),
                    cancel.clone(),
                )),
            )),
            Arc::clone(&matcher),
            Arc::new(LibrespotPcmStreamer::new()),
        ));

        let mut registry = ProviderRegistry::new();
        registry.register(ytm_provider);
        registry.register(sc_provider);
        registry.register(sp_provider);

        let sink = Arc::new(MockEventSink::default());
        let orch = PlaybackOrchestrator::with_retry_delays(
            audio,
            Arc::new(registry),
            Arc::clone(&db),
            Client::new(),
            Arc::clone(&sink) as Arc<dyn PlaybackEventSink>,
            cancel.clone(),
            vec![Duration::from_millis(10)],
        )
        .expect("orch");
        orch.set_cross_matcher(matcher);
        orch.start_background_loops(evt_rx, tokio::runtime::Handle::current());

        let t1 = UnifiedTrack {
            track_id: "ytm:yt1".to_owned(),
            provider: ProviderKind::Ytm,
            provider_track_id: "yt1".to_owned(),
            title: "Track 1 YTM".to_owned(),
            artist: "Artist 1".to_owned(),
            album: None,
            duration_ms: 120,
            artwork_url: None,
            isrc_code: None,
            is_preview: false,
            is_liked: false,
        };
        let t2 = UnifiedTrack {
            track_id: "sc:sc2".to_owned(),
            provider: ProviderKind::Sc,
            provider_track_id: "sc2".to_owned(),
            title: "Track 2 SC Preview".to_owned(),
            artist: "Artist 2".to_owned(),
            album: None,
            duration_ms: 120,
            artwork_url: None,
            isrc_code: None,
            is_preview: true,
            is_liked: false,
        };

        SettingsRepository::new(&db)
            .upsert(
                SC_PREVIEW_CROSSMATCH_SETTING_KEY,
                "false",
                SettingCategory::Audio,
            )
            .expect("disable asm06");

        let (q1, _) = enqueue_track_async(Arc::clone(&db), t1.track_id.clone(), Some(t1), true)
            .await
            .expect("enqueue t1");
        let (q2, _) = enqueue_track_async(Arc::clone(&db), t2.track_id.clone(), Some(t2), false)
            .await
            .expect("enqueue t2");
        let (q3, full_q) = enqueue_track_async(
            Arc::clone(&db),
            sp_track.track_id.clone(),
            Some(sp_track),
            false,
        )
        .await
        .expect("enqueue t3");
        {
            let mut guard = orch.lock_inner().expect("lock");
            guard.queue = full_q;
        }

        // Start at item 1 (YTM) and let headless TrackEnded auto-advance q1 -> q2 (SC) -> q3 (SP Free)
        orch.play_queue_item(q1.clone()).await.expect("start at q1");

        let mut sp_playing_cross_matched = false;
        for _ in 0..150 {
            tokio::time::sleep(Duration::from_millis(20)).await;
            let states = sink.states.lock().expect("lock states");
            if states.iter().any(|s| {
                s.current_queue_item_id.as_deref() == Some(q3.as_str())
                    && s.is_cross_matched
                    && s.status == PlaybackStatus::Playing
            }) {
                sp_playing_cross_matched = true;
                break;
            }
        }
        assert!(
            sp_playing_cross_matched,
            "Expected automatic 3-provider progression YTM -> SC -> Spotify Free (cross-matched)"
        );
        {
            let states = sink.states.lock().expect("lock states");
            assert!(
                states.iter().any(|s| {
                    s.current_queue_item_id.as_deref() == Some(q2.as_str())
                        && !s.is_cross_matched
                        && s.status == PlaybackStatus::Playing
                }),
                "Expected SC preview to play natively when ASM-06 toggle is false"
            );
        }

        // Enable ASM-06 and verify SC preview routes via CrossMatcher -> YTM
        SettingsRepository::new(&db)
            .upsert(
                SC_PREVIEW_CROSSMATCH_SETTING_KEY,
                "true",
                SettingCategory::Audio,
            )
            .expect("enable asm06");
        let sc_src_id = TracksRepository::new(&db)
            .get_by_provider_track_id(ProviderKind::Sc, "sc2")
            .expect("get sc2")
            .expect("sc2 exists")
            .track_id;
        crate::storage::repositories::cross_match::CrossMatchRepository::new(&db)
            .upsert(
                &crate::storage::repositories::cross_match::UpsertCrossMatchInput {
                    source_track_id: sc_src_id,
                    target_track_id: ytm_target_id,
                    match_method: crate::core::CrossMatchMethod::Fuzzy,
                    confidence: 0.92,
                    verified_by_user: false,
                },
            )
            .expect("seed sc cross match");

        orch.play_queue_item(q2.clone())
            .await
            .expect("replay sc2 with asm06");
        let mut sc_cross_matched = false;
        for _ in 0..150 {
            tokio::time::sleep(Duration::from_millis(20)).await;
            let states = sink.states.lock().expect("lock states");
            if states.iter().any(|s| {
                s.current_queue_item_id.as_deref() == Some(q2.as_str())
                    && s.is_cross_matched
                    && s.status == PlaybackStatus::Playing
            }) {
                sc_cross_matched = true;
                break;
            }
        }
        assert!(
            sc_cross_matched,
            "Expected ASM-06 SC preview to cross-match to YTM"
        );

        cancel.cancel();
        server_task.abort();
    }

    #[tokio::test]
    async fn soundcloud_adts_probe_failure_falls_back_automatically_via_cross_matcher_to_ytm() {
        let wav_bytes = Arc::new(generate_wav_bytes(44_100, 0.2, 440.0));
        let corrupt_bytes = Arc::new(b"NOT_A_VALID_AUDIO_CONTAINER_ADTS_GARBAGE".to_vec());

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind local test server");
        let addr = listener.local_addr().expect("local addr");

        let wav_srv = Arc::clone(&wav_bytes);
        let corrupt_srv = Arc::clone(&corrupt_bytes);
        let server_task = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let wav_body = Arc::clone(&wav_srv);
                let bad_body = Arc::clone(&corrupt_srv);
                tokio::spawn(async move {
                    let mut req_buf = [0u8; 2048];
                    let n = socket.read(&mut req_buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&req_buf[..n]);
                    let body = if req.contains("GET /bad.aac") {
                        bad_body.as_slice()
                    } else {
                        wav_body.as_slice()
                    };
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = socket.write_all(header.as_bytes()).await;
                    let _ = socket.write_all(body).await;
                });
            }
        });

        let bad_sc_url = format!("http://{addr}/bad.aac");
        let good_ytm_url = format!("http://{addr}/good.wav");

        let db = Arc::new(Database::open_in_memory().expect("in-memory db"));
        let cancel = CancellationToken::new();
        let (evt_tx, evt_rx) = std::sync::mpsc::channel();
        let audio = Arc::new(
            AudioEngine::new_headless(44_100, cancel.clone(), Some(evt_tx)).expect("audio"),
        );

        let ytm_provider: Arc<dyn MusicProvider> = Arc::new(LocalWavProvider {
            kind: ProviderKind::Ytm,
            stream_url: good_ytm_url,
        });
        let sc_provider: Arc<dyn MusicProvider> = Arc::new(LocalWavProvider {
            kind: ProviderKind::Sc,
            stream_url: bad_sc_url,
        });

        // Seed cached CrossMatch mapping: SC 1947931679 -> YTM yt_fallback
        let sc_src_id = TracksRepository::new(&db)
            .upsert(&UpsertTrackInput {
                provider: ProviderKind::Sc,
                provider_track_id: "1947931679".to_owned(),
                title: "ADTS Failing SC Track".to_owned(),
                artist: "SC Artist".to_owned(),
                album: None,
                duration_ms: 200,
                artwork_url: None,
                isrc_code: None,
                is_preview: false,
            })
            .expect("upsert sc src");
        let sc_track = UnifiedTrack {
            track_id: sc_src_id.clone(),
            provider: ProviderKind::Sc,
            provider_track_id: "1947931679".to_owned(),
            title: "ADTS Failing SC Track".to_owned(),
            artist: "SC Artist".to_owned(),
            album: None,
            duration_ms: 200,
            artwork_url: None,
            isrc_code: None,
            is_preview: false,
            is_liked: false,
        };
        let ytm_target_id = TracksRepository::new(&db)
            .upsert(&UpsertTrackInput {
                provider: ProviderKind::Ytm,
                provider_track_id: "yt_fallback".to_owned(),
                title: "ADTS Failing SC Track".to_owned(),
                artist: "SC Artist".to_owned(),
                album: None,
                duration_ms: 200,
                artwork_url: None,
                isrc_code: None,
                is_preview: false,
            })
            .expect("upsert ytm target");
        crate::storage::repositories::cross_match::CrossMatchRepository::new(&db)
            .upsert(
                &crate::storage::repositories::cross_match::UpsertCrossMatchInput {
                    source_track_id: sc_src_id,
                    target_track_id: ytm_target_id,
                    match_method: crate::core::CrossMatchMethod::Fuzzy,
                    confidence: 0.94,
                    verified_by_user: false,
                },
            )
            .expect("seed cross match");

        let matcher = Arc::new(crate::providers::CrossMatcher::new(
            Arc::clone(&db),
            Arc::clone(&ytm_provider),
        ));

        let mut registry = ProviderRegistry::new();
        registry.register(ytm_provider);
        registry.register(sc_provider);

        let sink = Arc::new(MockEventSink::default());
        let orch = PlaybackOrchestrator::with_retry_delays(
            audio,
            Arc::new(registry),
            Arc::clone(&db),
            Client::new(),
            Arc::clone(&sink) as Arc<dyn PlaybackEventSink>,
            cancel.clone(),
            vec![Duration::from_millis(20)],
        )
        .expect("orch");
        orch.set_cross_matcher(matcher);
        orch.start_background_loops(evt_rx, tokio::runtime::Handle::current());

        let q_id = orch
            .play_track(sc_track.track_id.clone(), Some(sc_track.clone()), true)
            .await
            .expect("play sc track");

        let mut played_via_fallback = false;
        for _ in 0..150 {
            tokio::time::sleep(Duration::from_millis(20)).await;
            let states = sink.states.lock().expect("lock states");
            if states.iter().any(|s| {
                s.current_queue_item_id.as_deref() == Some(q_id.as_str())
                    && s.is_cross_matched
                    && s.status == PlaybackStatus::Playing
                    && s.current_track.as_ref().is_some_and(|t| {
                        t.provider == ProviderKind::Sc && t.title == sc_track.title
                    })
            }) {
                played_via_fallback = true;
                break;
            }
        }
        assert!(
            played_via_fallback,
            "Expected SoundCloud probe/ADTS failure to fall back seamlessly via CrossMatcher -> YTM"
        );

        cancel.cancel();
        server_task.abort();
    }
}
