use rusqlite::params;
use uuid::Uuid;

use crate::core::{CoreError, QueueItem};
use crate::storage::db::Database;
use crate::storage::repositories::playlists::LOCAL_LIKED_PLAYLIST_ID;
use crate::storage::repositories::tracks::map_track_row;
use crate::storage::repositories::{map_db_err, provider_from_str};

pub struct QueueRepository<'a> {
    db: &'a Database,
}

impl<'a> QueueRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn list_ordered(&self) -> Result<Vec<QueueItem>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT t.track_id, t.provider, t.provider_track_id, t.title, t.artist,
                            t.album, t.duration_ms, t.artwork_url, t.isrc_code, t.is_preview,
                            EXISTS(
                                SELECT 1 FROM playlist_tracks pt
                                WHERE pt.playlist_id = ?1 AND pt.track_id = t.track_id
                            ) AS is_liked,
                            q.queue_item_id, q.position_index, target_t.provider AS resolved_provider
                     FROM playback_queue_items q
                     INNER JOIN tracks t ON t.track_id = q.track_id
                     LEFT JOIN cross_match_mappings cm ON cm.source_track_id = t.track_id
                     LEFT JOIN tracks target_t ON target_t.track_id = cm.target_track_id
                     ORDER BY q.position_index ASC, q.added_at ASC",
                )
                .map_err(|err| map_db_err("Failed to prepare queue list_ordered", err))?;

            let rows = stmt
                .query_map(params![LOCAL_LIKED_PLAYLIST_ID], |row| {
                    let track_res = map_track_row(row)?;
                    let queue_item_id: String = row.get(11)?;
                    let position_index: i64 = row.get(12)?;
                    let resolved_provider_raw: Option<String> = row.get(13)?;
                    Ok((track_res, queue_item_id, position_index, resolved_provider_raw))
                })
                .map_err(|err| map_db_err("Failed to query playback queue", err))?;

            let mut items = Vec::new();
            for row in rows {
                let (track_res, queue_item_id, position_index, resolved_provider_raw) =
                    row.map_err(|err| map_db_err("Failed to read queue row", err))?;
                let track = track_res?;
                let resolved_provider = match resolved_provider_raw {
                    Some(raw) => Some(provider_from_str(&raw)?),
                    None => None,
                };
                items.push(QueueItem {
                    queue_item_id,
                    track,
                    position_index: u32::try_from(position_index).unwrap_or(0),
                    resolved_provider,
                });
            }
            Ok(items)
        })
    }

    pub fn replace_queue(&self, track_ids: &[String]) -> Result<Vec<String>, CoreError> {
        self.db.with_tx(|tx| {
            tx.execute("DELETE FROM playback_queue_items", [])
                .map_err(|err| map_db_err("Failed to clear queue", err))?;

            let mut item_ids = Vec::with_capacity(track_ids.len());
            for (idx, track_id) in track_ids.iter().enumerate() {
                let queue_item_id = Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO playback_queue_items (queue_item_id, track_id, position_index)
                     VALUES (?1, ?2, ?3)",
                    params![queue_item_id, track_id, idx as i64],
                )
                .map_err(|err| map_db_err("Failed to insert queue item", err))?;
                item_ids.push(queue_item_id);
            }
            Ok(item_ids)
        })
    }

    pub fn append_track(&self, track_id: &str) -> Result<String, CoreError> {
        let queue_item_id = Uuid::new_v4().to_string();
        self.db.with_tx(|tx| {
            let next_pos: i64 = tx
                .query_row(
                    "SELECT COALESCE(MAX(position_index) + 1, 0) FROM playback_queue_items",
                    [],
                    |row| row.get(0),
                )
                .map_err(|err| map_db_err("Failed to compute queue position", err))?;

            tx.execute(
                "INSERT INTO playback_queue_items (queue_item_id, track_id, position_index)
                 VALUES (?1, ?2, ?3)",
                params![queue_item_id, track_id, next_pos],
            )
            .map_err(|err| map_db_err("Failed to append track to queue", err))?;
            Ok(queue_item_id)
        })
    }

    pub fn insert_play_next(
        &self,
        track_id: &str,
        after_position_index: Option<u32>,
    ) -> Result<String, CoreError> {
        let queue_item_id = Uuid::new_v4().to_string();
        let insert_at = after_position_index.map_or(0_i64, |pos| i64::from(pos) + 1);

        self.db.with_tx(|tx| {
            tx.execute(
                "UPDATE playback_queue_items
                 SET position_index = position_index + 1
                 WHERE position_index >= ?1",
                params![insert_at],
            )
            .map_err(|err| map_db_err("Failed to shift queue positions", err))?;

            tx.execute(
                "INSERT INTO playback_queue_items (queue_item_id, track_id, position_index)
                 VALUES (?1, ?2, ?3)",
                params![queue_item_id, track_id, insert_at],
            )
            .map_err(|err| map_db_err("Failed to insert play-next track", err))?;
            Ok(queue_item_id)
        })
    }

    pub fn reorder(&self, from_index: u32, to_index: u32) -> Result<(), CoreError> {
        self.db.with_tx(|tx| {
            let mut stmt = tx
                .prepare(
                    "SELECT queue_item_id FROM playback_queue_items
                     ORDER BY position_index ASC, added_at ASC",
                )
                .map_err(|err| map_db_err("Failed to prepare queue reorder query", err))?;

            let mut ids: Vec<String> = stmt
                .query_map([], |row| row.get(0))
                .map_err(|err| map_db_err("Failed to read queue ids for reorder", err))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|err| map_db_err("Failed to collect queue ids", err))?;

            let from = from_index as usize;
            let to = to_index as usize;
            if from >= ids.len() || to >= ids.len() {
                return Err(CoreError::Validation(format!(
                    "Queue reorder indices out of bounds: from={from}, to={to}, len={}",
                    ids.len()
                )));
            }

            let moved = ids.remove(from);
            ids.insert(to, moved);

            for (idx, id) in ids.iter().enumerate() {
                tx.execute(
                    "UPDATE playback_queue_items SET position_index = ?1 WHERE queue_item_id = ?2",
                    params![idx as i64, id],
                )
                .map_err(|err| map_db_err("Failed to update reordered queue index", err))?;
            }
            Ok(())
        })
    }

    pub fn remove_item(&self, queue_item_id: &str) -> Result<bool, CoreError> {
        self.db.with_tx(|tx| {
            let deleted = tx
                .execute(
                    "DELETE FROM playback_queue_items WHERE queue_item_id = ?1",
                    params![queue_item_id],
                )
                .map_err(|err| map_db_err("Failed to remove queue item", err))?;

            if deleted > 0 {
                let mut stmt = tx
                    .prepare(
                        "SELECT queue_item_id FROM playback_queue_items
                         ORDER BY position_index ASC, added_at ASC",
                    )
                    .map_err(|err| map_db_err("Failed to prepare queue compaction", err))?;

                let ids: Vec<String> = stmt
                    .query_map([], |row| row.get(0))
                    .map_err(|err| map_db_err("Failed to query queue ids", err))?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|err| map_db_err("Failed to collect queue ids", err))?;

                for (idx, id) in ids.iter().enumerate() {
                    tx.execute(
                        "UPDATE playback_queue_items SET position_index = ?1 WHERE queue_item_id = ?2",
                        params![idx as i64, id],
                    )
                    .map_err(|err| map_db_err("Failed to compact queue indices", err))?;
                }
            }

            Ok(deleted > 0)
        })
    }

    pub fn clear(&self) -> Result<(), CoreError> {
        self.db.with_conn(|conn| {
            conn.execute("DELETE FROM playback_queue_items", [])
                .map_err(|err| map_db_err("Failed to clear playback queue", err))?;
            Ok(())
        })
    }
}
