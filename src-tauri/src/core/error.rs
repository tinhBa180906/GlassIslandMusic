use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Canonical IPC error codes matching `docs/contracts/IPC_CONTRACTS.md`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    InvalidInput,
    NotFound,
    Unauthorized,
    RateLimited,
    NetworkError,
    ProviderError,
    AudioDeviceError,
    DxgiUnavailable,
    StorageError,
    InternalError,
}

/// Internal domain error type mapped deterministically to `AppError` at IPC boundaries.
#[derive(Debug, Error)]
pub enum CoreError {
    #[error("Validation error: {0}")]
    Validation(String),

    #[error("Resource not found: {0}")]
    NotFound(String),

    #[error("Unauthorized: {0}")]
    Unauthorized(String),

    #[error("Rate limited: {0}")]
    RateLimited(String),

    #[error("Database error: {0}")]
    Database(String),

    #[error("Security vault error: {0}")]
    SecurityVault(String),

    #[error("Network error: {0}")]
    Network(String),

    #[error("Provider error: {0}")]
    Provider(String),

    #[error("Audio error: {0}")]
    Audio(String),

    #[error("Win32 platform error: {0}")]
    Win32(String),

    #[error("DXGI capture unavailable: {0}")]
    Dxgi(String),

    #[error("Hotkey conflict: {0}")]
    HotkeyConflict(String),

    #[error("Internal error: {0}")]
    Internal(String),
}

/// Serializable error contract returned by fallible Tauri commands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Error)]
#[error("[{code:?}] {message}")]
pub struct AppError {
    pub code: ErrorCode,
    pub message: String,
    pub retryable: bool,
}

impl AppError {
    pub fn new(code: ErrorCode, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code,
            message: message.into(),
            retryable,
        }
    }
}

impl From<CoreError> for AppError {
    fn from(err: CoreError) -> Self {
        match err {
            CoreError::Validation(msg) => Self::new(ErrorCode::InvalidInput, msg, false),
            CoreError::NotFound(msg) => Self::new(ErrorCode::NotFound, msg, false),
            CoreError::Unauthorized(msg) => Self::new(ErrorCode::Unauthorized, msg, false),
            CoreError::RateLimited(msg) => Self::new(ErrorCode::RateLimited, msg, true),
            CoreError::Database(msg) => Self::new(ErrorCode::StorageError, msg, false),
            CoreError::SecurityVault(msg) => Self::new(ErrorCode::StorageError, msg, false),
            CoreError::Network(msg) => Self::new(ErrorCode::NetworkError, msg, true),
            CoreError::Provider(msg) => Self::new(ErrorCode::ProviderError, msg, true),
            CoreError::Audio(msg) => Self::new(ErrorCode::AudioDeviceError, msg, true),
            CoreError::Win32(msg) => Self::new(ErrorCode::InternalError, msg, false),
            CoreError::Dxgi(msg) => Self::new(ErrorCode::DxgiUnavailable, msg, true),
            CoreError::HotkeyConflict(msg) => Self::new(ErrorCode::InvalidInput, msg, false),
            CoreError::Internal(msg) => Self::new(ErrorCode::InternalError, msg, false),
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_core_errors_to_expected_app_errors() {
        let net_err: AppError = CoreError::Network("timeout".into()).into();
        assert_eq!(net_err.code, ErrorCode::NetworkError);
        assert_eq!(net_err.message, "timeout");
        assert!(net_err.retryable);

        let val_err: AppError = CoreError::Validation("bad volume".into()).into();
        assert_eq!(val_err.code, ErrorCode::InvalidInput);
        assert!(!val_err.retryable);

        let hk_err: AppError = CoreError::HotkeyConflict("Ctrl+Shift+Space".into()).into();
        assert_eq!(hk_err.code, ErrorCode::InvalidInput);
        assert!(!hk_err.retryable);

        let dxgi_err: AppError = CoreError::Dxgi("build < 19041".into()).into();
        assert_eq!(dxgi_err.code, ErrorCode::DxgiUnavailable);
        assert!(dxgi_err.retryable);
    }

    #[test]
    fn serializes_app_error_matching_ipc_contract() {
        let err = AppError::new(ErrorCode::AudioDeviceError, "WASAPI disconnected", true);
        let json = serde_json::to_string(&err).expect("serialize AppError");
        assert_eq!(
            json,
            r#"{"code":"AUDIO_DEVICE_ERROR","message":"WASAPI disconnected","retryable":true}"#
        );

        let parsed: AppError = serde_json::from_str(&json).expect("deserialize AppError");
        assert_eq!(parsed, err);
    }
}
