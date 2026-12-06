import { create } from "zustand";
import type { ProviderKind } from "../types";

export type VisibleIslandState = "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
export type IslandPanelTab = "SEARCH" | "LYRICS" | "QUEUE";

// M1 preview state — replaced by real playbackStore in WBS-2.4
export interface PreviewTrack {
  id: string;
  provider: ProviderKind;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  dominantColor: string;
  accentColor: string;
  artGradient: string;
  isPreview: boolean;
}

// M1 preview state — replaced by real playbackStore in WBS-2.4
export const M1_PREVIEW_TRACKS: readonly PreviewTrack[] = [
  {
    id: "m1-ytm-1",
    provider: "YTM",
    title: "Blinding Lights",
    artist: "The Weeknd",
    album: "After Hours",
    durationMs: 200_000,
    dominantColor: "#FF2D55",
    accentColor: "#7C3AED",
    artGradient: "linear-gradient(135deg, #FF2D55 0%, #5B21B6 100%)",
    isPreview: false,
  },
  {
    id: "m1-sc-2",
    provider: "SC",
    title: "Sunset Drive (Ambient Mix)",
    artist: "Lofi Atelier",
    album: "Golden Hour Sessions",
    durationMs: 224_000,
    dominantColor: "#FF6B00",
    accentColor: "#F59E0B",
    artGradient: "linear-gradient(135deg, #FF6B00 0%, #B45309 100%)",
    isPreview: true,
  },
  {
    id: "m1-sp-3",
    provider: "SP",
    title: "Midnight City",
    artist: "M83",
    album: "Hurry Up, We're Dreaming",
    durationMs: 243_000,
    dominantColor: "#1DB954",
    accentColor: "#06B6D4",
    artGradient: "linear-gradient(135deg, #1DB954 0%, #0E7490 100%)",
    isPreview: false,
  },
];

interface UiStoreState {
  islandState: VisibleIslandState;
  activePanel: IslandPanelTab;
  isSearchFocused: boolean;
  ecoModeActive: boolean;
  systemNotice: string | null;

  // M1 preview state — replaced by real playbackStore in WBS-2.4
  previewTrackIndex: number;
  isPlaying: boolean;
  progressPct: number;
  volumePct: number;
  isMuted: boolean;
  likedIds: Record<string, boolean>;

  setIslandState: (state: VisibleIslandState) => void;
  openPanel: (panel: IslandPanelTab) => void;
  setActivePanel: (panel: IslandPanelTab) => void;
  setSearchFocused: (focused: boolean) => void;
  setEcoModeActive: (active: boolean) => void;
  setSystemNotice: (notice: string | null) => void;

  // M1 preview actions — replaced by real playbackStore in WBS-2.4
  togglePlay: () => void;
  nextPreviewTrack: () => void;
  prevPreviewTrack: () => void;
  setProgressPct: (pct: number) => void;
  setVolumePct: (pct: number) => void;
  toggleMuted: () => void;
  toggleLikedCurrent: () => void;
}

export const useUiStore = create<UiStoreState>((set) => ({
  islandState: "COMPACT",
  activePanel: "SEARCH",
  isSearchFocused: false,
  ecoModeActive: true,
  systemNotice: null,

  // M1 preview state — replaced by real playbackStore in WBS-2.4
  previewTrackIndex: 0,
  isPlaying: true,
  progressPct: 34,
  volumePct: 78,
  isMuted: false,
  likedIds: { "m1-ytm-1": true },

  setIslandState: (islandState) =>
    set((state) => ({
      islandState,
      isSearchFocused: islandState === "EXTENDED" ? state.isSearchFocused : false,
    })),

  openPanel: (activePanel) =>
    set({
      islandState: "EXTENDED",
      activePanel,
    }),

  setActivePanel: (activePanel) =>
    set((state) => ({
      activePanel,
      isSearchFocused: activePanel === "SEARCH" ? state.isSearchFocused : false,
    })),

  setSearchFocused: (isSearchFocused) => set({ isSearchFocused }),
  setEcoModeActive: (ecoModeActive) => set({ ecoModeActive }),
  setSystemNotice: (systemNotice) => set({ systemNotice }),

  togglePlay: () => set((state) => ({ isPlaying: !state.isPlaying })),

  nextPreviewTrack: () =>
    set((state) => ({
      previewTrackIndex: (state.previewTrackIndex + 1) % M1_PREVIEW_TRACKS.length,
      progressPct: 12,
    })),

  prevPreviewTrack: () =>
    set((state) => ({
      previewTrackIndex:
        (state.previewTrackIndex - 1 + M1_PREVIEW_TRACKS.length) %
        M1_PREVIEW_TRACKS.length,
      progressPct: 12,
    })),

  setProgressPct: (pct) =>
    set({ progressPct: Math.max(0, Math.min(100, pct)) }),

  setVolumePct: (pct) =>
    set({
      volumePct: Math.max(0, Math.min(100, Math.round(pct))),
      isMuted: pct <= 0,
    }),

  toggleMuted: () => set((state) => ({ isMuted: !state.isMuted })),

  toggleLikedCurrent: () =>
    set((state) => {
      const current = M1_PREVIEW_TRACKS[state.previewTrackIndex];
      if (!current) {
        return state;
      }
      return {
        likedIds: {
          ...state.likedIds,
          [current.id]: !state.likedIds[current.id],
        },
      };
    }),
}));

export function getPreviewTrack(index: number): PreviewTrack {
  const track = M1_PREVIEW_TRACKS[index] ?? M1_PREVIEW_TRACKS[0];
  if (!track) {
    return {
      id: "fallback",
      provider: "YTM",
      title: "GlassIsland Music",
      artist: "Ready",
      album: "",
      durationMs: 180_000,
      dominantColor: "#FF2D55",
      accentColor: "#7C3AED",
      artGradient: "linear-gradient(135deg, #FF2D55 0%, #5B21B6 100%)",
      isPreview: false,
    };
  }
  return track;
}
