import { create } from "zustand";
import {
  EMPTY_SYSTEM_MEDIA_STATE,
  mediaCycleRepeat,
  mediaGetState,
  mediaNextTrack,
  mediaPrevTrack,
  mediaSeek,
  mediaTogglePlayPause,
  mediaToggleShuffle,
  type SystemMediaState,
} from "../ipc";

interface MediaStoreState {
  media: SystemMediaState;
  hydrate: () => Promise<void>;
  applyMediaState: (next: SystemMediaState) => void;
  togglePlayPause: () => Promise<void>;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  toggleShuffle: () => Promise<void>;
  cycleRepeat: () => Promise<void>;
}

export const useMediaStore = create<MediaStoreState>((set) => ({
  media: EMPTY_SYSTEM_MEDIA_STATE,

  hydrate: async () => {
    try {
      const next = await mediaGetState();
      set({ media: next });
    } catch {
      // Non-Tauri browser preview
    }
  },

  applyMediaState: (media) => set({ media }),

  togglePlayPause: async () => {
    set((state) => ({
      media: { ...state.media, is_playing: !state.media.is_playing },
    }));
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
