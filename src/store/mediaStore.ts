import { create } from "zustand";
import {
  EMPTY_SYSTEM_MEDIA_STATE,
  mediaCycleRepeat,
  mediaGetState,
  mediaNextTrack,
  mediaPrevTrack,
  mediaSeek,
  mediaSeekRelative,
  mediaTogglePlayPause,
  mediaToggleShuffle,
  type SystemMediaState,
} from "../ipc";
import { mergeMediaStatePreservingArtwork } from "../utils/mediaSyncLogic";

interface MediaStoreState {
  media: SystemMediaState;
  hydrate: () => Promise<void>;
  applyMediaState: (next: SystemMediaState) => void;
  togglePlayPause: () => Promise<void>;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  seekRelative: (deltaMs: number) => Promise<void>;
  toggleShuffle: () => Promise<void>;
  cycleRepeat: () => Promise<void>;
}

export const useMediaStore = create<MediaStoreState>((set) => ({
  media: EMPTY_SYSTEM_MEDIA_STATE,

  hydrate: async () => {
    try {
      const next = await mediaGetState();
      set((state) => ({
        media: mergeMediaStatePreservingArtwork(state.media, next),
      }));
    } catch {
      // Non-Tauri browser preview
    }
  },

  applyMediaState: (next) =>
    set((state) => ({
      media: mergeMediaStatePreservingArtwork(state.media, next),
    })),

  togglePlayPause: async () => {
    set((state) =>
      state.media.has_active_session
        ? {
            media: { ...state.media, is_playing: !state.media.is_playing },
          }
        : state,
    );
    try {
      await mediaTogglePlayPause();
    } catch {
      // Ignore in browser preview
    }
  },

  nextTrack: async () => {
    try {
      await mediaNextTrack();
    } catch {
      // Ignore in browser preview
    }
  },

  prevTrack: async () => {
    try {
      await mediaPrevTrack();
    } catch {
      // Ignore in browser preview
    }
  },

  seek: async (positionMs) => {
    set((state) => ({
      media: {
        ...state.media,
        position_ms: Math.max(0, Math.round(positionMs)),
        last_updated_ms: Date.now(),
      },
    }));
    try {
      await mediaSeek(positionMs);
    } catch {
      // Ignore in browser preview
    }
  },

  seekRelative: async (deltaMs) => {
    set((state) => {
      const min = state.media.min_seek_ms;
      const max =
        state.media.max_seek_ms > 0
          ? state.media.max_seek_ms
          : state.media.duration_ms;
      const upper = Math.max(min, max);
      const nextPos = Math.max(
        min,
        Math.min(upper, Math.round(state.media.position_ms + deltaMs)),
      );
      return {
        media: {
          ...state.media,
          position_ms: nextPos,
          last_updated_ms: Date.now(),
        },
      };
    });
    try {
      await mediaSeekRelative(deltaMs);
    } catch {
      // Ignore in browser preview
    }
  },

  toggleShuffle: async () => {
    try {
      await mediaToggleShuffle();
    } catch {
      // Ignore in browser preview
    }
  },

  cycleRepeat: async () => {
    try {
      await mediaCycleRepeat();
    } catch {
      // Ignore in browser preview
    }
  },
}));
