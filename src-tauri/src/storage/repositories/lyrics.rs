use rusqlite::{params, OptionalExtension};

use crate::core::{CoreError, LyricsData, SyncedLyricLine};
use crate::storage::db::Database;
use crate::storage::repositories::map_db_err;

pub struct LyricsRepository<'a> {
    db: &'a Database,
}

impl<'a> LyricsRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    /// Fetches cached lyrics and updates `last_accessed_at` for LRU tracking.
    pub fn get_by_track_id(&self, track_id: &str) -> Result<Option<LyricsData>, CoreError> {
        self.db.with_tx(|tx| {
            let row_opt: Option<(i32, String, String)> = tx
                .query_row(
                    "SELECT synced, content_json, source
                     FROM lyrics_cache
                     WHERE track_id = ?1",
                    params![track_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()
                .map_err(|err| map_db_err("Failed to query lyrics_cache", err))?;

            let Some((synced, content_json, source)) = row_opt else {
                return Ok(None);
            };

            tx.execute(
                "UPDATE lyrics_cache SET last_accessed_at = datetime('now') WHERE track_id = ?1",
                params![track_id],
            )
            .map_err(|err| map_db_err("Failed to touch lyrics last_accessed_at", err))?;

            let lines: Vec<SyncedLyricLine> =
                serde_json::from_str(&content_json).map_err(|err| {
                    CoreError::Database(format!("Corrupt lyrics content_json: {err}"))
                })?;

            Ok(Some(LyricsData {
                track_id: track_id.to_owned(),
                synced: synced != 0,
                lines,
                source,
            }))
        })
    }

    pub fn upsert(&self, lyrics: &LyricsData) -> Result<(), CoreError> {
        let content_json = serde_json::to_string(&lyrics.lines)
            .map_err(|err| CoreError::Database(format!("Failed to serialize lyrics: {err}")))?;

        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO lyrics_cache (
                    track_id, synced, content_json, source, cached_at, last_accessed_at
                 ) VALUES (?1, ?2, ?3, ?4, datetime('now'), datetime('now'))
                 ON CONFLICT(track_id) DO UPDATE SET
                    synced = excluded.synced,
                    content_json = excluded.content_json,
                    source = excluded.source,
                    cached_at = datetime('now'),
                    last_accessed_at = datetime('now')",
                params![
                    lyrics.track_id,
                    i32::from(lyrics.synced),
                    content_json,
                    lyrics.source,
                ],
            )
            .map_err(|err| map_db_err("Failed to upsert lyrics_cache", err))?;
            Ok(())
        })
    }

    pub fn count(&self) -> Result<u64, CoreError> {
        self.db.with_conn(|conn| {
            let count: i64 = conn
                .query_row("SELECT COUNT(*) FROM lyrics_cache", [], |row| row.get(0))
                .map_err(|err| map_db_err("Failed to count lyrics_cache", err))?;
            Ok(u64::try_from(count).unwrap_or(0))
        })
    }
}
