use std::sync::Arc;

use crate::core::{CoreError, QueueItem, RepeatMode, UnifiedTrack};
use crate::storage::repositories::queue::QueueRepository;
use crate::storage::repositories::tracks::{TracksRepository, UpsertTrackInput};
use crate::storage::Database;

/// Threshold above which pressing `PREV` restarts the current track at `0 ms` instead of skipping back.
pub const PREV_RESTART_THRESHOLD_MS: u64 = 3_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrevNavigation {
    RestartCurrent,
    GoToIndex(usize),
    NoOp,
}

/// Pure-Rust next-track index resolver supporting `RepeatMode::{Off, One, All}`, `shuffle_mode`,
/// and `ASM-03` end-of-queue stop (`None` when `RepeatMode::Off` reaches the end).
pub fn resolve_next_index(
    current_idx: Option<usize>,
    queue_len: usize,
    repeat_mode: RepeatMode,
    shuffle_mode: bool,
    shuffle_seed: u64,
    is_auto_advance: bool,
) -> Option<usize> {
    if queue_len == 0 {
        return None;
    }

    let Some(curr) = current_idx else {
        return Some(0);
    };

    if is_auto_advance && repeat_mode == RepeatMode::One {
        return Some(curr.min(queue_len - 1));
    }

    if shuffle_mode && queue_len > 1 {
        // Deterministic pseudo-random step avoiding immediate repeat of `curr`.
        let step = ((shuffle_seed as usize) % (queue_len - 1)) + 1;
        return Some((curr + step) % queue_len);
    }

    if curr + 1 < queue_len {
        Some(curr + 1)
    } else if repeat_mode == RepeatMode::All || (!is_auto_advance && repeat_mode == RepeatMode::One)
    {
        Some(0)
    } else {
        // ASM-03: Stop cleanly at end of queue when RepeatMode::Off
        None
    }
}

/// Pure-Rust previous-track resolver implementing the `> 3,000 ms` restart-track UX rule.
pub fn resolve_prev_navigation(
    current_idx: Option<usize>,
    queue_len: usize,
    position_ms: u64,
    repeat_mode: RepeatMode,
) -> PrevNavigation {
    if queue_len == 0 {
        return PrevNavigation::NoOp;
    }

    let Some(curr) = current_idx else {
        return PrevNavigation::GoToIndex(0);
    };

    if position_ms > PREV_RESTART_THRESHOLD_MS {
        return PrevNavigation::RestartCurrent;
    }

    if curr > 0 {
        PrevNavigation::GoToIndex(curr - 1)
    } else if repeat_mode == RepeatMode::All {
        PrevNavigation::GoToIndex(queue_len - 1)
    } else {
        PrevNavigation::RestartCurrent
    }
}

/// Upserts a track if supplied and inserts/replaces it in `playback_queue_items` via `spawn_blocking`.
pub async fn enqueue_track_async(
    db: Arc<Database>,
    track_id: String,
    track_metadata: Option<UnifiedTrack>,
    replace_queue: bool,
) -> Result<(String, Vec<QueueItem>), CoreError> {
    tokio::task::spawn_blocking(move || {
        let canonical_track_id = if let Some(track) = track_metadata {
            TracksRepository::new(&db).upsert(&UpsertTrackInput {
                provider: track.provider,
                provider_track_id: track.provider_track_id,
                title: track.title,
                artist: track.artist,
                album: track.album,
                duration_ms: track.duration_ms,
                artwork_url: track.artwork_url,
                isrc_code: track.isrc_code,
                is_preview: track.is_preview,
            })?
        } else {
            let existing = TracksRepository::new(&db).get_by_id(&track_id)?;
            if existing.is_none() {
                return Err(CoreError::NotFound(format!(
                    "Track '{track_id}' not found in local track cache"
                )));
            }
            track_id
        };

        let queue_repo = QueueRepository::new(&db);
        let queue_item_id = if replace_queue {
            let ids = queue_repo.replace_queue(&[canonical_track_id])?;
            ids.into_iter().next().ok_or_else(|| {
                CoreError::Database("replace_queue returned empty item list".to_owned())
            })?
        } else {
            queue_repo.append_track(&canonical_track_id)?
        };

        let items = queue_repo.list_ordered()?;
        Ok((queue_item_id, items))
    })
    .await
    .map_err(|err| CoreError::Internal(format!("spawn_blocking enqueue_track failed: {err}")))?
}

pub async fn reorder_queue_async(
    db: Arc<Database>,
    from_index: u32,
    to_index: u32,
) -> Result<Vec<QueueItem>, CoreError> {
    tokio::task::spawn_blocking(move || {
        let repo = QueueRepository::new(&db);
        repo.reorder(from_index, to_index)?;
        repo.list_ordered()
    })
    .await
    .map_err(|err| CoreError::Internal(format!("spawn_blocking reorder_queue failed: {err}")))?
}

pub async fn remove_queue_item_async(
    db: Arc<Database>,
    queue_item_id: String,
) -> Result<(bool, Vec<QueueItem>), CoreError> {
    tokio::task::spawn_blocking(move || {
        let repo = QueueRepository::new(&db);
        let removed = repo.remove_item(&queue_item_id)?;
        let items = repo.list_ordered()?;
        Ok((removed, items))
    })
    .await
    .map_err(|err| CoreError::Internal(format!("spawn_blocking remove_queue_item failed: {err}")))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_index_obeys_repeat_modes_shuffle_and_asm03_stop() {
        // Repeat OFF: advances until end, then stops (None) per ASM-03
        assert_eq!(
            resolve_next_index(Some(0), 3, RepeatMode::Off, false, 7, true),
            Some(1)
        );
        assert_eq!(
            resolve_next_index(Some(2), 3, RepeatMode::Off, false, 7, true),
            None
        );

        // Repeat ONE: auto-advance repeats same index; manual next advances
        assert_eq!(
            resolve_next_index(Some(1), 3, RepeatMode::One, false, 7, true),
            Some(1)
        );
        assert_eq!(
            resolve_next_index(Some(1), 3, RepeatMode::One, false, 7, false),
            Some(2)
        );

        // Repeat ALL: wraps around to 0
        assert_eq!(
            resolve_next_index(Some(2), 3, RepeatMode::All, false, 7, true),
            Some(0)
        );

        // Shuffle: never immediately repeats current index when len > 1
        for seed in 0..10 {
            let next = resolve_next_index(Some(1), 4, RepeatMode::Off, true, seed, true)
                .expect("shuffle returns valid index");
            assert_ne!(next, 1);
            assert!(next < 4);
        }
    }

    #[test]
    fn prev_navigation_restarts_over_3s_and_steps_back_under_3s() {
        assert_eq!(
            resolve_prev_navigation(Some(2), 3, 3_500, RepeatMode::Off),
            PrevNavigation::RestartCurrent
        );
        assert_eq!(
            resolve_prev_navigation(Some(2), 3, 2_000, RepeatMode::Off),
            PrevNavigation::GoToIndex(1)
        );
        assert_eq!(
            resolve_prev_navigation(Some(0), 3, 1_000, RepeatMode::All),
            PrevNavigation::GoToIndex(2)
        );
        assert_eq!(
            resolve_prev_navigation(Some(0), 3, 1_000, RepeatMode::Off),
            PrevNavigation::RestartCurrent
        );
    }
}
