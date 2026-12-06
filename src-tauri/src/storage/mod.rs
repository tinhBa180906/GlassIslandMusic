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
pub use maintenance::{clear_cache, clear_cache_with_limits, factory_reset, CacheCleanupReport};
