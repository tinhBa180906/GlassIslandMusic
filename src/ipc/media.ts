import { invokeCommand } from "./client";

export const EVENT_MEDIA_STATE = "media:state";

export interface SystemMediaState {
  has_session: boolean;
  track_key: string;
  title: string;
  artist: string;
  album: string;
  is_playing: boolean;
  position_ms: number;
  duration_ms: number;
  last_updated_ms: number;
  source_app_id: string;
  source_name: string;
  artwork_data_url: string | null;
  shuffle_active: boolean;
  repeat_mode: "OFF" | "ALL" | "ONE" | string;
}

export const EMPTY_SYSTEM_MEDIA_STATE: SystemMediaState = {
  has_session: false,
  track_key: "",
  title: "",
  artist: "",
  album: "",
  is_playing: false,
  position_ms: 0,
  duration_ms: 0,
  last_updated_ms: 0,
  source_app_id: "",
  source_name: "Media",
  artwork_data_url: null,
  shuffle_active: false,
  repeat_mode: "OFF",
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

export function mediaToggleShuffle(): Promise<void> {
  return invokeCommand<void>("media_toggle_shuffle");
}

export function mediaCycleRepeat(): Promise<void> {
  return invokeCommand<void>("media_cycle_repeat");
}
