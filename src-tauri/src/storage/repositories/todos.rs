use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::core::CoreError;
use crate::storage::db::Database;
use crate::storage::repositories::map_db_err;

pub const MAX_TODO_TITLE_CHARS: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TodoItem {
    pub id: String,
    pub title: String,
    pub completed: bool,
    pub due_date: Option<String>,
    pub created_at: i64,
    pub completed_at: Option<i64>,
}

pub struct TodosRepository<'a> {
    db: &'a Database,
}

impl<'a> TodosRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn list(&self) -> Result<Vec<TodoItem>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT id, title, completed, due_date, created_at, completed_at
                     FROM todos
                     ORDER BY completed ASC, created_at DESC",
                )
                .map_err(|err| map_db_err("prepare todos list", err))?;

            let rows = stmt
                .query_map([], map_todo_row)
                .map_err(|err| map_db_err("query todos list", err))?;

            let mut items = Vec::new();
            for row in rows {
                items.push(row.map_err(|err| map_db_err("decode todo row", err))?);
            }
            Ok(items)
        })
    }

    pub fn create(&self, title: &str, due_date: Option<&str>) -> Result<TodoItem, CoreError> {
        let trimmed = title.trim();
        if trimmed.is_empty() {
            return Err(CoreError::Validation(
                "Todo title cannot be empty".to_owned(),
            ));
        }
        if trimmed.chars().count() > MAX_TODO_TITLE_CHARS {
            return Err(CoreError::Validation(format!(
                "Todo title exceeds {MAX_TODO_TITLE_CHARS} characters"
            )));
        }

        let normalized_due = normalize_due_date(due_date)?;
        let item = TodoItem {
            id: Uuid::new_v4().to_string(),
            title: trimmed.to_owned(),
            completed: false,
            due_date: normalized_due,
            created_at: chrono::Utc::now().timestamp_millis(),
            completed_at: None,
        };

        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO todos (id, title, completed, due_date, created_at, completed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    item.id,
                    item.title,
                    i32::from(item.completed),
                    item.due_date,
                    item.created_at,
                    item.completed_at,
                ],
            )
            .map_err(|err| map_db_err("insert todo", err))?;
            Ok(item)
        })
    }

    pub fn toggle(&self, id: &str) -> Result<TodoItem, CoreError> {
        let trimmed_id = id.trim();
        if trimmed_id.is_empty() {
            return Err(CoreError::Validation("Todo id cannot be empty".to_owned()));
        }

        self.db.with_tx(|tx| {
            let existing = tx
                .query_row(
                    "SELECT id, title, completed, due_date, created_at, completed_at
                     FROM todos
                     WHERE id = ?1",
                    params![trimmed_id],
                    map_todo_row,
                )
                .optional()
                .map_err(|err| map_db_err("select todo for toggle", err))?
                .ok_or_else(|| CoreError::NotFound(format!("Todo not found: {trimmed_id}")))?;

            let next_completed = !existing.completed;
            let next_completed_at = if next_completed {
                Some(chrono::Utc::now().timestamp_millis())
            } else {
                None
            };

            tx.execute(
                "UPDATE todos SET completed = ?1, completed_at = ?2 WHERE id = ?3",
                params![i32::from(next_completed), next_completed_at, trimmed_id],
            )
            .map_err(|err| map_db_err("update todo completion", err))?;

            Ok(TodoItem {
                completed: next_completed,
                completed_at: next_completed_at,
                ..existing
            })
        })
    }

    pub fn delete(&self, id: &str) -> Result<(), CoreError> {
        let trimmed_id = id.trim();
        if trimmed_id.is_empty() {
            return Err(CoreError::Validation("Todo id cannot be empty".to_owned()));
        }

        self.db.with_conn(|conn| {
            let affected = conn
                .execute("DELETE FROM todos WHERE id = ?1", params![trimmed_id])
                .map_err(|err| map_db_err("delete todo", err))?;
            if affected == 0 {
                return Err(CoreError::NotFound(format!("Todo not found: {trimmed_id}")));
            }
            Ok(())
        })
    }

    pub fn clear_completed(&self) -> Result<u64, CoreError> {
        self.db.with_conn(|conn| {
            let deleted = conn
                .execute("DELETE FROM todos WHERE completed = 1", [])
                .map_err(|err| map_db_err("clear completed todos", err))?;
            Ok(deleted as u64)
        })
    }
}

fn normalize_due_date(raw: Option<&str>) -> Result<Option<String>, CoreError> {
    let Some(value) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let bytes = value.as_bytes();
    let valid_iso_date = bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(i, b)| i == 4 || i == 7 || b.is_ascii_digit());
    if !valid_iso_date {
        return Err(CoreError::Validation(
            "Due date must be formatted as YYYY-MM-DD".to_owned(),
        ));
    }
    Ok(Some(value.to_owned()))
}

fn map_todo_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TodoItem> {
    let completed_int: i64 = row.get(2)?;
    Ok(TodoItem {
        id: row.get(0)?,
        title: row.get(1)?,
        completed: completed_int != 0,
        due_date: row.get(3)?,
        created_at: row.get(4)?,
        completed_at: row.get(5)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crud_lifecycle_and_due_date_filtering_work_in_memory() {
        let db = Database::open_in_memory().expect("open in-memory db");
        let repo = TodosRepository::new(&db);

        // Reject empty and oversized titles
        assert!(matches!(
            repo.create("   ", None),
            Err(CoreError::Validation(_))
        ));
        assert!(matches!(
            repo.create(&"x".repeat(MAX_TODO_TITLE_CHARS + 1), None),
            Err(CoreError::Validation(_))
        ));
        assert!(matches!(
            repo.create("Bad date", Some("2026/12/07")),
            Err(CoreError::Validation(_))
        ));

        let first = repo
            .create("  Ship GlassIsland v1.3  ", Some("2026-12-07"))
            .expect("create first todo");
        assert_eq!(first.title, "Ship GlassIsland v1.3");
        assert_eq!(first.due_date.as_deref(), Some("2026-12-07"));
        assert!(!first.completed);
        assert!(first.completed_at.is_none());

        let second = repo
            .create("Review audio DSP latency", None)
            .expect("create second todo");
        assert!(second.due_date.is_none());

        let listed = repo.list().expect("list todos");
        assert_eq!(listed.len(), 2);

        // Toggle first -> completed
        let toggled = repo.toggle(&first.id).expect("toggle first todo");
        assert!(toggled.completed);
        assert!(toggled.completed_at.is_some());

        // Incomplete items sort before completed items
        let after_toggle = repo.list().expect("list after toggle");
        assert_eq!(after_toggle[0].id, second.id);
        assert_eq!(after_toggle[1].id, first.id);

        // Clear completed removes only completed rows
        let cleared = repo.clear_completed().expect("clear completed");
        assert_eq!(cleared, 1);
        let remaining = repo.list().expect("list remaining");
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, second.id);

        // Delete remaining item
        repo.delete(&second.id).expect("delete second");
        assert!(repo.list().expect("list empty").is_empty());
        assert!(matches!(
            repo.delete(&second.id),
            Err(CoreError::NotFound(_))
        ));
    }
}
