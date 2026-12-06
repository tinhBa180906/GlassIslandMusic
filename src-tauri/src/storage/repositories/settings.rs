use rusqlite::{params, ErrorCode as SqliteErrorCode, OptionalExtension};

use crate::core::{AppSetting, CoreError, HotkeyBinding, SettingCategory};
use crate::storage::db::Database;
use crate::storage::repositories::{
    map_db_err, setting_category_from_str, setting_category_to_str,
};

pub struct SettingsRepository<'a> {
    db: &'a Database,
}

impl<'a> SettingsRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn get_all(&self) -> Result<Vec<AppSetting>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT setting_key, value, category, updated_at
                     FROM app_settings
                     ORDER BY setting_key ASC",
                )
                .map_err(|err| map_db_err("Failed to prepare app_settings query", err))?;

            let rows = stmt
                .query_map([], |row| {
                    let setting_key: String = row.get(0)?;
                    let value: String = row.get(1)?;
                    let category_raw: String = row.get(2)?;
                    let updated_at: String = row.get(3)?;
                    Ok((setting_key, value, category_raw, updated_at))
                })
                .map_err(|err| map_db_err("Failed to query app_settings", err))?;

            let mut settings = Vec::new();
            for row in rows {
                let (setting_key, value, category_raw, updated_at) =
                    row.map_err(|err| map_db_err("Failed to read app_settings row", err))?;
                settings.push(AppSetting {
                    setting_key,
                    value,
                    category: setting_category_from_str(&category_raw)?,
                    updated_at,
                });
            }
            Ok(settings)
        })
    }

    pub fn get_by_key(&self, key: &str) -> Result<Option<AppSetting>, CoreError> {
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT setting_key, value, category, updated_at
                 FROM app_settings
                 WHERE setting_key = ?1",
                params![key],
                |row| {
                    let setting_key: String = row.get(0)?;
                    let value: String = row.get(1)?;
                    let category_raw: String = row.get(2)?;
                    let updated_at: String = row.get(3)?;
                    Ok((setting_key, value, category_raw, updated_at))
                },
            )
            .optional()
            .map_err(|err| map_db_err("Failed to query setting by key", err))?
            .map(|(setting_key, value, category_raw, updated_at)| {
                Ok(AppSetting {
                    setting_key,
                    value,
                    category: setting_category_from_str(&category_raw)?,
                    updated_at,
                })
            })
            .transpose()
        })
    }

    pub fn upsert(
        &self,
        key: &str,
        value: &str,
        category: SettingCategory,
    ) -> Result<(), CoreError> {
        let cat_str = setting_category_to_str(category);
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO app_settings (setting_key, value, category, updated_at)
                 VALUES (?1, ?2, ?3, datetime('now'))
                 ON CONFLICT(setting_key) DO UPDATE SET
                    value = excluded.value,
                    category = excluded.category,
                    updated_at = datetime('now')",
                params![key, value, cat_str],
            )
            .map_err(|err| map_db_err("Failed to upsert app_setting", err))?;
            Ok(())
        })
    }

    pub fn list_hotkeys(&self) -> Result<Vec<HotkeyBinding>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT action_id, shortcut, enabled
                     FROM hotkey_bindings
                     ORDER BY action_id ASC",
                )
                .map_err(|err| map_db_err("Failed to prepare hotkey_bindings query", err))?;

            let rows = stmt
                .query_map([], |row| {
                    let action_id: String = row.get(0)?;
                    let shortcut: String = row.get(1)?;
                    let enabled: i32 = row.get(2)?;
                    Ok(HotkeyBinding {
                        action_id,
                        shortcut,
                        enabled: enabled != 0,
                    })
                })
                .map_err(|err| map_db_err("Failed to query hotkey_bindings", err))?;

            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|err| map_db_err("Failed to read hotkey_binding row", err))
        })
    }

    pub fn upsert_hotkey(&self, binding: &HotkeyBinding) -> Result<(), CoreError> {
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO hotkey_bindings (action_id, shortcut, enabled, updated_at)
                 VALUES (?1, ?2, ?3, datetime('now'))
                 ON CONFLICT(action_id) DO UPDATE SET
                    shortcut = excluded.shortcut,
                    enabled = excluded.enabled,
                    updated_at = datetime('now')",
                params![
                    binding.action_id,
                    binding.shortcut,
                    i32::from(binding.enabled),
                ],
            )
            .map_err(|err| match &err {
                rusqlite::Error::SqliteFailure(sqlite_err, _)
                    if sqlite_err.code == SqliteErrorCode::ConstraintViolation =>
                {
                    CoreError::HotkeyConflict(format!(
                        "Hotkey '{}' is already bound to another action",
                        binding.shortcut
                    ))
                }
                _ => map_db_err("Failed to upsert hotkey_binding", err),
            })?;
            Ok(())
        })
    }
}
