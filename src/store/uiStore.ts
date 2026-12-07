import { create } from "zustand";
import {
  SPLIT_PILL_HOLD_MS,
  type SplitActivityEvent,
  type SplitActivityPayload,
} from "../components/island/splitPillLogic";

export type VisibleIslandState = "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
export type ThemeMode = "dark" | "light";
export type IslandPanelTab =
  | "SEARCH"
  | "LYRICS"
  | "QUEUE"
  | "TODO"
  | "CALENDAR"
  | "TIMER"
  | "WEATHER"
  | "COMMAND"
  | "CLIPBOARD"
  | "TEXT_TOOLS"
  | "NOTES"
  | "CAPTURE"
  | "SHELF"
  | "CONTROLS";

function isInputCapablePanel(panel: IslandPanelTab): boolean {
  return (
    panel === "SEARCH" ||
    panel === "TODO" ||
    panel === "CALENDAR" ||
    panel === "TIMER" ||
    panel === "WEATHER" ||
    panel === "COMMAND" ||
    panel === "CLIPBOARD" ||
    panel === "TEXT_TOOLS" ||
    panel === "NOTES"
  );
}

const THEME_STORAGE_KEY = "glassisland.ui.theme.v1";
const PET_STORAGE_KEY = "glassisland.ui.pet.v1";
const WAVE_STORAGE_KEY = "glassisland.ui.wave.v1";

function loadStoredTheme(): ThemeMode {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "light"
      ? "light"
      : "dark";
  } catch {
    return "dark";
  }
}

function loadStoredBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

function persistStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors
  }
}

let splitActivitySeq = 0;
let splitMergeTimer: ReturnType<typeof setTimeout> | null = null;

interface UiStoreState {
  islandState: VisibleIslandState;
  activePanel: IslandPanelTab;
  liveLyricsMode: boolean;
  themeMode: ThemeMode;
  petEnabled: boolean;
  waveEnabled: boolean;
  isSearchFocused: boolean;
  ecoModeActive: boolean;
  liquidFrameReady: boolean;
  systemNotice: string | null;
  splitActivity: SplitActivityEvent | null;

  setIslandState: (state: VisibleIslandState) => void;
  openPanel: (panel: IslandPanelTab) => void;
  setActivePanel: (panel: IslandPanelTab) => void;
  toggleLiveLyricsMode: () => void;
  setLiveLyricsMode: (enabled: boolean) => void;
  toggleThemeMode: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  togglePetEnabled: () => void;
  toggleWaveEnabled: () => void;
  setSearchFocused: (focused: boolean) => void;
  setEcoModeActive: (active: boolean) => void;
  setLiquidFrameReady: (ready: boolean) => void;
  setSystemNotice: (notice: string | null) => void;
  triggerSplitActivity: (payload: SplitActivityPayload) => void;
  clearSplitActivity: (expectedId?: number) => void;
}

export const useUiStore = create<UiStoreState>((set) => ({
  islandState: "COMPACT",
  activePanel: "SEARCH",
  liveLyricsMode: false,
  themeMode: loadStoredTheme(),
  petEnabled: loadStoredBool(PET_STORAGE_KEY, true),
  waveEnabled: loadStoredBool(WAVE_STORAGE_KEY, true),
  isSearchFocused: false,
  ecoModeActive: false,
  liquidFrameReady: false,
  systemNotice: null,
  splitActivity: null,

  setIslandState: (islandState) =>
    set((state) => ({
      islandState,
      isSearchFocused:
        islandState === "EXTENDED" && isInputCapablePanel(state.activePanel),
    })),

  openPanel: (activePanel) =>
    set({
      islandState: "EXTENDED",
      activePanel,
      isSearchFocused: isInputCapablePanel(activePanel),
    }),

  setActivePanel: (activePanel) =>
    set((state) => ({
      activePanel,
      isSearchFocused:
        state.islandState === "EXTENDED" && isInputCapablePanel(activePanel),
    })),

  toggleLiveLyricsMode: () =>
    set((state) => ({ liveLyricsMode: !state.liveLyricsMode })),

  setLiveLyricsMode: (liveLyricsMode) => set({ liveLyricsMode }),

  toggleThemeMode: () =>
    set((state) => {
      const next: ThemeMode = state.themeMode === "dark" ? "light" : "dark";
      persistStorage(THEME_STORAGE_KEY, next);
      return { themeMode: next };
    }),

  setThemeMode: (themeMode) => {
    persistStorage(THEME_STORAGE_KEY, themeMode);
    set({ themeMode });
  },

  togglePetEnabled: () =>
    set((state) => {
      const next = !state.petEnabled;
      persistStorage(PET_STORAGE_KEY, String(next));
      return { petEnabled: next };
    }),

  toggleWaveEnabled: () =>
    set((state) => {
      const next = !state.waveEnabled;
      persistStorage(WAVE_STORAGE_KEY, String(next));
      return { waveEnabled: next };
    }),

  setSearchFocused: (isSearchFocused) => set({ isSearchFocused }),
  setEcoModeActive: (ecoModeActive) =>
    set((state) => ({
      ecoModeActive,
      liquidFrameReady: ecoModeActive ? false : state.liquidFrameReady,
    })),
  setLiquidFrameReady: (liquidFrameReady) => set({ liquidFrameReady }),
  setSystemNotice: (systemNotice) => set({ systemNotice }),

  triggerSplitActivity: (payload) => {
    splitActivitySeq += 1;
    const nextId = splitActivitySeq;
    const nextEvent: SplitActivityEvent = {
      ...payload,
      id: nextId,
      createdAt: Date.now(),
    };

    if (splitMergeTimer !== null) {
      clearTimeout(splitMergeTimer);
      splitMergeTimer = null;
    }

    set({ splitActivity: nextEvent });

    splitMergeTimer = setTimeout(() => {
      splitMergeTimer = null;
      set((state) =>
        state.splitActivity && state.splitActivity.id === nextId
          ? { splitActivity: null }
          : state,
      );
    }, SPLIT_PILL_HOLD_MS);
  },

  clearSplitActivity: (expectedId) => {
    if (splitMergeTimer !== null) {
      clearTimeout(splitMergeTimer);
      splitMergeTimer = null;
    }
    set((state) => {
      if (
        expectedId !== undefined &&
        state.splitActivity &&
        state.splitActivity.id !== expectedId
      ) {
        return state;
      }
      return { splitActivity: null };
    });
  },
}));
