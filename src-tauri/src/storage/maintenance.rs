use rusqlite::params;

use crate::core::CoreError;
use crate::storage::db::Database;
use crate::storage::repositories::playlists::LOCAL_LIKED_PLAYLIST_ID;

pub const DEFAULT_LYRICS_LRU_LIMIT: usize = 2_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CacheCleanupReport {
    pub tracks_removed: u64,
    pub lyrics_removed: u64,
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

        Ok(CacheCleanupReport {
            tracks_removed,
            lyrics_removed,
        })
    })?;

    db.with_conn(|conn| {
        conn.execute_batch("VACUUM;")
            .map_err(|err| CoreError::Database(format!("SQLite VACUUM failed: {err}")))
    })?;

    Ok(report)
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
