pub mod binary;
pub mod domain;
pub mod error;
pub mod ipc;
pub mod logging;
pub mod secret;

pub use binary::{
    pack_dxgi_header, pack_fft_frame, DXGI_DEFAULT_HEIGHT, DXGI_DEFAULT_WIDTH, DXGI_HEADER_BYTES,
    FFT_BAND_COUNT, FFT_FRAME_BYTES,
};
pub use domain::{
    AccountTier, AppSetting, CrossMatchMapping, CrossMatchMethod, EffectiveGlassMode,
    EventSeverity, GlassMode, HotkeyBinding, IslandBounds, IslandState, LyricsData, MonitorInfo,
    PingResponse, PlaybackAction, PlaybackSnapshot, PlaybackStateRecord, PlaybackStatus,
    PlaylistSourceType, ProviderAccount, ProviderKind, ProviderSearchError, QueueItem, QueueMode,
    RepeatMode, SearchFilter, SearchResult, SettingCategory, SyncedLyricLine, SystemEventType,
    UnifiedPlaylist, UnifiedTrack,
};
pub use error::{AppError, AppResult, CoreError, ErrorCode};
pub use ipc::{
    AuthConnectProviderRequest, AuthConnectProviderResponse, AuthDisconnectRequest,
    GetPlaylistsRequest, IslandSystemEvent, LyricsFetchRequest, PlayTrackRequest,
    PlayTrackResponse, PlaybackControlRequest, QueueRemoveRequest, QueueReorderRequest,
    QueueUpdatedEvent, SearchUnifiedRequest, SetGlassModeRequest, SetGlassModeResponse,
    SetTargetMonitorRequest, SettingsGetAllResponse, SettingsUpdateRequest,
    StorageClearCacheResponse, StorageFactoryResetRequest, EVENT_CLIPBOARD_CHANGED,
    EVENT_ISLAND_SYSTEM, EVENT_PLAYBACK_STATE, EVENT_QUEUE_UPDATED,
};
pub use logging::init_logging;
pub use secret::RedactedSecret;
