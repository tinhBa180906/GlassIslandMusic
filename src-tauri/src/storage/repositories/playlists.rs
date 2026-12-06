use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

use crate::core::{CoreError, PlaylistSourceType, UnifiedPlaylist, UnifiedTrack};
use crate::storage::db::Database;
use crate::storage::repositories::tracks::map_track_row;
use crate::storage::repositories::{
    map_db_err, provider_from_str, source_type_from_str, source_type_to_str,
};

pub const LOCAL_LIKED_PLAYLIST_ID: &str = "local-liked";

#[derive(Debug, Clone)]
pub struct UpsertSyncPlaylistInput {
    pub account_id: String,
    pub provider_playlist_id: String,
    pub name: String,
    pub artwork_url: Option<String>,
}

pub struct PlaylistsRepository<'a> {
    db: &'a Database,
}

impl<'a> PlaylistsRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn ensure_liked_playlist(&self) -> Result<String, CoreError> {
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT OR IGNORE INTO playlists (
                    playlist_id, name, source_type, account_id, is_system_liked
                 ) VALUES (?1, 'Liked Across Platforms', 'LOCAL', NULL, 1)",
                params![LOCAL_LIKED_PLAYLIST_ID],
            )
            .map_err(|err| map_db_err("Failed to ensure liked playlist", err))?;
            Ok(LOCAL_LIKED_PLAYLIST_ID.to_owned())
        })
    }

    /// Toggles a track's membership in `"Liked Across Platforms"` and returns the new `is_liked` state.
    pub fn toggle_like_track(&self, track_id: &str) -> Result<bool, CoreError> {
        self.ensure_liked_playlist()?;
        self.db.with_tx(|tx| {
            let exists: bool = tx
                .query_row(
                    "SELECT EXISTS(
                        SELECT 1 FROM playlist_tracks
                        WHERE playlist_id = ?1 AND track_id = ?2
                    )",
                    params![LOCAL_LIKED_PLAYLIST_ID, track_id],
                    |row| row.get(0),
                )
                .map_err(|err| map_db_err("Failed to check liked status", err))?;

            if exists {
                tx.execute(
                    "DELETE FROM playlist_tracks WHERE playlist_id = ?1 AND track_id = ?2",
                    params![LOCAL_LIKED_PLAYLIST_ID, track_id],
                )
                .map_err(|err| map_db_err("Failed to unlike track", err))?;
                Ok(false)
            } else {
                let next_pos: i64 = tx
                    .query_row(
                        "SELECT COALESCE(MAX(position_index) + 1, 0)
                         FROM playlist_tracks WHERE playlist_id = ?1",
                        params![LOCAL_LIKED_PLAYLIST_ID],
                        |row| row.get(0),
                    )
                    .map_err(|err| map_db_err("Failed to compute liked position", err))?;

                tx.execute(
                    "INSERT INTO playlist_tracks (playlist_id, track_id, position_index)
                     VALUES (?1, ?2, ?3)",
                    params![LOCAL_LIKED_PLAYLIST_ID, track_id, next_pos],
                )
                .map_err(|err| map_db_err("Failed to like track", err))?;
                Ok(true)
            }
        })
    }

    pub fn upsert_sync_playlist(
        &self,
        input: &UpsertSyncPlaylistInput,
    ) -> Result<String, CoreError> {
        self.db.with_tx(|tx| {
            let existing_id: Option<String> = tx
                .query_row(
                    "SELECT playlist_id FROM playlists
                     WHERE account_id = ?1 AND provider_playlist_id = ?2",
                    params![input.account_id, input.provider_playlist_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|err| map_db_err("Failed to lookup sync playlist", err))?;

            if let Some(id) = existing_id {
                tx.execute(
                    "UPDATE playlists
                     SET name = ?1, artwork_url = ?2, updated_at = datetime('now')
                     WHERE playlist_id = ?3",
                    params![input.name, input.artwork_url, id],
                )
                .map_err(|err| map_db_err("Failed to update sync playlist", err))?;
                Ok(id)
            } else {
                let id = Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO playlists (
                        playlist_id, name, source_type, account_id,
                        provider_playlist_id, artwork_url, is_system_liked
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
                    params![
                        id,
                        input.name,
                        source_type_to_str(PlaylistSourceType::Sync),
                        input.account_id,
                        input.provider_playlist_id,
                        input.artwork_url,
                    ],
                )
                .map_err(|err| map_db_err("Failed to insert sync playlist", err))?;
                Ok(id)
            }
        })
    }

    pub fn replace_tracks(&self, playlist_id: &str, track_ids: &[String]) -> Result<(), CoreError> {
        self.db.with_tx(|tx| {
            tx.execute(
                "DELETE FROM playlist_tracks WHERE playlist_id = ?1",
                params![playlist_id],
            )
            .map_err(|err| map_db_err("Failed to clear playlist tracks", err))?;

            for (idx, track_id) in track_ids.iter().enumerate() {
                tx.execute(
                    "INSERT OR REPLACE INTO playlist_tracks (playlist_id, track_id, position_index)
                     VALUES (?1, ?2, ?3)",
                    params![playlist_id, track_id, idx as i64],
                )
                .map_err(|err| map_db_err("Failed to insert playlist track", err))?;
            }
            Ok(())
        })
    }

    pub fn list_tracks(&self, playlist_id: &str) -> Result<Vec<UnifiedTrack>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT t.track_id, t.provider, t.provider_track_id, t.title, t.artist,
                            t.album, t.duration_ms, t.artwork_url, t.isrc_code, t.is_preview,
                            EXISTS(
                                SELECT 1 FROM playlist_tracks lpt
                                WHERE lpt.playlist_id = ?2 AND lpt.track_id = t.track_id
                            ) AS is_liked
                     FROM playlist_tracks pt
                     INNER JOIN tracks t ON t.track_id = pt.track_id
                     WHERE pt.playlist_id = ?1
                     ORDER BY pt.position_index ASC",
                )
                .map_err(|err| map_db_err("Failed to prepare list_tracks", err))?;

            let rows = stmt
                .query_map(params![playlist_id, LOCAL_LIKED_PLAYLIST_ID], map_track_row)
                .map_err(|err| map_db_err("Failed to query playlist tracks", err))?;

            let mut tracks = Vec::new();
            for row in rows {
                let parsed = row.map_err(|err| map_db_err("Failed to read track row", err))??;
                tracks.push(parsed);
            }
            Ok(tracks)
        })
    }

    pub fn list_all(&self, include_tracks: bool) -> Result<Vec<UnifiedPlaylist>, CoreError> {
        let mut playlists = self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT p.playlist_id, p.name, p.source_type, pa.provider,
                            (SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id = p.playlist_id) AS track_count
                     FROM playlists p
                     LEFT JOIN provider_accounts pa ON pa.account_id = p.account_id
                     ORDER BY p.is_system_liked DESC, p.created_at ASC",
                )
                .map_err(|err| map_db_err("Failed to prepare list_all playlists", err))?;

            let rows = stmt
                .query_map([], |row| {
                    let playlist_id: String = row.get(0)?;
                    let name: String = row.get(1)?;
                    let source_type_raw: String = row.get(2)?;
                    let provider_raw: Option<String> = row.get(3)?;
                    let track_count: i64 = row.get(4)?;
                    Ok((playlist_id, name, source_type_raw, provider_raw, track_count))
                })
                .map_err(|err| map_db_err("Failed to query playlists", err))?;

            let mut result = Vec::new();
            for row in rows {
                let (playlist_id, name, source_type_raw, provider_raw, track_count) =
                    row.map_err(|err| map_db_err("Failed to read playlist row", err))?;
                let provider = match provider_raw {
                    Some(raw) => Some(provider_from_str(&raw)?),
                    None => None,
                };
                result.push(UnifiedPlaylist {
                    playlist_id,
                    name,
                    source_type: source_type_from_str(&source_type_raw)?,
                    provider,
                    track_count: u32::try_from(track_count).unwrap_or(0),
                    tracks: None,
                });
            }
            Ok(result)
        })?;

        if include_tracks {
            for playlist in &mut playlists {
                playlist.tracks = Some(self.list_tracks(&playlist.playlist_id)?);
            }
        }

        Ok(playlists)
    }
}
