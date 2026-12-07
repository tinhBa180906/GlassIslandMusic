use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::core::CoreError;
use crate::storage::db::Database;
use crate::storage::repositories::map_db_err;

pub const MAX_CLIPBOARD_CHARS: usize = 65_536;
pub const MAX_UNPINNED_CLIPBOARD_ITEMS: usize = 100;
pub const MAX_NOTE_TITLE_CHARS: usize = 160;
pub const MAX_NOTE_BODY_CHARS: usize = 32_768;
pub const MAX_REMINDER_TITLE_CHARS: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipboardItem {
    pub id: String,
    pub content: String,
    pub content_hash: String,
    pub pinned: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoteItem {
    pub id: String,
    pub title: String,
    pub body: String,
    pub pinned: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReminderItem {
    pub id: String,
    pub title: String,
    pub trigger_at: i64,
    pub triggered: bool,
    pub created_at: i64,
}

pub fn hash_clipboard_content(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

pub struct ClipboardRepository<'a> {
    db: &'a Database,
}

impl<'a> ClipboardRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn list(&self) -> Result<Vec<ClipboardItem>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT id, content, content_hash, pinned, created_at, updated_at
                     FROM clipboard_items
                     ORDER BY pinned DESC, updated_at DESC",
                )
                .map_err(|err| map_db_err("prepare clipboard list", err))?;

            let rows = stmt
                .query_map([], map_clipboard_row)
                .map_err(|err| map_db_err("query clipboard list", err))?;

            let mut items = Vec::new();
            for row in rows {
                items.push(row.map_err(|err| map_db_err("decode clipboard row", err))?);
            }
            Ok(items)
        })
    }

    pub fn get_by_id(&self, id: &str) -> Result<Option<ClipboardItem>, CoreError> {
        let trimmed = id.trim();
        if trimmed.is_empty() {
            return Err(CoreError::Validation(
                "Clipboard item id cannot be empty".to_owned(),
            ));
        }
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT id, content, content_hash, pinned, created_at, updated_at
                 FROM clipboard_items
                 WHERE id = ?1",
                params![trimmed],
                map_clipboard_row,
            )
            .optional()
            .map_err(|err| map_db_err("get clipboard item", err))
        })
    }

    /// Inserts or deduplicates (moving matching content to top) and enforces the 100-item
    /// unpinned retention cap.
    pub fn record_capture(&self, content: &str) -> Result<Option<ClipboardItem>, CoreError> {
        let char_len = content.chars().count();
        if char_len == 0 || char_len > MAX_CLIPBOARD_CHARS || content.trim().is_empty() {
            return Ok(None);
        }

        let content_hash = hash_clipboard_content(content);
        let now = chrono::Utc::now().timestamp_millis();

        self.db.with_tx(|tx| {
            let existing = tx
                .query_row(
                    "SELECT id, content, content_hash, pinned, created_at, updated_at
                     FROM clipboard_items
                     WHERE content_hash = ?1
                     ORDER BY updated_at DESC
                     LIMIT 1",
                    params![content_hash],
                    map_clipboard_row,
                )
                .optional()
                .map_err(|err| map_db_err("lookup clipboard duplicate", err))?;

            let item = if let Some(prev) = existing {
                tx.execute(
                    "UPDATE clipboard_items SET updated_at = ?1 WHERE id = ?2",
                    params![now, prev.id],
                )
                .map_err(|err| map_db_err("bump duplicate clipboard item", err))?;
                ClipboardItem {
                    updated_at: now,
                    ..prev
                }
            } else {
                let fresh = ClipboardItem {
                    id: Uuid::new_v4().to_string(),
                    content: content.to_owned(),
                    content_hash,
                    pinned: false,
                    created_at: now,
                    updated_at: now,
                };
                tx.execute(
                    "INSERT INTO clipboard_items (id, content, content_hash, pinned, created_at, updated_at)
                     VALUES (?1, ?2, ?3, 0, ?4, ?5)",
                    params![
                        fresh.id,
                        fresh.content,
                        fresh.content_hash,
                        fresh.created_at,
                        fresh.updated_at,
                    ],
                )
                .map_err(|err| map_db_err("insert clipboard item", err))?;
                fresh
            };

            // Enforce 100-item unpinned retention cap
            tx.execute(
                "DELETE FROM clipboard_items
                 WHERE pinned = 0 AND id NOT IN (
                     SELECT id FROM clipboard_items
                     WHERE pinned = 0
                     ORDER BY updated_at DESC
                     LIMIT ?1
                 )",
                params![MAX_UNPINNED_CLIPBOARD_ITEMS as i64],
            )
            .map_err(|err| map_db_err("prune unpinned clipboard items", err))?;

            Ok(Some(item))
        })
    }

    pub fn toggle_pin(&self, id: &str) -> Result<ClipboardItem, CoreError> {
        let trimmed = id.trim();
        if trimmed.is_empty() {
            return Err(CoreError::Validation(
                "Clipboard item id cannot be empty".to_owned(),
            ));
        }

        self.db.with_tx(|tx| {
            let existing = tx
                .query_row(
                    "SELECT id, content, content_hash, pinned, created_at, updated_at
                     FROM clipboard_items
                     WHERE id = ?1",
                    params![trimmed],
                    map_clipboard_row,
                )
                .optional()
                .map_err(|err| map_db_err("select clipboard item for pin", err))?
                .ok_or_else(|| {
                    CoreError::NotFound(format!("Clipboard item not found: {trimmed}"))
                })?;

            let next_pinned = !existing.pinned;
            tx.execute(
                "UPDATE clipboard_items SET pinned = ?1 WHERE id = ?2",
                params![i32::from(next_pinned), trimmed],
            )
            .map_err(|err| map_db_err("toggle clipboard pin", err))?;

            Ok(ClipboardItem {
                pinned: next_pinned,
                ..existing
            })
        })
    }

    pub fn delete(&self, id: &str) -> Result<(), CoreError> {
        let trimmed = id.trim();
        if trimmed.is_empty() {
            return Err(CoreError::Validation(
                "Clipboard item id cannot be empty".to_owned(),
            ));
        }
        self.db.with_conn(|conn| {
            let affected = conn
                .execute(
                    "DELETE FROM clipboard_items WHERE id = ?1",
                    params![trimmed],
                )
                .map_err(|err| map_db_err("delete clipboard item", err))?;
            if affected == 0 {
                return Err(CoreError::NotFound(format!(
                    "Clipboard item not found: {trimmed}"
                )));
            }
            Ok(())
        })
    }

    pub fn clear_unpinned(&self) -> Result<u64, CoreError> {
        self.db.with_conn(|conn| {
            let deleted = conn
                .execute("DELETE FROM clipboard_items WHERE pinned = 0", [])
                .map_err(|err| map_db_err("clear unpinned clipboard items", err))?;
            Ok(deleted as u64)
        })
    }
}

pub struct NotesRepository<'a> {
    db: &'a Database,
}

impl<'a> NotesRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn list(&self) -> Result<Vec<NoteItem>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT id, title, body, pinned, created_at, updated_at
                     FROM notes
                     ORDER BY pinned DESC, updated_at DESC",
                )
                .map_err(|err| map_db_err("prepare notes list", err))?;
            let rows = stmt
                .query_map([], map_note_row)
                .map_err(|err| map_db_err("query notes list", err))?;
            let mut items = Vec::new();
            for row in rows {
                items.push(row.map_err(|err| map_db_err("decode note row", err))?);
            }
            Ok(items)
        })
    }

    pub fn create(&self, title: &str, body: &str) -> Result<NoteItem, CoreError> {
        let trimmed_title = title.trim();
        let final_title = if trimmed_title.is_empty() {
            "Untitled Note"
        } else {
            trimmed_title
        };
        if final_title.chars().count() > MAX_NOTE_TITLE_CHARS {
            return Err(CoreError::Validation(format!(
                "Note title exceeds {MAX_NOTE_TITLE_CHARS} characters"
            )));
        }
        if body.chars().count() > MAX_NOTE_BODY_CHARS {
            return Err(CoreError::Validation(format!(
                "Note body exceeds {MAX_NOTE_BODY_CHARS} characters"
            )));
        }

        let now = chrono::Utc::now().timestamp_millis();
        let item = NoteItem {
            id: Uuid::new_v4().to_string(),
            title: final_title.to_owned(),
            body: body.to_owned(),
            pinned: false,
            created_at: now,
            updated_at: now,
        };

        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO notes (id, title, body, pinned, created_at, updated_at)
                 VALUES (?1, ?2, ?3, 0, ?4, ?5)",
                params![
                    item.id,
                    item.title,
                    item.body,
                    item.created_at,
                    item.updated_at
                ],
            )
            .map_err(|err| map_db_err("insert note", err))?;
            Ok(item)
        })
    }

    pub fn update(&self, id: &str, title: &str, body: &str) -> Result<NoteItem, CoreError> {
        let trimmed_id = id.trim();
        if trimmed_id.is_empty() {
            return Err(CoreError::Validation("Note id cannot be empty".to_owned()));
        }
        let final_title = if title.trim().is_empty() {
            "Untitled Note"
        } else {
            title.trim()
        };
        if final_title.chars().count() > MAX_NOTE_TITLE_CHARS {
            return Err(CoreError::Validation(format!(
                "Note title exceeds {MAX_NOTE_TITLE_CHARS} characters"
            )));
        }
        if body.chars().count() > MAX_NOTE_BODY_CHARS {
            return Err(CoreError::Validation(format!(
                "Note body exceeds {MAX_NOTE_BODY_CHARS} characters"
            )));
        }

        let now = chrono::Utc::now().timestamp_millis();
        self.db.with_tx(|tx| {
            let existing = tx
                .query_row(
                    "SELECT id, title, body, pinned, created_at, updated_at
                     FROM notes
                     WHERE id = ?1",
                    params![trimmed_id],
                    map_note_row,
                )
                .optional()
                .map_err(|err| map_db_err("select note for update", err))?
                .ok_or_else(|| CoreError::NotFound(format!("Note not found: {trimmed_id}")))?;

            tx.execute(
                "UPDATE notes SET title = ?1, body = ?2, updated_at = ?3 WHERE id = ?4",
                params![final_title, body, now, trimmed_id],
            )
            .map_err(|err| map_db_err("update note", err))?;

            Ok(NoteItem {
                title: final_title.to_owned(),
                body: body.to_owned(),
                updated_at: now,
                ..existing
            })
        })
    }

    pub fn toggle_pin(&self, id: &str) -> Result<NoteItem, CoreError> {
        let trimmed_id = id.trim();
        if trimmed_id.is_empty() {
            return Err(CoreError::Validation("Note id cannot be empty".to_owned()));
        }
        self.db.with_tx(|tx| {
            let existing = tx
                .query_row(
                    "SELECT id, title, body, pinned, created_at, updated_at
                     FROM notes
                     WHERE id = ?1",
                    params![trimmed_id],
                    map_note_row,
                )
                .optional()
                .map_err(|err| map_db_err("select note for pin", err))?
                .ok_or_else(|| CoreError::NotFound(format!("Note not found: {trimmed_id}")))?;

            let next_pinned = !existing.pinned;
            tx.execute(
                "UPDATE notes SET pinned = ?1 WHERE id = ?2",
                params![i32::from(next_pinned), trimmed_id],
            )
            .map_err(|err| map_db_err("toggle note pin", err))?;

            Ok(NoteItem {
                pinned: next_pinned,
                ..existing
            })
        })
    }

    pub fn delete(&self, id: &str) -> Result<(), CoreError> {
        let trimmed_id = id.trim();
        if trimmed_id.is_empty() {
            return Err(CoreError::Validation("Note id cannot be empty".to_owned()));
        }
        self.db.with_conn(|conn| {
            let affected = conn
                .execute("DELETE FROM notes WHERE id = ?1", params![trimmed_id])
                .map_err(|err| map_db_err("delete note", err))?;
            if affected == 0 {
                return Err(CoreError::NotFound(format!("Note not found: {trimmed_id}")));
            }
            Ok(())
        })
    }
}

pub struct RemindersRepository<'a> {
    db: &'a Database,
}

impl<'a> RemindersRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn list(&self) -> Result<Vec<ReminderItem>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT id, title, trigger_at, triggered, created_at
                     FROM reminders
                     ORDER BY triggered ASC, trigger_at ASC",
                )
                .map_err(|err| map_db_err("prepare reminders list", err))?;
            let rows = stmt
                .query_map([], map_reminder_row)
                .map_err(|err| map_db_err("query reminders list", err))?;
            let mut items = Vec::new();
            for row in rows {
                items.push(row.map_err(|err| map_db_err("decode reminder row", err))?);
            }
            Ok(items)
        })
    }

    pub fn create(&self, title: &str, trigger_at: i64) -> Result<ReminderItem, CoreError> {
        let trimmed = title.trim();
        if trimmed.is_empty() {
            return Err(CoreError::Validation(
                "Reminder title cannot be empty".to_owned(),
            ));
        }
        if trimmed.chars().count() > MAX_REMINDER_TITLE_CHARS {
            return Err(CoreError::Validation(format!(
                "Reminder title exceeds {MAX_REMINDER_TITLE_CHARS} characters"
            )));
        }

        let item = ReminderItem {
            id: Uuid::new_v4().to_string(),
            title: trimmed.to_owned(),
            trigger_at,
            triggered: false,
            created_at: chrono::Utc::now().timestamp_millis(),
        };

        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO reminders (id, title, trigger_at, triggered, created_at)
                 VALUES (?1, ?2, ?3, 0, ?4)",
                params![item.id, item.title, item.trigger_at, item.created_at],
            )
            .map_err(|err| map_db_err("insert reminder", err))?;
            Ok(item)
        })
    }

    pub fn mark_triggered(&self, id: &str) -> Result<ReminderItem, CoreError> {
        let trimmed_id = id.trim();
        if trimmed_id.is_empty() {
            return Err(CoreError::Validation(
                "Reminder id cannot be empty".to_owned(),
            ));
        }
        self.db.with_tx(|tx| {
            let existing = tx
                .query_row(
                    "SELECT id, title, trigger_at, triggered, created_at
                     FROM reminders
                     WHERE id = ?1",
                    params![trimmed_id],
                    map_reminder_row,
                )
                .optional()
                .map_err(|err| map_db_err("select reminder", err))?
                .ok_or_else(|| CoreError::NotFound(format!("Reminder not found: {trimmed_id}")))?;

            tx.execute(
                "UPDATE reminders SET triggered = 1 WHERE id = ?1",
                params![trimmed_id],
            )
            .map_err(|err| map_db_err("mark reminder triggered", err))?;

            Ok(ReminderItem {
                triggered: true,
                ..existing
            })
        })
    }

    pub fn snooze(&self, id: &str, new_trigger_at: i64) -> Result<ReminderItem, CoreError> {
        let trimmed_id = id.trim();
        if trimmed_id.is_empty() {
            return Err(CoreError::Validation(
                "Reminder id cannot be empty".to_owned(),
            ));
        }
        self.db.with_tx(|tx| {
            let existing = tx
                .query_row(
                    "SELECT id, title, trigger_at, triggered, created_at
                     FROM reminders
                     WHERE id = ?1",
                    params![trimmed_id],
                    map_reminder_row,
                )
                .optional()
                .map_err(|err| map_db_err("select reminder for snooze", err))?
                .ok_or_else(|| CoreError::NotFound(format!("Reminder not found: {trimmed_id}")))?;

            tx.execute(
                "UPDATE reminders SET trigger_at = ?1, triggered = 0 WHERE id = ?2",
                params![new_trigger_at, trimmed_id],
            )
            .map_err(|err| map_db_err("snooze reminder", err))?;

            Ok(ReminderItem {
                trigger_at: new_trigger_at,
                triggered: false,
                ..existing
            })
        })
    }

    pub fn delete(&self, id: &str) -> Result<(), CoreError> {
        let trimmed_id = id.trim();
        if trimmed_id.is_empty() {
            return Err(CoreError::Validation(
                "Reminder id cannot be empty".to_owned(),
            ));
        }
        self.db.with_conn(|conn| {
            let affected = conn
                .execute("DELETE FROM reminders WHERE id = ?1", params![trimmed_id])
                .map_err(|err| map_db_err("delete reminder", err))?;
            if affected == 0 {
                return Err(CoreError::NotFound(format!(
                    "Reminder not found: {trimmed_id}"
                )));
            }
            Ok(())
        })
    }
}

fn map_clipboard_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ClipboardItem> {
    let pinned_int: i64 = row.get(3)?;
    Ok(ClipboardItem {
        id: row.get(0)?,
        content: row.get(1)?,
        content_hash: row.get(2)?,
        pinned: pinned_int != 0,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
    })
}

fn map_note_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteItem> {
    let pinned_int: i64 = row.get(3)?;
    Ok(NoteItem {
        id: row.get(0)?,
        title: row.get(1)?,
        body: row.get(2)?,
        pinned: pinned_int != 0,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
    })
}

fn map_reminder_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ReminderItem> {
    let triggered_int: i64 = row.get(3)?;
    Ok(ReminderItem {
        id: row.get(0)?,
        title: row.get(1)?,
        trigger_at: row.get(2)?,
        triggered: triggered_int != 0,
        created_at: row.get(4)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clipboard_dedupe_pin_retention_cap_and_clear_unpinned() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let repo = ClipboardRepository::new(&db);

        // Blank ignored
        assert!(repo.record_capture("   ").expect("blank").is_none());

        let first = repo
            .record_capture("hello world")
            .expect("record first")
            .expect("item");
        let pinned = repo.toggle_pin(&first.id).expect("pin first");
        assert!(pinned.pinned);

        // Dedupe bumps existing item rather than duplicating
        let dup = repo
            .record_capture("hello world")
            .expect("record dup")
            .expect("dup item");
        assert_eq!(dup.id, first.id);

        // Insert 105 unpinned entries -> cap keeps 100 unpinned + 1 pinned = 101
        for i in 0..105 {
            repo.record_capture(&format!("clip-{i}"))
                .expect("record clip");
        }
        let all = repo.list().expect("list all");
        assert_eq!(all.len(), 101);
        assert_eq!(all[0].id, first.id); // pinned stays first

        let cleared = repo.clear_unpinned().expect("clear unpinned");
        assert_eq!(cleared, 100);
        let remaining = repo.list().expect("list remaining");
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, first.id);

        repo.delete(&first.id).expect("delete pinned");
        assert!(repo.list().expect("empty").is_empty());
    }

    #[test]
    fn notes_crud_and_pin_ordering() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let repo = NotesRepository::new(&db);

        let n1 = repo.create("Meeting", "- Ship v2.1").expect("create n1");
        let n2 = repo.create("Ideas", "Liquid glass").expect("create n2");

        let updated = repo
            .update(&n1.id, "Sprint Review", "- Ship v2.1\n- Verify tests")
            .expect("update n1");
        assert_eq!(updated.title, "Sprint Review");
        assert!(updated.body.contains("Verify tests"));

        let pinned = repo.toggle_pin(&n2.id).expect("pin n2");
        assert!(pinned.pinned);

        let listed = repo.list().expect("list notes");
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, n2.id);

        repo.delete(&n1.id).expect("delete n1");
        assert_eq!(repo.list().expect("after delete").len(), 1);
    }

    #[test]
    fn reminders_lifecycle_trigger_and_snooze() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let repo = RemindersRepository::new(&db);

        assert!(matches!(
            repo.create("   ", 1_000),
            Err(CoreError::Validation(_))
        ));

        let r1 = repo.create("Drink water", 10_000).expect("create r1");
        assert!(!r1.triggered);

        let trig = repo.mark_triggered(&r1.id).expect("trigger r1");
        assert!(trig.triggered);

        let snoozed = repo.snooze(&r1.id, 20_000).expect("snooze r1");
        assert!(!snoozed.triggered);
        assert_eq!(snoozed.trigger_at, 20_000);

        repo.delete(&r1.id).expect("delete r1");
        assert!(repo.list().expect("empty reminders").is_empty());
    }
}
