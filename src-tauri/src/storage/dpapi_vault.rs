use std::collections::HashMap;
use std::fmt;
use std::sync::Mutex;

use crate::core::{CoreError, ProviderKind, RedactedSecret};

/// Service namespace under Windows Credential Manager (DPAPI).
pub const VAULT_SERVICE_NAME: &str = "GlassIslandMusic";

/// Deterministic credential alias keys stored in `provider_accounts.credential_ref`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum VaultKey {
    SpotifyOAuthTokens,
    YtmSessionCookie,
    SoundCloudOAuthTokens,
}

impl VaultKey {
    pub fn for_provider(provider: ProviderKind) -> Self {
        match provider {
            ProviderKind::Sp => Self::SpotifyOAuthTokens,
            ProviderKind::Ytm => Self::YtmSessionCookie,
            ProviderKind::Sc => Self::SoundCloudOAuthTokens,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::SpotifyOAuthTokens => "oauth_spotify_tokens",
            Self::YtmSessionCookie => "session_ytm_cookie",
            Self::SoundCloudOAuthTokens => "oauth_soundcloud_tokens",
        }
    }
}

/// Abstract secret storage contract backed by Windows DPAPI in production
/// and `InMemoryVault` in isolated unit tests (`NFR-04`).
pub trait SecretVault: Send + Sync {
    fn set_secret(&self, credential_ref: &str, secret: &RedactedSecret) -> Result<(), CoreError>;
    fn get_secret(&self, credential_ref: &str) -> Result<Option<RedactedSecret>, CoreError>;
    fn delete_secret(&self, credential_ref: &str) -> Result<(), CoreError>;

    fn set_provider_secret(
        &self,
        provider: ProviderKind,
        secret: &RedactedSecret,
    ) -> Result<(), CoreError> {
        self.set_secret(VaultKey::for_provider(provider).as_str(), secret)
    }

    fn get_provider_secret(
        &self,
        provider: ProviderKind,
    ) -> Result<Option<RedactedSecret>, CoreError> {
        self.get_secret(VaultKey::for_provider(provider).as_str())
    }

    fn delete_provider_secret(&self, provider: ProviderKind) -> Result<(), CoreError> {
        self.delete_secret(VaultKey::for_provider(provider).as_str())
    }
}

fn validate_credential_ref(credential_ref: &str) -> Result<&str, CoreError> {
    let trimmed = credential_ref.trim();
    if trimmed.is_empty() || trimmed != credential_ref {
        return Err(CoreError::Validation(
            "credential_ref must be a non-empty trimmed string".to_owned(),
        ));
    }
    Ok(trimmed)
}

fn validate_secret(secret: &RedactedSecret) -> Result<(), CoreError> {
    if secret.is_empty() {
        return Err(CoreError::Validation(
            "secret value must not be empty".to_owned(),
        ));
    }
    Ok(())
}

/// Production Windows Credential Manager (DPAPI) vault using `keyring`'s `windows-native` backend.
#[derive(Debug, Clone)]
pub struct DpapiVault {
    service_name: String,
}

impl DpapiVault {
    pub fn new() -> Self {
        Self {
            service_name: VAULT_SERVICE_NAME.to_owned(),
        }
    }

    pub fn with_service(service_name: impl Into<String>) -> Self {
        Self {
            service_name: service_name.into(),
        }
    }

    pub fn service_name(&self) -> &str {
        &self.service_name
    }

    fn entry(&self, credential_ref: &str) -> Result<keyring::Entry, CoreError> {
        keyring::Entry::new(&self.service_name, credential_ref).map_err(|err| {
            CoreError::SecurityVault(format!(
                "Failed to initialize credential entry for '{credential_ref}': {err}"
            ))
        })
    }
}

impl Default for DpapiVault {
    fn default() -> Self {
        Self::new()
    }
}

impl SecretVault for DpapiVault {
    fn set_secret(&self, credential_ref: &str, secret: &RedactedSecret) -> Result<(), CoreError> {
        let key = validate_credential_ref(credential_ref)?;
        validate_secret(secret)?;
        let entry = self.entry(key)?;
        entry.set_password(secret.expose()).map_err(|err| {
            CoreError::SecurityVault(format!(
                "Failed to store credential '{key}' in Windows Credential Manager: {err}"
            ))
        })
    }

    fn get_secret(&self, credential_ref: &str) -> Result<Option<RedactedSecret>, CoreError> {
        let key = validate_credential_ref(credential_ref)?;
        let entry = self.entry(key)?;
        match entry.get_password() {
            Ok(value) => Ok(Some(RedactedSecret::new(value))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(CoreError::SecurityVault(format!(
                "Failed to read credential '{key}' from Windows Credential Manager: {err}"
            ))),
        }
    }

    fn delete_secret(&self, credential_ref: &str) -> Result<(), CoreError> {
        let key = validate_credential_ref(credential_ref)?;
        let entry = self.entry(key)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(CoreError::SecurityVault(format!(
                "Failed to delete credential '{key}' from Windows Credential Manager: {err}"
            ))),
        }
    }
}

/// In-memory `SecretVault` implementation for isolated unit/integration tests.
#[derive(Default)]
pub struct InMemoryVault {
    entries: Mutex<HashMap<String, String>>,
}

impl InMemoryVault {
    pub fn new() -> Self {
        Self::default()
    }
}

impl fmt::Debug for InMemoryVault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InMemoryVault")
            .field("entries", &"[REDACTED]")
            .finish()
    }
}

impl SecretVault for InMemoryVault {
    fn set_secret(&self, credential_ref: &str, secret: &RedactedSecret) -> Result<(), CoreError> {
        let key = validate_credential_ref(credential_ref)?;
        validate_secret(secret)?;
        let mut guard = self.entries.lock().map_err(|err| {
            CoreError::SecurityVault(format!("InMemoryVault lock poisoned: {err}"))
        })?;
        guard.insert(key.to_owned(), secret.expose().to_owned());
        Ok(())
    }

    fn get_secret(&self, credential_ref: &str) -> Result<Option<RedactedSecret>, CoreError> {
        let key = validate_credential_ref(credential_ref)?;
        let guard = self.entries.lock().map_err(|err| {
            CoreError::SecurityVault(format!("InMemoryVault lock poisoned: {err}"))
        })?;
        Ok(guard.get(key).cloned().map(RedactedSecret::new))
    }

    fn delete_secret(&self, credential_ref: &str) -> Result<(), CoreError> {
        let key = validate_credential_ref(credential_ref)?;
        let mut guard = self.entries.lock().map_err(|err| {
            CoreError::SecurityVault(format!("InMemoryVault lock poisoned: {err}"))
        })?;
        guard.remove(key);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    struct CredentialCleanupGuard<'a> {
        vault: &'a DpapiVault,
        key: String,
    }

    impl Drop for CredentialCleanupGuard<'_> {
        fn drop(&mut self) {
            let _ = self.vault.delete_secret(&self.key);
        }
    }

    #[test]
    fn vault_key_maps_providers_deterministically() {
        assert_eq!(
            VaultKey::for_provider(ProviderKind::Sp).as_str(),
            "oauth_spotify_tokens"
        );
        assert_eq!(
            VaultKey::for_provider(ProviderKind::Ytm).as_str(),
            "session_ytm_cookie"
        );
        assert_eq!(
            VaultKey::for_provider(ProviderKind::Sc).as_str(),
            "oauth_soundcloud_tokens"
        );
    }

    #[test]
    fn in_memory_vault_crud_validation_and_redaction() {
        let vault = InMemoryVault::new();
        let token = RedactedSecret::new("tok_in_memory_secret_value_12345");

        // Validation on empty / untrimmed keys and empty secret
        assert!(matches!(
            vault.set_secret("", &token),
            Err(CoreError::Validation(_))
        ));
        assert!(matches!(
            vault.set_secret(" padded ", &token),
            Err(CoreError::Validation(_))
        ));
        assert!(matches!(
            vault.set_secret("oauth_spotify_tokens", &RedactedSecret::new("")),
            Err(CoreError::Validation(_))
        ));

        // Missing key returns None and delete is idempotent
        assert_eq!(
            vault
                .get_provider_secret(ProviderKind::Sp)
                .expect("get missing"),
            None
        );
        vault
            .delete_provider_secret(ProviderKind::Sp)
            .expect("delete missing idempotent");

        // Set -> Get -> Overwrite -> Delete
        vault
            .set_provider_secret(ProviderKind::Sp, &token)
            .expect("set secret");
        let loaded = vault
            .get_provider_secret(ProviderKind::Sp)
            .expect("get secret")
            .expect("secret exists");
        assert_eq!(loaded.expose(), "tok_in_memory_secret_value_12345");

        // Debug must never leak stored value
        let vault_debug = format!("{vault:?}");
        assert!(vault_debug.contains("[REDACTED]"));
        assert!(!vault_debug.contains("tok_in_memory_secret_value_12345"));

        let updated = RedactedSecret::new("tok_updated_value_67890");
        vault
            .set_provider_secret(ProviderKind::Sp, &updated)
            .expect("overwrite secret");
        assert_eq!(
            vault
                .get_provider_secret(ProviderKind::Sp)
                .expect("get updated")
                .expect("exists")
                .expose(),
            "tok_updated_value_67890"
        );

        vault
            .delete_provider_secret(ProviderKind::Sp)
            .expect("delete secret");
        assert_eq!(
            vault
                .get_provider_secret(ProviderKind::Sp)
                .expect("get after delete"),
            None
        );
    }

    #[test]
    fn dpapi_vault_windows_credential_manager_round_trip() {
        let vault = DpapiVault::new();
        assert_eq!(vault.service_name(), VAULT_SERVICE_NAME);

        let ephemeral_key = format!("__glassisland_wbs04_test_{}", Uuid::new_v4());
        let _cleanup = CredentialCleanupGuard {
            vault: &vault,
            key: ephemeral_key.clone(),
        };

        // Initially absent
        assert_eq!(vault.get_secret(&ephemeral_key).expect("initial get"), None);

        // Set -> Get
        let secret_v1 = RedactedSecret::new("dpapi_refresh_token_alpha_999");
        vault
            .set_secret(&ephemeral_key, &secret_v1)
            .expect("dpapi set v1");

        let read_v1 = vault
            .get_secret(&ephemeral_key)
            .expect("dpapi get v1")
            .expect("v1 exists");
        assert_eq!(read_v1.expose(), "dpapi_refresh_token_alpha_999");

        // Redaction checks
        assert_eq!(format!("{read_v1:?}"), "[REDACTED]");
        assert!(!format!("{vault:?}").contains("dpapi_refresh_token_alpha_999"));

        // Overwrite -> Get
        let secret_v2 = RedactedSecret::new("dpapi_refresh_token_beta_777");
        vault
            .set_secret(&ephemeral_key, &secret_v2)
            .expect("dpapi set v2");
        let read_v2 = vault
            .get_secret(&ephemeral_key)
            .expect("dpapi get v2")
            .expect("v2 exists");
        assert_eq!(read_v2.expose(), "dpapi_refresh_token_beta_777");

        // Delete -> Absent -> Idempotent second delete
        vault
            .delete_secret(&ephemeral_key)
            .expect("dpapi delete 1st");
        assert_eq!(
            vault.get_secret(&ephemeral_key).expect("get after delete"),
            None
        );
        vault
            .delete_secret(&ephemeral_key)
            .expect("dpapi delete 2nd idempotent");
    }
}
