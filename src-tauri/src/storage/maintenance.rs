use std::sync::Arc;
use std::time::Duration;

use chrono::{DateTime, Utc};
use rusqlite::params;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

use crate::core::{CoreError, SettingCategory};
use crate::storage::db::Database;
use crate::storage::repositories::playlists::LOCAL_LIKED_PLAYLIST_ID;
use crate::storage::repositories::settings::SettingsRepository;

pub const DEFAULT_LYRICS_LRU_LIMIT: usize = 2_000;
pub const CACHE_MAINTENANCE_INTERVAL_SECS: i64 = 7 * 24 * 60 * 60;
pub const STARTUP_MAINTENANCE_DELAY_SECS: u64 = 300;
pub const MAINTENANCE_POLL_INTERVAL_SECS: u64 = 24 * 60 * 60;
pub const LAST_CLEANUP_SETTING_KEY: &str = "last_cache_cleanup_at";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CacheCleanupReport {
    pub tracks_removed: u64,
    pub lyrics_removed: u64,
    pub vacuumed: bool,
}

/// Runs cache eviction (orphaned tracks > 30 days old, lyrics LRU > 2,000 entries)
/// and executes `VACUUM` while preserving accounts, local playlists, settings, and hotkeys.
pub fn clear_cache(db: &Database) -> Result<CacheCleanupReport, CoreError> {
    clear_cache_with_limits(db, DEFAULT_LYRICS_LRU_LIMIT)
}

/// Parameterized variant of `clear_cache` allowing tests to verify LRU pruning at custom limits.
pub fn clear_cache_with_limits(
    db: &Database,
    lyrics_limit: usize,
) -> Result<CacheCleanupReport, CoreError> {
    let report = db.with_tx(|tx| {
        let tracks_removed = tx
            .execute(
                "DELETE FROM tracks
                 WHERE cached_at < datetime('now', '-30 days')
                   AND track_id NOT IN (SELECT track_id FROM playlist_tracks)
                   AND track_id NOT IN (SELECT track_id FROM playback_queue_items)
                   AND track_id NOT IN (SELECT source_track_id FROM cross_match_mappings)
                   AND track_id NOT IN (SELECT target_track_id FROM cross_match_mappings)
                   AND track_id NOT IN (
                       SELECT track_id FROM play_history
                       WHERE played_at >= datetime('now', '-30 days')
                   )",
                [],
            )
            .map_err(|err| CoreError::Database(format!("Failed to evict orphan tracks: {err}")))?
            as u64;

        let lyrics_removed = tx
            .execute(
                "DELETE FROM lyrics_cache
                 WHERE track_id IN (
                     SELECT track_id FROM lyrics_cache
                     ORDER BY last_accessed_at DESC, track_id DESC
                     LIMIT -1 OFFSET ?1
                 )",
                params![lyrics_limit as i64],
            )
            .map_err(|err| CoreError::Database(format!("Failed to prune lyrics cache: {err}")))?
            as u64;

        Ok((tracks_removed, lyrics_removed))
    })?;

    let (tracks_removed, lyrics_removed) = report;
    let should_vacuum = tracks_removed > 0 || lyrics_removed > 0;
    if should_vacuum {
        db.with_conn(|conn| {
            conn.execute_batch("VACUUM;")
                .map_err(|err| CoreError::Database(format!("SQLite VACUUM failed: {err}")))
        })?;
    }

    Ok(CacheCleanupReport {
        tracks_removed,
        lyrics_removed,
        vacuumed: should_vacuum,
    })
}

/// Returns `true` if periodic cache maintenance should run based on `last_cleanup_rfc3339`
/// and the configured `interval_secs`. Missing or malformed timestamps are treated as due.
pub fn is_maintenance_due(
    last_cleanup_rfc3339: Option<&str>,
    now_epoch_secs: i64,
    interval_secs: i64,
) -> bool {
    let Some(raw) = last_cleanup_rfc3339
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return true;
    };
    let Ok(parsed) = DateTime::parse_from_rfc3339(raw) else {
        return true;
    };
    now_epoch_secs.saturating_sub(parsed.timestamp()) >= interval_secs
}

/// Checks `app_settings["last_cache_cleanup_at"]`; if due (>= 7 days), runs `clear_cache`
/// and persists `now_rfc3339`. Returns `Ok(None)` when maintenance is not yet due.
pub fn run_periodic_maintenance_if_due(
    db: &Database,
    now_rfc3339: &str,
    now_epoch_secs: i64,
) -> Result<Option<CacheCleanupReport>, CoreError> {
    let repo = SettingsRepository::new(db);
    let last_cleanup = repo
        .get_by_key(LAST_CLEANUP_SETTING_KEY)?
        .map(|setting| setting.value);

    if !is_maintenance_due(
        last_cleanup.as_deref(),
        now_epoch_secs,
        CACHE_MAINTENANCE_INTERVAL_SECS,
    ) {
        return Ok(None);
    }

    let report = clear_cache(db)?;
    repo.upsert(LAST_CLEANUP_SETTING_KEY, now_rfc3339, SettingCategory::Sys)?;
    Ok(Some(report))
}

/// Spawns the background cache maintenance scheduler:
/// - Waits 5 minutes after startup (zero cold-start penalty).
/// - Runs `run_periodic_maintenance_if_due` via `spawn_blocking`.
/// - Re-checks every 24 hours and exits immediately on `CancellationToken::cancelled()`.
pub fn spawn_periodic_maintenance_worker(db: Arc<Database>, cancel: CancellationToken) {
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = cancel.cancelled() => {
                return;
            }
            _ = tokio::time::sleep(Duration::from_secs(STARTUP_MAINTENANCE_DELAY_SECS)) => {}
        }

        loop {
            let db_for_job = Arc::clone(&db);
            let now = Utc::now();
            let now_rfc3339 = now.to_rfc3339();
            let now_epoch_secs = now.timestamp();

            match tokio::task::spawn_blocking(move || {
                run_periodic_maintenance_if_due(&db_for_job, &now_rfc3339, now_epoch_secs)
            })
            .await
            {
                Ok(Ok(Some(report))) => {
                    info!(
                        tracks_removed = report.tracks_removed,
                        lyrics_removed = report.lyrics_removed,
                        vacuumed = report.vacuumed,
                        "Periodic SQLite cache maintenance completed"
                    );
                }
                Ok(Ok(None)) => {}
                Ok(Err(err)) => {
                    warn!(error = %err, "Periodic SQLite cache maintenance failed");
                }
                Err(err) => {
                    warn!(error = %err, "Periodic SQLite cache maintenance task join error");
                }
            }

            tokio::select! {
                _ = cancel.cancelled() => {
                    break;
                }
                _ = tokio::time::sleep(Duration::from_secs(MAINTENANCE_POLL_INTERVAL_SECS)) => {}
            }
        }
    });
}

/// Clears all user data tables and restores clean default seeds, followed by `VACUUM`.
pub fn factory_reset(db: &Database) -> Result<(), CoreError> {
    db.with_tx(|tx| {
        tx.execute_batch(
            "DELETE FROM play_history;
             DELETE FROM lyrics_cache;
             DELETE FROM cross_match_mappings;
             DELETE FROM playback_queue_items;
             DELETE FROM playlist_tracks;
             DELETE FROM playlists;
             DELETE FROM provider_accounts;
             DELETE FROM tracks;
             DELETE FROM app_settings;
             DELETE FROM hotkey_bindings;",
        )
        .map_err(|err| CoreError::Database(format!("Failed to clear tables on reset: {err}")))?;

        tx.execute(
            "UPDATE playback_state
             SET current_queue_item_id = NULL,
                 position_ms = 0,
                 volume_pct = 80,
                 is_muted = 0,
                 shuffle_mode = 0,
                 repeat_mode = 'OFF',
                 updated_at = datetime('now')
             WHERE state_id = 1",
            [],
        )
        .map_err(|err| CoreError::Database(format!("Failed to reset playback_state: {err}")))?;

        tx.execute(
            "INSERT INTO playlists (playlist_id, name, source_type, account_id, is_system_liked)
             VALUES (?1, 'Liked Across Platforms', 'LOCAL', NULL, 1)",
            params![LOCAL_LIKED_PLAYLIST_ID],
        )
        .map_err(|err| CoreError::Database(format!("Failed to re-seed local playlist: {err}")))?;

        tx.execute_batch(
            "INSERT INTO app_settings (setting_key, value, category) VALUES
                ('glass_mode', 'AUTO', 'UI'),
                ('top_margin_px', '8', 'UI'),
                ('target_monitor_id', 'PRIMARY', 'UI'),
                ('fullscreen_hide', 'true', 'UI'),
                ('auto_start', 'false', 'SYS'),
                ('spotify_custom_client_id', '', 'SYS');

             INSERT INTO hotkey_bindings (action_id, shortcut, enabled) VALUES
                ('SEARCH', 'Ctrl+Shift+Space', 1),
                ('NEXT', 'Ctrl+Alt+Right', 1),
                ('PREV', 'Ctrl+Alt+Left', 1),
                ('TOGGLE_ISLAND', 'Ctrl+Alt+H', 1),
                ('TOGGLE_LYRICS', 'Ctrl+Alt+L', 1);",
        )
        .map_err(|err| CoreError::Database(format!("Failed to re-seed defaults: {err}")))?;

        Ok(())
    })?;

    db.with_conn(|conn| {
        conn.execute_batch("VACUUM;")
            .map_err(|err| CoreError::Database(format!("SQLite VACUUM failed: {err}")))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_maintenance_due_handles_missing_recent_expired_and_corrupt_timestamps() {
        let base_ts = "2026-12-01T00:00:00Z";
        let base_epoch = DateTime::parse_from_rfc3339(base_ts)
            .expect("parse base")
            .timestamp();

        assert!(is_maintenance_due(
            None,
            base_epoch,
            CACHE_MAINTENANCE_INTERVAL_SECS
        ));
        assert!(is_maintenance_due(
            Some(""),
            base_epoch,
            CACHE_MAINTENANCE_INTERVAL_SECS
        ));
        assert!(is_maintenance_due(
            Some("not-a-timestamp"),
            base_epoch,
            CACHE_MAINTENANCE_INTERVAL_SECS
        ));

        // 6 days later -> not due yet
        assert!(!is_maintenance_due(
            Some(base_ts),
            base_epoch + (6 * 24 * 60 * 60),
            CACHE_MAINTENANCE_INTERVAL_SECS
        ));

        // Exactly 7 days later -> due
        assert!(is_maintenance_due(
            Some(base_ts),
            base_epoch + CACHE_MAINTENANCE_INTERVAL_SECS,
            CACHE_MAINTENANCE_INTERVAL_SECS
        ));
    }

    #[test]
    fn run_periodic_maintenance_if_due_persists_timestamp_skips_within_interval_and_reruns_after_7_days(
    ) {
        let db = Database::open_in_memory().expect("open in-memory db");
        let day0_rfc = "2026-12-01T12:00:00Z";
        let day0_epoch = DateTime::parse_from_rfc3339(day0_rfc)
            .expect("parse day0")
            .timestamp();

        // First run: no timestamp persisted -> runs, skips VACUUM on empty db, saves timestamp
        let first = run_periodic_maintenance_if_due(&db, day0_rfc, day0_epoch)
            .expect("first maintenance run");
        let first_report = first.expect("first run should execute");
        assert_eq!(first_report.tracks_removed, 0);
        assert_eq!(first_report.lyrics_removed, 0);
        assert!(!first_report.vacuumed);

        let saved = SettingsRepository::new(&db)
            .get_by_key(LAST_CLEANUP_SETTING_KEY)
            .expect("read setting")
            .expect("timestamp should be persisted");
        assert_eq!(saved.value, day0_rfc);

        // Second run 1 day later: skipped
        let day1_rfc = "2026-12-02T12:00:00Z";
        let day1_epoch = DateTime::parse_from_rfc3339(day1_rfc)
            .expect("parse day1")
            .timestamp();
        let second = run_periodic_maintenance_if_due(&db, day1_rfc, day1_epoch)
            .expect("second maintenance check");
        assert!(second.is_none());

        // Third run 7 days later: runs again and updates timestamp
        let day7_rfc = "2026-12-08T12:00:00Z";
        let day7_epoch = DateTime::parse_from_rfc3339(day7_rfc)
            .expect("parse day7")
            .timestamp();
        let third = run_periodic_maintenance_if_due(&db, day7_rfc, day7_epoch)
            .expect("third maintenance run");
        assert!(third.is_some());

        let updated = SettingsRepository::new(&db)
            .get_by_key(LAST_CLEANUP_SETTING_KEY)
            .expect("read updated setting")
            .expect("updated timestamp should exist");
        assert_eq!(updated.value, day7_rfc);
    }
}
