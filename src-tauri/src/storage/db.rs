use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use rusqlite::{Connection, Transaction};
use tracing::{info, warn};

use crate::core::CoreError;

mod embedded {
    use refinery::embed_migrations;
    embed_migrations!("migrations");
}

/// Thread-safe SQLite WAL database handle.
#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

impl Database {
    /// Opens (or creates) a file-backed SQLite database in WAL mode, creates a
    /// pre-migration `.bak` copy if pending migrations exist on an existing file,
    /// and applies all embedded `refinery` migrations.
    pub fn open(db_path: &Path) -> Result<Self, CoreError> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|err| {
                    CoreError::Database(format!("Failed to create DB directory: {err}"))
                })?;
            }
        }

        let existed_non_empty = db_path
            .metadata()
            .map(|meta| meta.len() > 0)
            .unwrap_or(false);

        let mut conn = Connection::open(db_path)
            .map_err(|err| CoreError::Database(format!("Failed to open SQLite database: {err}")))?;

        Self::apply_pragmas(&conn, true)?;

        if existed_non_empty && Self::has_pending_migrations(&conn)? {
            let backup_path = backup_path_for(db_path);
            std::fs::copy(db_path, &backup_path).map_err(|err| {
                CoreError::Database(format!(
                    "Failed to create pre-migration backup {}: {err}",
                    backup_path.display()
                ))
            })?;
            info!(
                backup = %backup_path.display(),
                "Created pre-migration SQLite backup"
            );
        }

        Self::run_migrations(&mut conn)?;

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    /// Opens an in-memory SQLite database with `foreign_keys = ON` and all migrations applied.
    pub fn open_in_memory() -> Result<Self, CoreError> {
        let mut conn = Connection::open_in_memory().map_err(|err| {
            CoreError::Database(format!("Failed to open in-memory SQLite database: {err}"))
        })?;

        Self::apply_pragmas(&conn, false)?;
        Self::run_migrations(&mut conn)?;

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    fn apply_pragmas(conn: &Connection, enable_wal: bool) -> Result<(), CoreError> {
        let pragmas = if enable_wal {
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;
             PRAGMA temp_store = MEMORY;"
        } else {
            "PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;
             PRAGMA temp_store = MEMORY;"
        };

        conn.execute_batch(pragmas)
            .map_err(|err| CoreError::Database(format!("Failed to apply SQLite PRAGMAs: {err}")))
    }

    fn has_pending_migrations(conn: &Connection) -> Result<bool, CoreError> {
        let runner = embedded::migrations::runner();
        let latest_embedded = runner
            .get_migrations()
            .iter()
            .map(refinery::Migration::version)
            .max()
            .unwrap_or(0);

        let table_exists: bool = conn
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM sqlite_master
                    WHERE type = 'table' AND name = 'refinery_schema_history'
                )",
                [],
                |row| row.get(0),
            )
            .map_err(|err| {
                CoreError::Database(format!("Failed to check migration history: {err}"))
            })?;

        if !table_exists {
            return Ok(latest_embedded > 0);
        }

        let applied_max: Option<u32> = conn
            .query_row(
                "SELECT MAX(version) FROM refinery_schema_history",
                [],
                |row| row.get(0),
            )
            .map_err(|err| {
                CoreError::Database(format!("Failed to query applied version: {err}"))
            })?;

        Ok(applied_max.unwrap_or(0) < latest_embedded)
    }

    fn run_migrations(conn: &mut Connection) -> Result<(), CoreError> {
        let report = embedded::migrations::runner()
            .run(conn)
            .map_err(|err| CoreError::Database(format!("SQLite migration failed: {err}")))?;

        if !report.applied_migrations().is_empty() {
            info!(
                count = report.applied_migrations().len(),
                "Applied SQLite migrations"
            );
        }
        Ok(())
    }

    /// Executes a closure with locked read/write access to the underlying SQLite connection.
    pub fn with_conn<T, F>(&self, f: F) -> Result<T, CoreError>
    where
        F: FnOnce(&Connection) -> Result<T, CoreError>,
    {
        let guard = self.conn.lock().map_err(|err| {
            warn!("SQLite mutex poisoned");
            CoreError::Database(format!("SQLite connection lock poisoned: {err}"))
        })?;
        f(&guard)
    }

    /// Executes a closure inside an ACID SQLite transaction, committing on `Ok` and rolling back on `Err`.
    pub fn with_tx<T, F>(&self, f: F) -> Result<T, CoreError>
    where
        F: FnOnce(&Transaction<'_>) -> Result<T, CoreError>,
    {
        let mut guard = self.conn.lock().map_err(|err| {
            warn!("SQLite mutex poisoned");
            CoreError::Database(format!("SQLite connection lock poisoned: {err}"))
        })?;
        let tx = guard
            .transaction()
            .map_err(|err| CoreError::Database(format!("Failed to begin transaction: {err}")))?;
        let result = f(&tx)?;
        tx.commit()
            .map_err(|err| CoreError::Database(format!("Failed to commit transaction: {err}")))?;
        Ok(result)
    }
}

pub fn backup_path_for(db_path: &Path) -> PathBuf {
    let mut os_str = db_path.as_os_str().to_os_string();
    os_str.push(".bak");
    PathBuf::from(os_str)
}

/// Returns current UTC timestamp formatted identically to SQLite `datetime('now')`.
pub fn sqlite_utc_now() -> String {
    chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()
}
