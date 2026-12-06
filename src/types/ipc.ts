import type {
  AccountTier,
  EffectiveGlassMode,
  GlassMode,
  HotkeyBinding,
  PlaybackAction,
  ProviderKind,
  SettingCategory,
} from "./domain";

export type { AppError, AppErrorCode, ErrorCode, PingResponse } from "./domain";

export interface SetGlassModeRequest {
  mode: GlassMode;
}

export interface SetGlassModeResponse {
  requested: GlassMode;
  effective: EffectiveGlassMode;
  reason?: string;
}

export interface SetTargetMonitorRequest {
  monitor_id: string;
}

export interface PlayTrackRequest {
  track_id: string;
  replace_queue?: boolean;
  force_cross_match?: boolean;
}

export interface PlayTrackResponse {
  queue_item_id: string;
}

export interface PlaybackControlRequest {
  action: PlaybackAction;
  position_ms?: number;
  volume_pct?: number;
}

export interface QueueReorderRequest {
  from_index: number;
  to_index: number;
}

export interface QueueRemoveRequest {
  queue_item_id: string;
}

export interface SearchUnifiedRequest {
  query: string;
  providers?: ProviderKind[];
  limit_per_provider?: number;
}

export interface GetPlaylistsRequest {
  include_tracks?: boolean;
}

export interface ToggleLikeTrackRequest {
  track_id: string;
}

export interface ToggleLikeTrackResponse {
  track_id: string;
  is_liked: boolean;
}

export interface LyricsFetchRequest {
  track_id: string;
}

export interface AuthConnectProviderRequest {
  provider: ProviderKind;
  custom_client_id?: string;
  session_cookie?: string;
  profile_url?: string;
  oauth_token?: string;
  display_name?: string;
}

export interface AuthConnectProviderResponse {
  account_id: string;
  provider: ProviderKind;
  display_name: string;
  account_tier: AccountTier;
}

export interface AuthDisconnectRequest {
  account_id: string;
}

export interface SettingsGetAllResponse {
  settings: Record<string, string>;
  hotkeys: HotkeyBinding[];
}

export interface SettingsUpdateRequest {
  key: string;
  value: string;
  category: SettingCategory;
}

export interface StorageClearCacheResponse {
  tracks_removed: number;
  lyrics_removed: number;
  bytes_reclaimed: number;
}

export interface StorageFactoryResetRequest {
  confirm: true;
}
