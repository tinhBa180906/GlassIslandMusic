use rusqlite::{params, OptionalExtension, Row};
use uuid::Uuid;

use crate::core::{CoreError, ProviderKind, UnifiedTrack};
use crate::storage::db::Database;
use crate::storage::repositories::playlists::LOCAL_LIKED_PLAYLIST_ID;
use crate::storage::repositories::{map_db_err, provider_from_str, provider_to_str};

#[derive(Debug, Clone)]
pub struct UpsertTrackInput {
    pub provider: ProviderKind,
    pub provider_track_id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub artwork_url: Option<String>,
    pub isrc_code: Option<String>,
    pub is_preview: bool,
}

pub struct TracksRepository<'a> {
    db: &'a Database,
}

impl<'a> TracksRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    /// Idempotently upserts a track keyed by `(provider, provider_track_id)` and returns its canonical `track_id`.
    pub fn upsert(&self, input: &UpsertTrackInput) -> Result<String, CoreError> {
        let candidate_id = Uuid::new_v4().to_string();
        let provider_str = provider_to_str(input.provider);

        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO tracks (
                    track_id, provider, provider_track_id, title, artist, album,
                    duration_ms, artwork_url, isrc_code, is_preview, cached_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, datetime('now'))
                 ON CONFLICT(provider, provider_track_id) DO UPDATE SET
                    title = excluded.title,
                    artist = excluded.artist,
                    album = excluded.album,
                    duration_ms = excluded.duration_ms,
                    artwork_url = excluded.artwork_url,
                    isrc_code = COALESCE(excluded.isrc_code, tracks.isrc_code),
                    is_preview = excluded.is_preview,
                    cached_at = datetime('now')",
                params![
                    candidate_id,
                    provider_str,
                    input.provider_track_id,
                    input.title,
                    input.artist,
                    input.album,
                    input.duration_ms as i64,
                    input.artwork_url,
                    input.isrc_code,
                    i32::from(input.is_preview),
                ],
            )
            .map_err(|err| map_db_err("Failed to upsert track", err))?;

            conn.query_row(
                "SELECT track_id FROM tracks WHERE provider = ?1 AND provider_track_id = ?2",
                params![provider_str, input.provider_track_id],
                |row| row.get(0),
            )
            .map_err(|err| map_db_err("Failed to fetch canonical track_id", err))
        })
    }

    pub fn get_by_id(&self, track_id: &str) -> Result<Option<UnifiedTrack>, CoreError> {
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT t.track_id, t.provider, t.provider_track_id, t.title, t.artist,
                        t.album, t.duration_ms, t.artwork_url, t.isrc_code, t.is_preview,
                        EXISTS(
                            SELECT 1 FROM playlist_tracks pt
                            WHERE pt.playlist_id = ?2 AND pt.track_id = t.track_id
                        ) AS is_liked
                 FROM tracks t
                 WHERE t.track_id = ?1",
                params![track_id, LOCAL_LIKED_PLAYLIST_ID],
                map_track_row,
            )
            .optional()
            .map_err(|err| map_db_err("Failed to get track by id", err))?
            .transpose()
        })
    }

    pub fn get_by_provider_track_id(
        &self,
        provider: ProviderKind,
        provider_track_id: &str,
    ) -> Result<Option<UnifiedTrack>, CoreError> {
        let provider_str = provider_to_str(provider);
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT t.track_id, t.provider, t.provider_track_id, t.title, t.artist,
                        t.album, t.duration_ms, t.artwork_url, t.isrc_code, t.is_preview,
                        EXISTS(
                            SELECT 1 FROM playlist_tracks pt
                            WHERE pt.playlist_id = ?3 AND pt.track_id = t.track_id
                        ) AS is_liked
                 FROM tracks t
                 WHERE t.provider = ?1 AND t.provider_track_id = ?2",
                params![provider_str, provider_track_id, LOCAL_LIKED_PLAYLIST_ID],
                map_track_row,
            )
            .optional()
            .map_err(|err| map_db_err("Failed to get track by provider key", err))?
            .transpose()
        })
    }

    pub fn find_by_isrc(&self, isrc_code: &str) -> Result<Vec<UnifiedTrack>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT t.track_id, t.provider, t.provider_track_id, t.title, t.artist,
                            t.album, t.duration_ms, t.artwork_url, t.isrc_code, t.is_preview,
                            EXISTS(
                                SELECT 1 FROM playlist_tracks pt
                                WHERE pt.playlist_id = ?2 AND pt.track_id = t.track_id
                            ) AS is_liked
                     FROM tracks t
                     WHERE t.isrc_code = ?1",
                )
                .map_err(|err| map_db_err("Failed to prepare find_by_isrc", err))?;

            let rows = stmt
                .query_map(params![isrc_code, LOCAL_LIKED_PLAYLIST_ID], map_track_row)
                .map_err(|err| map_db_err("Failed to execute find_by_isrc", err))?;

            let mut tracks = Vec::new();
            for row in rows {
                let parsed = row.map_err(|err| map_db_err("Failed to read track row", err))??;
                tracks.push(parsed);
            }
            Ok(tracks)
        })
    }

    pub fn update_dominant_color_hex(
        &self,
        track_id: &str,
        dominant_color_hex: Option<&str>,
    ) -> Result<bool, CoreError> {
        self.db.with_conn(|conn| {
            let updated = conn
                .execute(
                    "UPDATE tracks SET dominant_color_hex = ?1 WHERE track_id = ?2",
                    params![dominant_color_hex, track_id],
                )
                .map_err(|err| map_db_err("Failed to update dominant_color_hex", err))?;
            Ok(updated > 0)
        })
    }
}

pub(crate) fn map_track_row(row: &Row<'_>) -> rusqlite::Result<Result<UnifiedTrack, CoreError>> {
    let track_id: String = row.get(0)?;
    let provider_raw: String = row.get(1)?;
    let provider_track_id: String = row.get(2)?;
    let title: String = row.get(3)?;
    let artist: String = row.get(4)?;
    let album: Option<String> = row.get(5)?;
    let duration_ms: i64 = row.get(6)?;
    let artwork_url: Option<String> = row.get(7)?;
    let isrc_code: Option<String> = row.get(8)?;
    let is_preview: i32 = row.get(9)?;
    let is_liked: i32 = row.get(10)?;

    Ok((|| {
        Ok(UnifiedTrack {
            track_id,
            provider: provider_from_str(&provider_raw)?,
            provider_track_id,
            title,
            artist,
            album,
            duration_ms: u64::try_from(duration_ms)
                .map_err(|err| CoreError::Database(format!("Negative duration_ms: {err}")))?,
            artwork_url,
            isrc_code,
            is_preview: is_preview != 0,
            is_liked: is_liked != 0,
        })
    })())
}
