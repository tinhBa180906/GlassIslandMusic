use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::core::domain::{
    AccountTier, EffectiveGlassMode, EventSeverity, GlassMode, HotkeyBinding, PlaybackAction,
    ProviderKind, QueueItem, SettingCategory, SystemEventType,
};

pub const EVENT_PLAYBACK_STATE: &str = "playback:state";
pub const EVENT_QUEUE_UPDATED: &str = "queue:updated";
pub const EVENT_ISLAND_SYSTEM: &str = "island:system_event";
pub const EVENT_CLIPBOARD_CHANGED: &str = "clipboard:changed";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetGlassModeRequest {
    pub mode: GlassMode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetGlassModeResponse {
    pub requested: GlassMode,
    pub effective: EffectiveGlassMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SetTargetMonitorRequest {
    pub monitor_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayTrackRequest {
    pub track_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replace_queue: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub force_cross_match: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayTrackResponse {
    pub queue_item_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlaybackControlRequest {
    pub action: PlaybackAction,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub volume_pct: Option<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueueReorderRequest {
    pub from_index: u32,
    pub to_index: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueueRemoveRequest {
    pub queue_item_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchUnifiedRequest {
    pub query: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub providers: Option<Vec<ProviderKind>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit_per_provider: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct GetPlaylistsRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_tracks: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToggleLikeTrackRequest {
    pub track_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToggleLikeTrackResponse {
    pub track_id: String,
    pub is_liked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LyricsFetchRequest {
    pub track_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthConnectProviderRequest {
    pub provider: ProviderKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custom_client_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_cookie: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub oauth_token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthConnectProviderResponse {
    pub account_id: String,
    pub provider: ProviderKind,
    pub display_name: String,
    pub account_tier: AccountTier,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthDisconnectRequest {
    pub account_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SettingsGetAllResponse {
    pub settings: HashMap<String, String>,
    pub hotkeys: Vec<HotkeyBinding>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SettingsUpdateRequest {
    pub key: String,
    pub value: String,
    pub category: SettingCategory,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct StorageClearCacheResponse {
    pub tracks_removed: u64,
    pub lyrics_removed: u64,
    pub bytes_reclaimed: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct StorageFactoryResetRequest {
    pub confirm: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueueUpdatedEvent {
    pub current_queue_item_id: Option<String>,
    pub items: Vec<QueueItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IslandSystemEvent {
    pub kind: SystemEventType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub severity: Option<EventSeverity>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_ipc_command_and_event_payloads() {
        let ctrl = PlaybackControlRequest {
            action: PlaybackAction::Seek,
            position_ms: Some(42_000),
            volume_pct: None,
        };
        let ctrl_json = serde_json::to_string(&ctrl).expect("serialize PlaybackControlRequest");
        assert_eq!(ctrl_json, r#"{"action":"SEEK","position_ms":42000}"#);
        let ctrl_back: PlaybackControlRequest =
            serde_json::from_str(&ctrl_json).expect("deserialize PlaybackControlRequest");
        assert_eq!(ctrl_back, ctrl);

        let evt = IslandSystemEvent {
            kind: SystemEventType::GlassModeFallback,
            message: Some("Switched to Eco Mode".into()),
            severity: Some(EventSeverity::Warn),
        };
        let evt_json = serde_json::to_string(&evt).expect("serialize IslandSystemEvent");
        assert_eq!(
            evt_json,
            r#"{"kind":"GLASS_MODE_FALLBACK","message":"Switched to Eco Mode","severity":"WARN"}"#
        );
        let evt_back: IslandSystemEvent =
            serde_json::from_str(&evt_json).expect("deserialize IslandSystemEvent");
        assert_eq!(evt_back, evt);
    }
}
