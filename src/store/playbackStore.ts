import { create } from "zustand";
import {
  getPlaybackSnapshot,
  getQueue,
  normalizeAppError,
  playbackControl,
  playQueueItem as ipcPlayQueueItem,
  playTrack as ipcPlayTrack,
  removeQueueItem as ipcRemoveQueueItem,
  reorderQueue as ipcReorderQueue,
  toggleLikeTrack,
  type PlaybackControlOptions,
  type PlayTrackOptions,
} from "../ipc";
import type {
  AppError,
  PlaybackAction,
  PlaybackSnapshot,
  QueueItem,
  QueueUpdatedEvent,
} from "../types";

const DEFAULT_SNAPSHOT: PlaybackSnapshot = {
  status: "STOPPED",
  current_queue_item_id: null,
  current_track: null,
  position_ms: 0,
  duration_ms: 0,
  volume_pct: 80,
  is_muted: false,
  shuffle_mode: false,
  repeat_mode: "OFF",
  is_cross_matched: false,
};

interface PlaybackStoreState {
  snapshot: PlaybackSnapshot;
  queue: QueueItem[];
  isLoading: boolean;
  lastError: AppError | null;

  hydrate: () => Promise<void>;
  applySnapshot: (snapshot: PlaybackSnapshot) => void;
  applyQueue: (event: QueueUpdatedEvent) => void;
  clearError: () => void;

  playTrack: (trackId: string, options?: PlayTrackOptions) => Promise<void>;
  control: (
    action: PlaybackAction,
    options?: PlaybackControlOptions,
  ) => Promise<void>;
  playQueueItem: (queueItemId: string) => Promise<void>;
  reorderQueue: (fromIndex: number, toIndex: number) => Promise<void>;
  removeQueueItem: (queueItemId: string) => Promise<void>;
  toggleLikeCurrent: () => Promise<void>;
}

export const usePlaybackStore = create<PlaybackStoreState>((set, get) => ({
  snapshot: DEFAULT_SNAPSHOT,
  queue: [],
  isLoading: false,
  lastError: null,

  hydrate: async () => {
    set({ isLoading: true });
    try {
      const [snapshot, queueEvent] = await Promise.all([
        getPlaybackSnapshot(),
        getQueue(),
      ]);
      set({
        snapshot,
        queue: queueEvent.items,
        isLoading: false,
        lastError: null,
      });
    } catch (err: unknown) {
      set({
        isLoading: false,
        lastError: normalizeAppError(err),
      });
    }
  },

  applySnapshot: (snapshot) =>
    set({
      snapshot,
      lastError: null,
    }),

  applyQueue: (event) =>
    set((state) => ({
      queue: event.items,
      snapshot: {
        ...state.snapshot,
        current_queue_item_id: event.current_queue_item_id,
      },
    })),

  clearError: () => set({ lastError: null }),

  playTrack: async (trackId, options) => {
    set({ isLoading: true, lastError: null });
    try {
      await ipcPlayTrack(trackId, options);
      set({ isLoading: false });
    } catch (err: unknown) {
      set({
        isLoading: false,
        lastError: normalizeAppError(err),
      });
    }
  },

  control: async (action, options) => {
    // Optimistic updates for responsive scrub/volume controls
    if (action === "SEEK" && options?.positionMs !== undefined) {
      const clamped = Math.max(
        0,
        Math.min(get().snapshot.duration_ms, Math.round(options.positionMs)),
      );
      set((state) => ({
        snapshot: { ...state.snapshot, position_ms: clamped },
      }));
    } else if (action === "VOLUME" && options?.volumePct !== undefined) {
      const clamped = Math.max(0, Math.min(100, Math.round(options.volumePct)));
      set((state) => ({
        snapshot: {
          ...state.snapshot,
          volume_pct: clamped,
          is_muted: clamped === 0 ? true : state.snapshot.is_muted,
        },
      }));
    }

    try {
      await playbackControl(action, options);
      set({ lastError: null });
    } catch (err: unknown) {
      set({ lastError: normalizeAppError(err) });
    }
  },

  playQueueItem: async (queueItemId) => {
    set({ isLoading: true, lastError: null });
    try {
      await ipcPlayQueueItem(queueItemId);
      set({ isLoading: false });
    } catch (err: unknown) {
      set({
        isLoading: false,
        lastError: normalizeAppError(err),
      });
    }
  },

  reorderQueue: async (fromIndex, toIndex) => {
    if (fromIndex === toIndex) {
      return;
    }
    try {
      await ipcReorderQueue(fromIndex, toIndex);
      set({ lastError: null });
    } catch (err: unknown) {
      set({ lastError: normalizeAppError(err) });
    }
  },

  removeQueueItem: async (queueItemId) => {
    try {
      await ipcRemoveQueueItem(queueItemId);
      set({ lastError: null });
    } catch (err: unknown) {
      set({ lastError: normalizeAppError(err) });
    }
  },

  toggleLikeCurrent: async () => {
    const currentTrack = get().snapshot.current_track;
    if (!currentTrack) {
      return;
    }
    try {
      const res = await toggleLikeTrack(currentTrack.track_id);
      set((state) => {
        const updatedTrack =
          state.snapshot.current_track &&
          state.snapshot.current_track.track_id === res.track_id
            ? { ...state.snapshot.current_track, is_liked: res.is_liked }
            : state.snapshot.current_track;
        const updatedQueue = state.queue.map((item) =>
          item.track.track_id === res.track_id
            ? { ...item, track: { ...item.track, is_liked: res.is_liked } }
            : item,
        );
        return {
          snapshot: { ...state.snapshot, current_track: updatedTrack },
          queue: updatedQueue,
          lastError: null,
        };
      });
    } catch (err: unknown) {
      set({ lastError: normalizeAppError(err) });
    }
  },
}));
