use rusqlite::{params, OptionalExtension, Row};
use uuid::Uuid;

use crate::core::{AccountTier, CoreError, ProviderAccount, ProviderKind};
use crate::storage::db::Database;
use crate::storage::repositories::{
    account_tier_from_str, account_tier_to_str, map_db_err, provider_from_str, provider_to_str,
};

#[derive(Debug, Clone)]
pub struct UpsertAccountInput {
    pub provider: ProviderKind,
    pub external_user_id: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub account_tier: AccountTier,
    pub credential_ref: String,
}

pub struct AccountsRepository<'a> {
    db: &'a Database,
}

impl<'a> AccountsRepository<'a> {
    pub fn new(db: &'a Database) -> Self {
        Self { db }
    }

    pub fn upsert(&self, input: &UpsertAccountInput) -> Result<ProviderAccount, CoreError> {
        let new_id = Uuid::new_v4().to_string();
        let provider_str = provider_to_str(input.provider);
        let tier_str = account_tier_to_str(input.account_tier);

        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO provider_accounts (
                    account_id, provider, external_user_id, display_name,
                    avatar_url, account_tier, credential_ref
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(provider) DO UPDATE SET
                    external_user_id = excluded.external_user_id,
                    display_name = excluded.display_name,
                    avatar_url = excluded.avatar_url,
                    account_tier = excluded.account_tier,
                    credential_ref = excluded.credential_ref,
                    updated_at = datetime('now')",
                params![
                    new_id,
                    provider_str,
                    input.external_user_id,
                    input.display_name,
                    input.avatar_url,
                    tier_str,
                    input.credential_ref,
                ],
            )
            .map_err(|err| map_db_err("Failed to upsert provider account", err))?;

            conn.query_row(
                "SELECT account_id, provider, external_user_id, display_name,
                        avatar_url, account_tier, credential_ref, connected_at, updated_at
                 FROM provider_accounts
                 WHERE provider = ?1",
                params![provider_str],
                map_account_row,
            )
            .map_err(|err| map_db_err("Failed to load upserted provider account", err))?
        })
    }

    pub fn get_by_provider(
        &self,
        provider: ProviderKind,
    ) -> Result<Option<ProviderAccount>, CoreError> {
        let provider_str = provider_to_str(provider);
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT account_id, provider, external_user_id, display_name,
                        avatar_url, account_tier, credential_ref, connected_at, updated_at
                 FROM provider_accounts
                 WHERE provider = ?1",
                params![provider_str],
                map_account_row,
            )
            .optional()
            .map_err(|err| map_db_err("Failed to query provider account", err))?
            .transpose()
        })
    }

    pub fn list_all(&self) -> Result<Vec<ProviderAccount>, CoreError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT account_id, provider, external_user_id, display_name,
                            avatar_url, account_tier, credential_ref, connected_at, updated_at
                     FROM provider_accounts
                     ORDER BY provider ASC",
                )
                .map_err(|err| map_db_err("Failed to prepare list_all accounts", err))?;

            let rows = stmt
                .query_map([], map_account_row)
                .map_err(|err| map_db_err("Failed to query provider accounts", err))?;

            let mut accounts = Vec::new();
            for row in rows {
                let parsed = row.map_err(|err| map_db_err("Failed to read account row", err))??;
                accounts.push(parsed);
            }
            Ok(accounts)
        })
    }

    pub fn update_tier(
        &self,
        provider: ProviderKind,
        tier: AccountTier,
    ) -> Result<bool, CoreError> {
        let provider_str = provider_to_str(provider);
        let tier_str = account_tier_to_str(tier);
        self.db.with_conn(|conn| {
            let updated = conn
                .execute(
                    "UPDATE provider_accounts
                     SET account_tier = ?1, updated_at = datetime('now')
                     WHERE provider = ?2",
                    params![tier_str, provider_str],
                )
                .map_err(|err| map_db_err("Failed to update account tier", err))?;
            Ok(updated > 0)
        })
    }

    /// Deletes a provider account, cascading deletion of its `SYNC` playlists while preserving `LOCAL` playlists.
    pub fn delete_by_provider(&self, provider: ProviderKind) -> Result<bool, CoreError> {
        let provider_str = provider_to_str(provider);
        self.db.with_conn(|conn| {
            let deleted = conn
                .execute(
                    "DELETE FROM provider_accounts WHERE provider = ?1",
                    params![provider_str],
                )
                .map_err(|err| map_db_err("Failed to delete provider account", err))?;
            Ok(deleted > 0)
        })
    }
}

fn map_account_row(row: &Row<'_>) -> rusqlite::Result<Result<ProviderAccount, CoreError>> {
    let provider_raw: String = row.get(1)?;
    let tier_raw: String = row.get(5)?;
    let account_id: String = row.get(0)?;
    let external_user_id: String = row.get(2)?;
    let display_name: String = row.get(3)?;
    let avatar_url: Option<String> = row.get(4)?;
    let credential_ref: String = row.get(6)?;
    let connected_at: String = row.get(7)?;
    let updated_at: String = row.get(8)?;

    Ok((|| {
        Ok(ProviderAccount {
            account_id,
            provider: provider_from_str(&provider_raw)?,
            external_user_id,
            display_name,
            avatar_url,
            account_tier: account_tier_from_str(&tier_raw)?,
            credential_ref,
            connected_at,
            updated_at,
        })
    })())
}
