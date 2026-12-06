use rusqlite::{params, OptionalExtension};

use crate::core::{CoreError, CrossMatchMapping, CrossMatchMethod};
use crate::storage::db::Database;
use crate::storage::repositories::{
    cross_match_method_from_str, cross_match_method_to_str, map_db_err,
};

#[derive(Debug, Clone)]
pub struct UpsertCrossMatchInput {
    pub source_track_id: String,
    pub target_track_id: String,
    pub match_method: CrossMatchMethod,
    pub confidence: f32,
    pub verified_by_user: bool,
}

pub struct CrossMatchRepository<'a> {
    db: &'a Database,
}

impl<'a> CrossMatchRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn get_by_source_track_id(
        &self,
        source_track_id: &str,
    ) -> Result<Option<CrossMatchMapping>, CoreError> {
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT source_track_id, target_track_id, match_method, confidence, created_at
                 FROM cross_match_mappings
                 WHERE source_track_id = ?1",
                params![source_track_id],
                |row| {
                    let src: String = row.get(0)?;
                    let dst: String = row.get(1)?;
                    let method_raw: String = row.get(2)?;
                    let confidence: f64 = row.get(3)?;
                    let created_at: String = row.get(4)?;
                    Ok((src, dst, method_raw, confidence, created_at))
                },
            )
            .optional()
            .map_err(|err| map_db_err("Failed to query cross_match_mappings", err))?
            .map(|(src, dst, method_raw, confidence, created_at)| {
                Ok(CrossMatchMapping {
                    source_track_id: src,
                    target_track_id: dst,
                    match_method: cross_match_method_from_str(&method_raw)?,
                    confidence: confidence as f32,
                    created_at,
                })
            })
            .transpose()
        })
    }

    /// Upserts a cross-match mapping while protecting `verified_by_user = 1` overrides
    /// from being overwritten by automatic matchers (`verified_by_user = false`).
    pub fn upsert(&self, input: &UpsertCrossMatchInput) -> Result<(), CoreError> {
        let method_str = cross_match_method_to_str(input.match_method);
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO cross_match_mappings (
                    source_track_id, target_track_id, match_method, confidence, verified_by_user
                 ) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(source_track_id) DO UPDATE SET
                    target_track_id = CASE
                        WHEN cross_match_mappings.verified_by_user = 1 AND excluded.verified_by_user = 0
                            THEN cross_match_mappings.target_track_id
                        ELSE excluded.target_track_id
                    END,
                    match_method = CASE
                        WHEN cross_match_mappings.verified_by_user = 1 AND excluded.verified_by_user = 0
                            THEN cross_match_mappings.match_method
                        ELSE excluded.match_method
                    END,
                    confidence = CASE
                        WHEN cross_match_mappings.verified_by_user = 1 AND excluded.verified_by_user = 0
                            THEN cross_match_mappings.confidence
                        ELSE excluded.confidence
                    END,
                    verified_by_user = MAX(cross_match_mappings.verified_by_user, excluded.verified_by_user)",
                params![
                    input.source_track_id,
                    input.target_track_id,
                    method_str,
                    f64::from(input.confidence),
                    i32::from(input.verified_by_user),
                ],
            )
            .map_err(|err| map_db_err("Failed to upsert cross_match_mapping", err))?;
            Ok(())
        })
    }

    pub fn delete(&self, source_track_id: &str) -> Result<bool, CoreError> {
        self.db.with_conn(|conn| {
            let deleted = conn
                .execute(
                    "DELETE FROM cross_match_mappings WHERE source_track_id = ?1",
                    params![source_track_id],
                )
                .map_err(|err| map_db_err("Failed to delete cross_match_mapping", err))?;
            Ok(deleted > 0)
        })
    }
}
