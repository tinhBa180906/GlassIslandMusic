use rusqlite::params;

use crate::core::{CoreError, UnifiedTrack};
use crate::storage::db::{sqlite_utc_now, Database};
use crate::storage::repositories::map_db_err;
use crate::storage::repositories::playlists::LOCAL_LIKED_PLAYLIST_ID;
use crate::storage::repositories::tracks::map_track_row;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlayHistoryEntry {
    pub history_id: i64,
    pub track: UnifiedTrack,
    pub played_at: String,
    pub listened_ms: u64,
}

pub struct HistoryRepository<'a> {
    db: &'a Database,
}

impl<'a> HistoryRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn record_play(&self, track_id: &str, listened_ms: u64) -> Result<i64, CoreError> {
        let played_at = sqlite_utc_now();
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO play_history (track_id, played_at, listened_ms) VALUES (?1, ?2, ?3)",
                params![track_id, played_at, listened_ms as i64],
            )
            .map_err(|err| map_db_err("Failed to insert play_history", err))?;
            Ok(conn.last_insert_rowid())
        })
    }

    pub fn list_recent(&self, limit: u32) -> Result<Vec<PlayHistoryEntry>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT t.track_id, t.provider, t.provider_track_id, t.title, t.artist,
                            t.album, t.duration_ms, t.artwork_url, t.isrc_code, t.is_preview,
                            EXISTS(
                                SELECT 1 FROM playlist_tracks pt
                                WHERE pt.playlist_id = ?2 AND pt.track_id = t.track_id
                            ) AS is_liked,
                            h.history_id, h.played_at, h.listened_ms
                     FROM play_history h
                     INNER JOIN tracks t ON t.track_id = h.track_id
                     ORDER BY h.played_at DESC, h.history_id DESC
                     LIMIT ?1",
                )
                .map_err(|err| map_db_err("Failed to prepare list_recent history", err))?;

            let rows = stmt
                .query_map(params![i64::from(limit), LOCAL_LIKED_PLAYLIST_ID], |row| {
                    let track_res = map_track_row(row)?;
                    let history_id: i64 = row.get(11)?;
                    let played_at: String = row.get(12)?;
                    let listened_ms: i64 = row.get(13)?;
                    Ok((track_res, history_id, played_at, listened_ms))
                })
                .map_err(|err| map_db_err("Failed to query play_history", err))?;

            let mut entries = Vec::new();
            for row in rows {
                let (track_res, history_id, played_at, listened_ms) =
                    row.map_err(|err| map_db_err("Failed to read play_history row", err))?;
                entries.push(PlayHistoryEntry {
                    history_id,
                    track: track_res?,
                    played_at,
                    listened_ms: u64::try_from(listened_ms).unwrap_or(0),
                });
            }
            Ok(entries)
        })
    }
}
