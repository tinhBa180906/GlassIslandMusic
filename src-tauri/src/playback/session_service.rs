use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::core::{CoreError, PlaybackStateRecord, QueueItem, RepeatMode};
use crate::storage::repositories::history::HistoryRepository;
use crate::storage::repositories::playback_state::{
    PlaybackStateRepository, UpdatePlaybackStateInput,
};
use crate::storage::repositories::queue::QueueRepository;
use crate::storage::Database;

/// Minimum interval between periodic SQLite `position_ms` writes during playback (`FR-E01`).
pub const POSITION_PERSIST_INTERVAL: Duration = Duration::from_secs(5);

/// Minimum listening duration in ms before recording a `play_history` row.
pub const PLAY_HISTORY_MIN_MS: u64 = 30_000;

/// Returns `true` when at least `5 seconds` have elapsed since the last periodic position save.
pub fn should_flush_position(last_saved_at: Option<Instant>, now: Instant) -> bool {
    match last_saved_at {
        None => true,
        Some(prev) => now.duration_since(prev) >= POSITION_PERSIST_INTERVAL,
    }
}

/// Returns `true` when the listener crossed either `>= 30,000 ms` OR `>= 50%` of `duration_ms`.
pub fn has_reached_history_threshold(listened_ms: u64, duration_ms: u64) -> bool {
    if listened_ms >= PLAY_HISTORY_MIN_MS {
        return true;
    }
    duration_ms > 0 && listened_ms.saturating_mul(2) >= duration_ms
}

/// Tracks accumulated listening time for the active track instance so `play_history`
/// is written at most once per playback session.
#[derive(Debug, Default)]
pub struct ListenTracker {
    track_id: Option<String>,
    duration_ms: u64,
    listened_ms: u64,
    recorded: bool,
}

impl ListenTracker {
    pub fn reset_for_track(&mut self, track_id: Option<String>, duration_ms: u64) {
        self.track_id = track_id;
        self.duration_ms = duration_ms;
        self.listened_ms = 0;
        self.recorded = false;
    }

    /// Advances accumulated listening time by `delta_ms`.
    /// Returns `Some((track_id, listened_ms))` exactly once when the threshold is crossed.
    pub fn advance(&mut self, delta_ms: u64) -> Option<(String, u64)> {
        if self.recorded {
            return None;
        }
        let track_id = self.track_id.as_ref()?;
        self.listened_ms = self.listened_ms.saturating_add(delta_ms);
        if has_reached_history_threshold(self.listened_ms, self.duration_ms) {
            self.recorded = true;
            Some((track_id.clone(), self.listened_ms))
        } else {
            None
        }
    }
}

#[derive(Debug, Clone)]
pub struct HydratedSession {
    pub state: PlaybackStateRecord,
    pub queue: Vec<QueueItem>,
}

/// Loads saved singleton `playback_state` (`ASM-01`) and ordered queue from SQLite synchronously
/// (used during startup or inside `spawn_blocking`).
pub fn hydrate_session_sync(db: &Database) -> Result<HydratedSession, CoreError> {
    let state = PlaybackStateRepository::new(db).get()?;
    let queue = QueueRepository::new(db).list_ordered()?;
    Ok(HydratedSession { state, queue })
}

/// Persists full `playback_state` immediately (`Pause`, `Seek`, `TrackChange`, `Shutdown`).
pub fn flush_state_sync(
    db: &Database,
    current_queue_item_id: Option<String>,
    position_ms: u64,
    volume_pct: u8,
    is_muted: bool,
    shuffle_mode: bool,
    repeat_mode: RepeatMode,
) -> Result<(), CoreError> {
    PlaybackStateRepository::new(db).update(&UpdatePlaybackStateInput {
        current_queue_item_id,
        position_ms,
        volume_pct,
        is_muted,
        shuffle_mode,
        repeat_mode,
    })
}

/// Async non-blocking wrapper for full state flush via `tokio::task::spawn_blocking`.
pub async fn flush_state_async(
    db: Arc<Database>,
    current_queue_item_id: Option<String>,
    position_ms: u64,
    volume_pct: u8,
    is_muted: bool,
    shuffle_mode: bool,
    repeat_mode: RepeatMode,
) -> Result<(), CoreError> {
    tokio::task::spawn_blocking(move || {
        flush_state_sync(
            &db,
            current_queue_item_id,
            position_ms,
            volume_pct,
            is_muted,
            shuffle_mode,
            repeat_mode,
        )
    })
    .await
    .map_err(|err| CoreError::Internal(format!("spawn_blocking flush_state failed: {err}")))?
}

/// Async non-blocking throttled `position_ms` write via `tokio::task::spawn_blocking`.
pub async fn update_position_async(db: Arc<Database>, position_ms: u64) -> Result<(), CoreError> {
    tokio::task::spawn_blocking(move || {
        PlaybackStateRepository::new(&db).update_position(position_ms)
    })
    .await
    .map_err(|err| CoreError::Internal(format!("spawn_blocking update_position failed: {err}")))?
}

/// Async non-blocking `play_history` insert via `tokio::task::spawn_blocking`.
pub async fn record_play_history_async(
    db: Arc<Database>,
    track_id: String,
    listened_ms: u64,
) -> Result<i64, CoreError> {
    tokio::task::spawn_blocking(move || {
        HistoryRepository::new(&db).record_play(&track_id, listened_ms)
    })
    .await
    .map_err(|err| {
        CoreError::Internal(format!("spawn_blocking record_play_history failed: {err}"))
    })?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn play_history_threshold_triggers_once_for_standard_and_short_tracks() {
        // Standard 180s track: < 30s does not record; >= 30s records exactly once
        let mut tracker = ListenTracker::default();
        tracker.reset_for_track(Some("trk-std".into()), 180_000);
        assert!(tracker.advance(15_000).is_none());
        assert!(tracker.advance(14_999).is_none());
        let first_hit = tracker.advance(1);
        assert_eq!(first_hit, Some(("trk-std".into(), 30_000)));
        assert!(tracker.advance(10_000).is_none());

        // Short 40s track: 21s (> 50%) records once even though < 30s
        tracker.reset_for_track(Some("trk-short".into()), 40_000);
        assert!(tracker.advance(19_000).is_none());
        let short_hit = tracker.advance(2_000);
        assert_eq!(short_hit, Some(("trk-short".into(), 21_000)));
        assert!(tracker.advance(5_000).is_none());
    }

    #[test]
    fn position_flush_throttling_enforces_5_second_interval() {
        let t0 = Instant::now();
        assert!(should_flush_position(None, t0));
        assert!(!should_flush_position(
            Some(t0),
            t0 + Duration::from_secs(4)
        ));
        assert!(should_flush_position(Some(t0), t0 + Duration::from_secs(5)));
    }
}
