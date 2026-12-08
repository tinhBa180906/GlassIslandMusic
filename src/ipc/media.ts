import { invokeCommand } from "./client";

export const EVENT_MEDIA_STATE = "media:state";

export type MediaPlaybackStatus = "PLAYING" | "PAUSED" | "STOPPED" | "CLOSED";
export type MediaRepeatMode = "off" | "all" | "one";

export interface SystemMediaState {
  has_session: boolean;
  has_active_session: boolean;
  playback_status: MediaPlaybackStatus | string;
  track_key: string;
  title: string;
  artist: string;
  album: string;
  is_playing: boolean;
  position_ms: number;
  duration_ms: number;
  min_seek_ms: number;
  max_seek_ms: number;
  last_updated_ms: number;
  source_app_id: string;
  source_name: string;
  artwork_data_url: string | null;
  shuffle_active: boolean;
  is_shuffle_active: boolean;
  repeat_mode: MediaRepeatMode | string;
  can_seek: boolean;
  can_next: boolean;
  can_prev: boolean;
  can_repeat: boolean;
  can_shuffle: boolean;
}

export const EMPTY_SYSTEM_MEDIA_STATE: SystemMediaState = {
  has_session: false,
  has_active_session: false,
  playback_status: "STOPPED",
  track_key: "",
  title: "",
  artist: "",
  album: "",
  is_playing: false,
  position_ms: 0,
  duration_ms: 0,
  min_seek_ms: 0,
  max_seek_ms: 0,
  last_updated_ms: 0,
  source_app_id: "",
  source_name: "",
  artwork_data_url: null,
  shuffle_active: false,
  is_shuffle_active: false,
  repeat_mode: "off",
  can_seek: false,
  can_next: false,
  can_prev: false,
  can_repeat: false,
  can_shuffle: false,
};

export function mediaGetState(): Promise<SystemMediaState> {
  return invokeCommand<SystemMediaState>("media_get_state");
}

export function mediaTogglePlayPause(): Promise<void> {
  return invokeCommand<void>("media_toggle_play_pause");
}

export function mediaNextTrack(): Promise<void> {
  return invokeCommand<void>("media_next_track");
}

export function mediaPrevTrack(): Promise<void> {
  return invokeCommand<void>("media_prev_track");
}

export function mediaSeek(positionMs: number): Promise<void> {
  return invokeCommand<void, { position_ms: number }>("media_seek", {
    position_ms: Math.max(0, Math.round(positionMs)),
  });
}

export function mediaSeekRelative(deltaMs: number): Promise<void> {
  return invokeCommand<void, { delta_ms: number }>("media_seek_relative", {
    delta_ms: Math.round(deltaMs),
  });
}

export function mediaToggleShuffle(): Promise<void> {
  return invokeCommand<void>("media_toggle_shuffle");
}

export function mediaCycleRepeat(): Promise<void> {
  return invokeCommand<void>("media_cycle_repeat");
}
