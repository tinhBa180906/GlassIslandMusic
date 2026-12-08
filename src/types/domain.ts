export type ErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "RATE_LIMITED"
  | "NETWORK_ERROR"
  | "PROVIDER_ERROR"
  | "AUDIO_DEVICE_ERROR"
  | "DXGI_UNAVAILABLE"
  | "STORAGE_ERROR"
  | "INTERNAL_ERROR";

export type AppErrorCode = ErrorCode;

export interface AppError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
}

export type ProviderKind = "YTM" | "SC" | "SP";
export type ProviderId = ProviderKind;

export type AccountTier = "FREE" | "PREMIUM";
export type PlaylistSourceType = "LOCAL" | "SYNC";
export type RepeatMode = "OFF" | "ONE" | "ALL";
export type SettingCategory = "UI" | "AUDIO" | "SYS";
export type GlassMode = "AUTO" | "LIQUID" | "ECO";
export type EffectiveGlassMode = "LIQUID" | "ECO";
export type IslandState = "HIDDEN" | "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
export type PlaybackStatus = "STOPPED" | "BUFFERING" | "PLAYING" | "PAUSED";
export type QueueMode = "NORMAL" | "SHUFFLE";

export type PlaybackAction =
  | "PLAY"
  | "PAUSE"
  | "TOGGLE"
  | "NEXT"
  | "PREV"
  | "SEEK"
  | "VOLUME"
  | "MUTE_TOGGLE"
  | "SHUFFLE_TOGGLE"
  | "REPEAT_CYCLE";

export type SearchFilter = "ALL" | "YTM" | "SC" | "SP";
export type CrossMatchMethod = "ISRC" | "FUZZY" | "MANUAL";

export type SystemEventType =
  | "FULLSCREEN_ENTER"
  | "FULLSCREEN_EXIT"
  | "GLASS_MODE_FALLBACK"
  | "SPLIT_PILL_TOAST"
  | "FOCUS_SEARCH"
  | "FOCUS_COMMAND"
  | "TOGGLE_ISLAND"
  | "TOGGLE_LYRICS";

export type EventSeverity = "INFO" | "WARN" | "ERROR";

export interface UnifiedTrack {
  track_id: string;
  provider: ProviderKind;
  provider_track_id: string;
  title: string;
  artist: string;
  album: string | null;
  duration_ms: number;
  artwork_url: string | null;
  isrc_code: string | null;
  is_preview: boolean;
  is_liked: boolean;
}

export type TrackDto = UnifiedTrack;

export interface QueueItem {
  queue_item_id: string;
  track: UnifiedTrack;
  position_index: number;
  resolved_provider: ProviderKind | null;
}

export type QueueItemDto = QueueItem;

export interface PlaybackStateRecord {
  state_id: number;
  current_queue_item_id: string | null;
  position_ms: number;
  volume_pct: number;
  is_muted: boolean;
  shuffle_mode: boolean;
  repeat_mode: RepeatMode;
  updated_at: string;
}

export interface PlaybackSnapshot {
  status: PlaybackStatus;
  current_queue_item_id: string | null;
  current_track: UnifiedTrack | null;
  position_ms: number;
  duration_ms: number;
  volume_pct: number;
  is_muted: boolean;
  shuffle_mode: boolean;
  repeat_mode: RepeatMode;
  is_cross_matched: boolean;
}

export interface ProviderAccount {
  account_id: string;
  provider: ProviderKind;
  external_user_id: string;
  display_name: string;
  avatar_url: string | null;
  account_tier: AccountTier;
  credential_ref: string;
  connected_at: string;
  updated_at: string;
}

export interface UnifiedPlaylist {
  playlist_id: string;
  name: string;
  source_type: PlaylistSourceType;
  provider: ProviderKind | null;
  track_count: number;
  tracks?: UnifiedTrack[];
}

export interface CrossMatchMapping {
  source_track_id: string;
  target_track_id: string;
  match_method: CrossMatchMethod;
  confidence: number;
  created_at: string;
}

export interface SyncedLyricLine {
  time_ms: number;
  text: string;
}

export interface LyricsData {
  track_id: string;
  synced: boolean;
  lines: SyncedLyricLine[];
  source: string;
}

export interface IslandBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  needs_focus: boolean;
}

export interface MonitorInfo {
  monitor_id: string;
  name: string;
  width_px: number;
  height_px: number;
  dpi_scale: number;
  is_primary: boolean;
}

export interface AppSetting {
  setting_key: string;
  value: string;
  category: SettingCategory;
  updated_at: string;
}

export interface HotkeyBinding {
  action_id: string;
  shortcut: string;
  enabled: boolean;
}

export interface ProviderSearchError {
  provider: ProviderKind;
  error: AppError;
}

export interface SearchResult {
  query: string;
  results: UnifiedTrack[];
  provider_errors: ProviderSearchError[];
}

export interface PingResponse {
  status: string;
  app_version: string;
}

export interface TodoItem {
  id: string;
  title: string;
  completed: boolean;
  due_date: string | null;
  created_at: number;
  completed_at: number | null;
}

export interface WeatherCityOption {
  name: string;
  country: string;
  admin1: string | null;
  lat: number;
  lon: number;
}

export interface WeatherHourlyPoint {
  time: string;
  temp_c: number;
  weather_code: number;
}

export interface WeatherDailyPoint {
  date: string;
  min_c: number;
  max_c: number;
  weather_code: number;
  sunrise: string;
  sunset: string;
}

export interface WeatherReport {
  city: string;
  lat: number;
  lon: number;
  temp_c: number;
  feels_like_c: number;
  weather_code: number;
  condition: string;
  humidity_pct: number;
  wind_kmh: number;
  sunrise: string;
  sunset: string;
  hourly: WeatherHourlyPoint[];
  daily: WeatherDailyPoint[];
  fetched_at_ms: number;
}

export interface ClipboardItem {
  id: string;
  content: string;
  content_hash: string;
  pinned: boolean;
  created_at: number;
  updated_at: number;
}

export interface NoteItem {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  created_at: number;
  updated_at: number;
}

export interface ReminderItem {
  id: string;
  title: string;
  trigger_at: number;
  triggered: boolean;
  created_at: number;
}

export interface ScreenshotResult {
  path: string;
  filename: string;
  width: number;
  height: number;
  thumbnail_data_url: string;
}

export interface SampledColor {
  r: number;
  g: number;
  b: number;
  hex: string;
  rgb: string;
  hsl: string;
  x: number;
  y: number;
  left_button_down: boolean;
  escape_down?: boolean;
}

export type ShelfFileCategory =
  | "image"
  | "audio"
  | "video"
  | "document"
  | "code"
  | "archive"
  | "folder"
  | "other";

export interface ShelfFileItem {
  path: string;
  name: string;
  extension: string;
  size_bytes: number;
  is_dir: boolean;
  category: ShelfFileCategory | string;
}

export interface SystemVolumeState {
  volume_pct: number;
  muted: boolean;
  supported: boolean;
}

export interface PinnedAppCandidate {
  name: string;
  path: string;
  icon_data_url: string | null;
}

export interface DiscoveredApp {
  name: string;
  path: string;
}
