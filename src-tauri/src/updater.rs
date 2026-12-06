use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;
use tracing::{info, warn};

use crate::core::CoreError;

pub const UPDATE_CHECK_TIMEOUT_SECS: u64 = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum UpdateCheckStatus {
    UpToDate,
    UpdateAvailable,
    Unconfigured,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct UpdateCheckResult {
    pub status: UpdateCheckStatus,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_notes: Option<String>,
    pub message: String,
}

/// Validates whether a configured Tauri updater Ed25519 public key is non-empty,
/// not a placeholder string, and decodes as valid base64 of sufficient length.
pub fn is_valid_updater_pubkey(pubkey: &str) -> bool {
    let trimmed = pubkey.trim();
    if trimmed.is_empty() {
        return false;
    }
    let upper = trimmed.to_ascii_uppercase();
    if upper.contains("PLACEHOLDER") || upper.contains("REPLACE_ME") || upper.contains("YOUR_") {
        return false;
    }
    match base64::engine::general_purpose::STANDARD.decode(trimmed) {
        Ok(decoded) => decoded.len() >= 32,
        Err(_) => false,
    }
}

fn parse_semver_triplet(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim();
    let without_v = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let core = without_v.split(['-', '+']).next().unwrap_or(without_v);
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

/// Returns `true` iff `candidate` is strictly newer than `current` using `MAJOR.MINOR.PATCH`
/// comparison (stripping optional leading `v`/`V` and pre-release/build suffixes).
pub fn compare_semver_newer(current: &str, candidate: &str) -> bool {
    match (
        parse_semver_triplet(current),
        parse_semver_triplet(candidate),
    ) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => false,
    }
}

fn configured_updater_pubkey(app: &AppHandle) -> Option<String> {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|cfg| cfg.get("pubkey"))
        .and_then(|val| val.as_str())
        .map(ToOwned::to_owned)
}

fn unconfigured_result(current_version: String) -> UpdateCheckResult {
    UpdateCheckResult {
        status: UpdateCheckStatus::Unconfigured,
        current_version,
        latest_version: None,
        release_notes: None,
        message: "Auto-update signing key will be configured in v1.0 release".to_owned(),
    }
}

/// Checks the configured Ed25519-signed updater endpoint without blocking the UI or panicking.
pub async fn check_for_updates(app: &AppHandle) -> UpdateCheckResult {
    let current_version = app.package_info().version.to_string();

    let pubkey = configured_updater_pubkey(app).unwrap_or_default();
    if !is_valid_updater_pubkey(&pubkey) {
        info!("Updater check skipped: Ed25519 public key not yet configured");
        return unconfigured_result(current_version);
    }

    let updater = match app.updater() {
        Ok(updater) => updater,
        Err(err) => {
            warn!(error = %err, "Failed to initialize Tauri updater");
            let msg = err.to_string().to_ascii_lowercase();
            if msg.contains("pubkey") || msg.contains("endpoint") || msg.contains("config") {
                return unconfigured_result(current_version);
            }
            return UpdateCheckResult {
                status: UpdateCheckStatus::Error,
                current_version,
                latest_version: None,
                release_notes: None,
                message: "Updater could not be initialized".to_owned(),
            };
        }
    };

    match tokio::time::timeout(
        Duration::from_secs(UPDATE_CHECK_TIMEOUT_SECS),
        updater.check(),
    )
    .await
    {
        Ok(Ok(Some(update))) => {
            if !compare_semver_newer(&current_version, &update.version) {
                return UpdateCheckResult {
                    status: UpdateCheckStatus::UpToDate,
                    current_version,
                    latest_version: Some(update.version),
                    release_notes: None,
                    message: "You're on the latest version".to_owned(),
                };
            }
            let version = update.version.clone();
            info!(current = %current_version, latest = %version, "Update available");
            UpdateCheckResult {
                status: UpdateCheckStatus::UpdateAvailable,
                current_version,
                latest_version: Some(version.clone()),
                release_notes: update.body.clone(),
                message: format!("Update v{version} available"),
            }
        }
        Ok(Ok(None)) => UpdateCheckResult {
            status: UpdateCheckStatus::UpToDate,
            current_version,
            latest_version: None,
            release_notes: None,
            message: "You're on the latest version".to_owned(),
        },
        Ok(Err(err)) => {
            warn!(error = %err, "Update endpoint check failed");
            UpdateCheckResult {
                status: UpdateCheckStatus::Error,
                current_version,
                latest_version: None,
                release_notes: None,
                message: "Could not reach update server (check internet connection)".to_owned(),
            }
        }
        Err(_) => {
            warn!("Update check timed out after {UPDATE_CHECK_TIMEOUT_SECS}s");
            UpdateCheckResult {
                status: UpdateCheckStatus::Error,
                current_version,
                latest_version: None,
                release_notes: None,
                message: "Update check timed out (offline or unreachable)".to_owned(),
            }
        }
    }
}

/// Downloads, verifies (Ed25519), and installs an available update, flushing playback cleanly
/// before restarting the application.
pub async fn install_available_update(app: &AppHandle) -> Result<UpdateCheckResult, CoreError> {
    let current_version = app.package_info().version.to_string();

    let pubkey = configured_updater_pubkey(app).unwrap_or_default();
    if !is_valid_updater_pubkey(&pubkey) {
        return Ok(unconfigured_result(current_version));
    }

    let updater = app
        .updater()
        .map_err(|err| CoreError::Internal(format!("Updater unavailable: {err}")))?;

    let check_outcome = tokio::time::timeout(
        Duration::from_secs(UPDATE_CHECK_TIMEOUT_SECS),
        updater.check(),
    )
    .await
    .map_err(|_| CoreError::Network("Update check timed out".to_owned()))?
    .map_err(|err| CoreError::Network(format!("Update check failed: {err}")))?;

    let Some(update) = check_outcome else {
        return Ok(UpdateCheckResult {
            status: UpdateCheckStatus::UpToDate,
            current_version,
            latest_version: None,
            release_notes: None,
            message: "You're on the latest version".to_owned(),
        });
    };

    if !compare_semver_newer(&current_version, &update.version) {
        return Ok(UpdateCheckResult {
            status: UpdateCheckStatus::UpToDate,
            current_version,
            latest_version: Some(update.version),
            release_notes: None,
            message: "You're on the latest version".to_owned(),
        });
    }

    info!(version = %update.version, "Downloading and verifying signed update");
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|err| {
            CoreError::Network(format!(
                "Update download or signature verification failed: {err}"
            ))
        })?;

    if let Some(state) = app.try_state::<crate::AppState>() {
        state.orchestrator.shutdown_flush();
        state.shutdown_token.cancel();
    }

    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compare_semver_newer_handles_upgrades_downgrades_and_prereleases() {
        assert!(compare_semver_newer("0.1.0", "0.2.0"));
        assert!(compare_semver_newer("0.1.0", "v1.0.0"));
        assert!(compare_semver_newer("1.2.3", "V1.2.4-beta.1"));
        assert!(compare_semver_newer("0.9.9+build.1", "0.10.0"));

        assert!(!compare_semver_newer("0.1.0", "0.1.0"));
        assert!(!compare_semver_newer("1.0.0", "v1.0.0"));
        assert!(!compare_semver_newer("1.2.0", "1.1.9"));
        assert!(!compare_semver_newer("0.1.0", "invalid"));
        assert!(!compare_semver_newer("invalid", "0.2.0"));
    }

    #[test]
    fn is_valid_updater_pubkey_rejects_empty_placeholder_and_accepts_valid_base64() {
        assert!(!is_valid_updater_pubkey(""));
        assert!(!is_valid_updater_pubkey("   "));
        assert!(!is_valid_updater_pubkey("REPLACE_ME_WITH_PUBKEY"));
        assert!(!is_valid_updater_pubkey("PLACEHOLDER_KEY"));
        assert!(!is_valid_updater_pubkey("not-valid-base64!!!"));
        assert!(!is_valid_updater_pubkey("c2hvcnQ=")); // "short" (5 bytes < 32)

        // Valid base64-encoded minisign-like public key payload (>= 32 decoded bytes)
        let sample_key = base64::engine::general_purpose::STANDARD.encode(
            "untrusted comment: minisign public key: 0123456789ABCDEF\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3\n",
        );
        assert!(is_valid_updater_pubkey(&sample_key));
    }
}
