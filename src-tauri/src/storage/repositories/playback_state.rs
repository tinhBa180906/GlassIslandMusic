use rusqlite::params;

use crate::core::{CoreError, PlaybackStateRecord, RepeatMode};
use crate::storage::db::Database;
use crate::storage::repositories::{map_db_err, repeat_mode_from_str, repeat_mode_to_str};

#[derive(Debug, Clone)]
pub struct UpdatePlaybackStateInput {
    pub current_queue_item_id: Option<String>,
    pub position_ms: u64,
    pub volume_pct: u8,
    pub is_muted: bool,
    pub shuffle_mode: bool,
    pub repeat_mode: RepeatMode,
}

pub struct PlaybackStateRepository<'a> {
    db: &'a Database,
}

impl<'a> PlaybackStateRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn get(&self) -> Result<PlaybackStateRecord, CoreError> {
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT state_id, current_queue_item_id, position_ms, volume_pct,
                        is_muted, shuffle_mode, repeat_mode, updated_at
                 FROM playback_state
                 WHERE state_id = 1",
                [],
                |row| {
                    let state_id: i64 = row.get(0)?;
                    let current_queue_item_id: Option<String> = row.get(1)?;
                    let position_ms: i64 = row.get(2)?;
                    let volume_pct: i64 = row.get(3)?;
                    let is_muted: i32 = row.get(4)?;
                    let shuffle_mode: i32 = row.get(5)?;
                    let repeat_mode_raw: String = row.get(6)?;
                    let updated_at: String = row.get(7)?;
                    Ok((
                        state_id,
                        current_queue_item_id,
                        position_ms,
                        volume_pct,
                        is_muted,
                        shuffle_mode,
                        repeat_mode_raw,
                        updated_at,
                    ))
                },
            )
            .map_err(|err| map_db_err("Failed to query playback_state", err))
            .and_then(
                |(
                    state_id,
                    current_queue_item_id,
                    position_ms,
                    volume_pct,
                    is_muted,
                    shuffle_mode,
                    repeat_mode_raw,
                    updated_at,
                )| {
                    Ok(PlaybackStateRecord {
                        state_id: u8::try_from(state_id).unwrap_or(1),
                        current_queue_item_id,
                        position_ms: u64::try_from(position_ms).unwrap_or(0),
                        volume_pct: u8::try_from(volume_pct).unwrap_or(80),
                        is_muted: is_muted != 0,
                        shuffle_mode: shuffle_mode != 0,
                        repeat_mode: repeat_mode_from_str(&repeat_mode_raw)?,
                        updated_at,
                    })
                },
            )
        })
    }

    pub fn update(&self, input: &UpdatePlaybackStateInput) -> Result<(), CoreError> {
        if input.volume_pct > 100 {
            return Err(CoreError::Validation(format!(
                "volume_pct must be between 0 and 100, got {}",
                input.volume_pct
            )));
        }

        let repeat_str = repeat_mode_to_str(input.repeat_mode);
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE playback_state
                 SET current_queue_item_id = ?1,
                     position_ms = ?2,
                     volume_pct = ?3,
                     is_muted = ?4,
                     shuffle_mode = ?5,
                     repeat_mode = ?6,
                     updated_at = datetime('now')
                 WHERE state_id = 1",
                params![
                    input.current_queue_item_id,
                    input.position_ms as i64,
                    i64::from(input.volume_pct),
                    i32::from(input.is_muted),
                    i32::from(input.shuffle_mode),
                    repeat_str,
                ],
            )
            .map_err(|err| map_db_err("Failed to update playback_state", err))?;
            Ok(())
        })
    }

    /// Lightweight update intended for throttled 5-second position persistence (`FR-E01`).
    pub fn update_position(&self, position_ms: u64) -> Result<(), CoreError> {
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE playback_state
                 SET position_ms = ?1, updated_at = datetime('now')
                 WHERE state_id = 1",
                params![position_ms as i64],
            )
            .map_err(|err| map_db_err("Failed to update playback position", err))?;
            Ok(())
        })
    }
}
