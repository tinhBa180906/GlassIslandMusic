//! SQLite WAL database engine, refinery migrations, repositories, cache maintenance,
//! and Windows Credential Manager (DPAPI) secret vault.

pub mod db;
pub mod dpapi_vault;
pub mod maintenance;
pub mod repositories;

#[cfg(test)]
mod tests;

pub use db::Database;
pub use dpapi_vault::{DpapiVault, InMemoryVault, SecretVault, VaultKey, VAULT_SERVICE_NAME};
pub use maintenance::{
    clear_cache, clear_cache_with_limits, factory_reset, is_maintenance_due,
    run_periodic_maintenance_if_due, spawn_periodic_maintenance_worker, CacheCleanupReport,
    CACHE_MAINTENANCE_INTERVAL_SECS, LAST_CLEANUP_SETTING_KEY, STARTUP_MAINTENANCE_DELAY_SECS,
};
