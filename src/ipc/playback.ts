import type {
  PlaybackAction,
  PlaybackSnapshot,
  PlayTrackResponse,
  QueueUpdatedEvent,
  ToggleLikeTrackResponse,
  UnifiedTrack,
} from "../types";
import { invokeCommand } from "./client";

export interface PlayTrackOptions {
  track?: UnifiedTrack;
  replaceQueue?: boolean;
  forceCrossMatch?: boolean;
}

export interface PlaybackControlOptions {
  positionMs?: number;
  volumePct?: number;
}

export async function playTrack(
  trackId: string,
  options?: PlayTrackOptions,
): Promise<PlayTrackResponse> {
  return invokeCommand<
    PlayTrackResponse,
    {
      track_id: string;
      track?: UnifiedTrack;
      replace_queue?: boolean;
      force_cross_match?: boolean;
    }
  >("playback_play_track", {
    track_id: trackId,
    track: options?.track,
    replace_queue: options?.replaceQueue,
    force_cross_match: options?.forceCrossMatch,
  });
}

export async function playbackControl(
  action: PlaybackAction,
  options?: PlaybackControlOptions,
): Promise<void> {
  return invokeCommand<
    void,
    {
      action: PlaybackAction;
      position_ms?: number;
      volume_pct?: number;
    }
  >("playback_control", {
    action,
    position_ms: options?.positionMs,
    volume_pct: options?.volumePct,
  });
}

export async function reorderQueue(
  fromIndex: number,
  toIndex: number,
): Promise<void> {
  return invokeCommand<void, { from_index: number; to_index: number }>(
    "queue_reorder",
    {
      from_index: fromIndex,
      to_index: toIndex,
    },
  );
}

export async function removeQueueItem(queueItemId: string): Promise<void> {
  return invokeCommand<void, { queue_item_id: string }>("queue_remove", {
    queue_item_id: queueItemId,
  });
}

export async function getPlaybackSnapshot(): Promise<PlaybackSnapshot> {
  return invokeCommand<PlaybackSnapshot>("playback_get_snapshot");
}

export async function getQueue(): Promise<QueueUpdatedEvent> {
  return invokeCommand<QueueUpdatedEvent>("queue_get");
}

export async function playQueueItem(queueItemId: string): Promise<void> {
  return invokeCommand<void, { queue_item_id: string }>("queue_play_item", {
    queue_item_id: queueItemId,
  });
}

export async function toggleLikeTrack(
  trackId: string,
): Promise<ToggleLikeTrackResponse> {
  return invokeCommand<ToggleLikeTrackResponse, { track_id: string }>(
    "toggle_like_track",
    {
      track_id: trackId,
    },
  );
}
