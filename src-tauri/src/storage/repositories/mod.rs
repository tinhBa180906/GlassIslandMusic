pub mod accounts;
pub mod cross_match;
pub mod history;
pub mod lyrics;
pub mod playback_state;
pub mod playlists;
pub mod productivity_v2;
pub mod queue;
pub mod settings;
pub mod todos;
pub mod tracks;

use crate::core::{
    AccountTier, CoreError, CrossMatchMethod, PlaylistSourceType, ProviderKind, RepeatMode,
    SettingCategory,
};

pub(crate) fn provider_to_str(provider: ProviderKind) -> &'static str {
    match provider {
        ProviderKind::Ytm => "YTM",
        ProviderKind::Sc => "SC",
        ProviderKind::Sp => "SP",
    }
}

pub(crate) fn provider_from_str(value: &str) -> Result<ProviderKind, CoreError> {
    match value {
        "YTM" => Ok(ProviderKind::Ytm),
        "SC" => Ok(ProviderKind::Sc),
        "SP" => Ok(ProviderKind::Sp),
        other => Err(CoreError::Database(format!(
            "Invalid provider value: {other}"
        ))),
    }
}

pub(crate) fn account_tier_to_str(tier: AccountTier) -> &'static str {
    match tier {
        AccountTier::Free => "FREE",
        AccountTier::Premium => "PREMIUM",
    }
}

pub(crate) fn account_tier_from_str(value: &str) -> Result<AccountTier, CoreError> {
    match value {
        "FREE" => Ok(AccountTier::Free),
        "PREMIUM" => Ok(AccountTier::Premium),
        other => Err(CoreError::Database(format!(
            "Invalid account_tier value: {other}"
        ))),
    }
}

pub(crate) fn source_type_to_str(source_type: PlaylistSourceType) -> &'static str {
    match source_type {
        PlaylistSourceType::Local => "LOCAL",
        PlaylistSourceType::Sync => "SYNC",
    }
}

pub(crate) fn source_type_from_str(value: &str) -> Result<PlaylistSourceType, CoreError> {
    match value {
        "LOCAL" => Ok(PlaylistSourceType::Local),
        "SYNC" => Ok(PlaylistSourceType::Sync),
        other => Err(CoreError::Database(format!(
            "Invalid source_type value: {other}"
        ))),
    }
}

pub(crate) fn repeat_mode_to_str(mode: RepeatMode) -> &'static str {
    match mode {
        RepeatMode::Off => "OFF",
        RepeatMode::One => "ONE",
        RepeatMode::All => "ALL",
    }
}

pub(crate) fn repeat_mode_from_str(value: &str) -> Result<RepeatMode, CoreError> {
    match value {
        "OFF" => Ok(RepeatMode::Off),
        "ONE" => Ok(RepeatMode::One),
        "ALL" => Ok(RepeatMode::All),
        other => Err(CoreError::Database(format!(
            "Invalid repeat_mode value: {other}"
        ))),
    }
}

pub(crate) fn cross_match_method_to_str(method: CrossMatchMethod) -> &'static str {
    match method {
        CrossMatchMethod::Isrc => "ISRC",
        CrossMatchMethod::Fuzzy => "FUZZY",
        CrossMatchMethod::Manual => "MANUAL",
    }
}

pub(crate) fn cross_match_method_from_str(value: &str) -> Result<CrossMatchMethod, CoreError> {
    match value {
        "ISRC" => Ok(CrossMatchMethod::Isrc),
        "FUZZY" => Ok(CrossMatchMethod::Fuzzy),
        "MANUAL" => Ok(CrossMatchMethod::Manual),
        other => Err(CoreError::Database(format!(
            "Invalid match_method value: {other}"
        ))),
    }
}

pub(crate) fn setting_category_to_str(category: SettingCategory) -> &'static str {
    match category {
        SettingCategory::Ui => "UI",
        SettingCategory::Audio => "AUDIO",
        SettingCategory::Sys => "SYS",
    }
}

pub(crate) fn setting_category_from_str(value: &str) -> Result<SettingCategory, CoreError> {
    match value {
        "UI" => Ok(SettingCategory::Ui),
        "AUDIO" => Ok(SettingCategory::Audio),
        "SYS" => Ok(SettingCategory::Sys),
        other => Err(CoreError::Database(format!(
            "Invalid setting category value: {other}"
        ))),
    }
}

pub(crate) fn map_db_err(context: &str, err: rusqlite::Error) -> CoreError {
    CoreError::Database(format!("{context}: {err}"))
}
