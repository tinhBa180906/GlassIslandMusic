use serde::{Deserialize, Serialize};

use crate::core::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ProviderKind {
    Ytm,
    Sc,
    Sp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AccountTier {
    Free,
    Premium,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PlaylistSourceType {
    Local,
    Sync,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RepeatMode {
    Off,
    One,
    All,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SettingCategory {
    Ui,
    Audio,
    Sys,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum GlassMode {
    Auto,
    Liquid,
    Eco,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum EffectiveGlassMode {
    Liquid,
    Eco,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum IslandState {
    Hidden,
    Peek,
    Compact,
    Expanded,
    Extended,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PlaybackStatus {
    Stopped,
    Buffering,
    Playing,
    Paused,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum QueueMode {
    Normal,
    Shuffle,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PlaybackAction {
    Play,
    Pause,
    Toggle,
    Next,
    Prev,
    Seek,
    Volume,
    MuteToggle,
    ShuffleToggle,
    RepeatCycle,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SearchFilter {
    All,
    Ytm,
    Sc,
    Sp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CrossMatchMethod {
    Isrc,
    Fuzzy,
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SystemEventType {
    FullscreenEnter,
    FullscreenExit,
    GlassModeFallback,
    SplitPillToast,
    FocusSearch,
    FocusCommand,
    ToggleIsland,
    ToggleLyrics,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum EventSeverity {
    Info,
    Warn,
    Error,
}

/// Unified track DTO matching `TrackDto` in `docs/contracts/IPC_CONTRACTS.md`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UnifiedTrack {
    pub track_id: String,
    pub provider: ProviderKind,
    pub provider_track_id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub artwork_url: Option<String>,
    pub isrc_code: Option<String>,
    pub is_preview: bool,
    pub is_liked: bool,
}

/// Queue entry DTO matching `QueueItemDto` in `docs/contracts/IPC_CONTRACTS.md`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueueItem {
    pub queue_item_id: String,
    pub track: UnifiedTrack,
    pub position_index: u32,
    pub resolved_provider: Option<ProviderKind>,
}

/// Persistent singleton row matching `playback_state` in `docs/contracts/DB_SCHEMA.md` (`ASM-01`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlaybackStateRecord {
    pub state_id: u8,
    pub current_queue_item_id: Option<String>,
    pub position_ms: u64,
    pub volume_pct: u8,
    pub is_muted: bool,
    pub shuffle_mode: bool,
    pub repeat_mode: RepeatMode,
    pub updated_at: String,
}

/// Live playback state broadcast via `playback:state` event (`ASM-01`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlaybackSnapshot {
    pub status: PlaybackStatus,
    pub current_queue_item_id: Option<String>,
    pub current_track: Option<UnifiedTrack>,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub volume_pct: u8,
    pub is_muted: bool,
    pub shuffle_mode: bool,
    pub repeat_mode: RepeatMode,
    pub is_cross_matched: bool,
}

/// Connected provider account metadata (`credential_ref` points to DPAPI Vault, never raw secrets).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderAccount {
    pub account_id: String,
    pub provider: ProviderKind,
    pub external_user_id: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub account_tier: AccountTier,
    pub credential_ref: String,
    pub connected_at: String,
    pub updated_at: String,
}

/// Unified local or synced playlist DTO.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UnifiedPlaylist {
    pub playlist_id: String,
    pub name: String,
    pub source_type: PlaylistSourceType,
    pub provider: Option<ProviderKind>,
    pub track_count: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tracks: Option<Vec<UnifiedTrack>>,
}

/// Persistent Cross-Match mapping record matching `cross_match_mappings` table.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CrossMatchMapping {
    pub source_track_id: String,
    pub target_track_id: String,
    pub match_method: CrossMatchMethod,
    pub confidence: f32,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncedLyricLine {
    pub time_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LyricsData {
    pub track_id: String,
    pub synced: bool,
    pub lines: Vec<SyncedLyricLine>,
    pub source: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct IslandBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub needs_focus: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MonitorInfo {
    pub monitor_id: String,
    pub name: String,
    pub width_px: u32,
    pub height_px: u32,
    pub dpi_scale: f64,
    pub is_primary: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppSetting {
    pub setting_key: String,
    pub value: String,
    pub category: SettingCategory,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HotkeyBinding {
    pub action_id: String,
    pub shortcut: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderSearchError {
    pub provider: ProviderKind,
    pub error: AppError,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchResult {
    pub query: String,
    pub results: Vec<UnifiedTrack>,
    pub provider_errors: Vec<ProviderSearchError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PingResponse {
    pub status: String,
    pub app_version: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_core_domain_types_with_exact_wire_casing() {
        let track = UnifiedTrack {
            track_id: "trk-1".into(),
            provider: ProviderKind::Sp,
            provider_track_id: "sp:123".into(),
            title: "Midnight City".into(),
            artist: "M83".into(),
            album: Some("Hurry Up, We're Dreaming".into()),
            duration_ms: 243_000,
            artwork_url: None,
            isrc_code: Some("FR9W11102123".into()),
            is_preview: false,
            is_liked: true,
        };

        let snapshot = PlaybackSnapshot {
            status: PlaybackStatus::Playing,
            current_queue_item_id: Some("qi-1".into()),
            current_track: Some(track.clone()),
            position_ms: 12_500,
            duration_ms: 243_000,
            volume_pct: 80,
            is_muted: false,
            shuffle_mode: true,
            repeat_mode: RepeatMode::All,
            is_cross_matched: true,
        };

        let json = serde_json::to_string(&snapshot).expect("serialize PlaybackSnapshot");
        assert!(json.contains(r#""status":"PLAYING""#));
        assert!(json.contains(r#""provider":"SP""#));
        assert!(json.contains(r#""repeat_mode":"ALL""#));
        assert!(json.contains(r#""current_queue_item_id":"qi-1""#));

        let decoded: PlaybackSnapshot =
            serde_json::from_str(&json).expect("deserialize PlaybackSnapshot");
        assert_eq!(decoded, snapshot);
    }

    #[test]
    fn round_trips_playback_state_record_asm01_fields() {
        let rec = PlaybackStateRecord {
            state_id: 1,
            current_queue_item_id: Some("qi-42".into()),
            position_ms: 5_000,
            volume_pct: 75,
            is_muted: false,
            shuffle_mode: false,
            repeat_mode: RepeatMode::One,
            updated_at: "2026-12-06T00:00:00Z".into(),
        };

        let json = serde_json::to_string(&rec).expect("serialize PlaybackStateRecord");
        assert!(json.contains(r#""current_queue_item_id":"qi-42""#));
        assert!(!json.contains("current_track_id"));
        assert!(!json.contains("is_current"));

        let decoded: PlaybackStateRecord =
            serde_json::from_str(&json).expect("deserialize PlaybackStateRecord");
        assert_eq!(decoded, rec);
    }
}
