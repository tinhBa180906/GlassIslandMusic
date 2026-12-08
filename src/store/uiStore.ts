import { create } from "zustand";
import {
  SPLIT_PILL_HOLD_MS,
  type SplitActivityEvent,
  type SplitActivityPayload,
} from "../components/island/splitPillLogic";

export type VisibleIslandState = "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
export type ThemeMode = "dark" | "light";
export type NotchStyle = "floating" | "docked";
export type IslandPanelTab =
  | "MUSIC"
  | "LYRICS"
  | "APPS"
  | "SYSTEM"
  | "WEATHER"
  | "TODO"
  | "CALENDAR"
  | "TIMER"
  | "CLIPBOARD"
  | "NOTES"
  | "TEXT_TOOLS"
  | "CAPTURE"
  | "SHELF"
  | "CONTROLS";

function isInputCapablePanel(panel: IslandPanelTab): boolean {
  return (
    panel === "TODO" ||
    panel === "CALENDAR" ||
    panel === "TIMER" ||
    panel === "WEATHER" ||
    panel === "APPS" ||
    panel === "CLIPBOARD" ||
    panel === "TEXT_TOOLS" ||
    panel === "NOTES"
  );
}

const THEME_STORAGE_KEY = "glassisland.ui.theme.v1";
const PET_STORAGE_KEY = "glassisland.ui.pet.v1";
const WAVE_STORAGE_KEY = "glassisland.ui.wave.v1";
const NOTCH_STYLE_STORAGE_KEY = "glassisland.notchStyle.v2";
const AUTO_TUCK_STORAGE_KEY = "glassisland.ui.smart_auto_tuck.v1";
const GHOST_CLICK_STORAGE_KEY = "glassisland.ui.ghost_click_through.v1";
const SYNCED_LYRICS_STORAGE_KEY = "glassisland.ui.synced_lyrics.v1";
const VISUALIZER_STORAGE_KEY = "glassisland.ui.visualizer.v1";

function loadStoredTheme(): ThemeMode {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "light"
      ? "light"
      : "dark";
  } catch {
    return "dark";
  }
}

function loadStoredNotchStyle(): NotchStyle {
  try {
    return window.localStorage.getItem(NOTCH_STYLE_STORAGE_KEY) === "floating"
      ? "floating"
      : "docked";
  } catch {
    return "docked";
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
  notchStyle: NotchStyle;
  smartAutoTuck: boolean;
  ghostClickThrough: boolean;
  syncedLyricsEnabled: boolean;
  visualizerEnabled: boolean;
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
  setNotchStyle: (style: NotchStyle) => void;
  toggleNotchStyle: () => void;
  setSmartAutoTuck: (enabled: boolean) => void;
  setGhostClickThrough: (enabled: boolean) => void;
  setSyncedLyricsEnabled: (enabled: boolean) => void;
  setVisualizerEnabled: (enabled: boolean) => void;
  setSearchFocused: (focused: boolean) => void;
  setEcoModeActive: (active: boolean) => void;
  setLiquidFrameReady: (ready: boolean) => void;
  setSystemNotice: (notice: string | null) => void;
  triggerSplitActivity: (payload: SplitActivityPayload) => void;
  clearSplitActivity: (expectedId?: number) => void;
}

export const useUiStore = create<UiStoreState>((set) => ({
  islandState: "COMPACT",
  activePanel: "MUSIC",
  liveLyricsMode: true,
  themeMode: loadStoredTheme(),
  petEnabled: loadStoredBool(PET_STORAGE_KEY, true),
  waveEnabled: loadStoredBool(WAVE_STORAGE_KEY, true),
  notchStyle: loadStoredNotchStyle(),
  smartAutoTuck: loadStoredBool(AUTO_TUCK_STORAGE_KEY, true),
  ghostClickThrough: loadStoredBool(GHOST_CLICK_STORAGE_KEY, true),
  syncedLyricsEnabled: loadStoredBool(SYNCED_LYRICS_STORAGE_KEY, true),
  visualizerEnabled: loadStoredBool(VISUALIZER_STORAGE_KEY, true),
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

  setNotchStyle: (notchStyle) => {
    persistStorage(NOTCH_STYLE_STORAGE_KEY, notchStyle);
    set({ notchStyle });
  },

  toggleNotchStyle: () =>
    set((state) => {
      const next: NotchStyle =
        state.notchStyle === "docked" ? "floating" : "docked";
      persistStorage(NOTCH_STYLE_STORAGE_KEY, next);
      return { notchStyle: next };
    }),

  setSmartAutoTuck: (smartAutoTuck) => {
    persistStorage(AUTO_TUCK_STORAGE_KEY, String(smartAutoTuck));
    set({ smartAutoTuck });
  },

  setGhostClickThrough: (ghostClickThrough) => {
    persistStorage(GHOST_CLICK_STORAGE_KEY, String(ghostClickThrough));
    set({ ghostClickThrough });
  },

  setSyncedLyricsEnabled: (syncedLyricsEnabled) => {
    persistStorage(SYNCED_LYRICS_STORAGE_KEY, String(syncedLyricsEnabled));
    set({ syncedLyricsEnabled });
  },

  setVisualizerEnabled: (visualizerEnabled) => {
    persistStorage(VISUALIZER_STORAGE_KEY, String(visualizerEnabled));
    set({ visualizerEnabled });
  },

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

// Cross-window live sync between Settings and Island windows via localStorage `storage` events
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (!event.key) return;
    switch (event.key) {
      case THEME_STORAGE_KEY:
        useUiStore.setState({
          themeMode: event.newValue === "light" ? "light" : "dark",
        });
        break;
      case PET_STORAGE_KEY:
        useUiStore.setState({ petEnabled: event.newValue !== "false" });
        break;
      case WAVE_STORAGE_KEY:
        useUiStore.setState({ waveEnabled: event.newValue !== "false" });
        break;
      case NOTCH_STYLE_STORAGE_KEY:
        useUiStore.setState({
          notchStyle: event.newValue === "floating" ? "floating" : "docked",
        });
        break;
      case AUTO_TUCK_STORAGE_KEY:
        useUiStore.setState({ smartAutoTuck: event.newValue !== "false" });
        break;
      case GHOST_CLICK_STORAGE_KEY:
        useUiStore.setState({ ghostClickThrough: event.newValue !== "false" });
        break;
      case SYNCED_LYRICS_STORAGE_KEY:
        useUiStore.setState({ syncedLyricsEnabled: event.newValue !== "false" });
        break;
      case VISUALIZER_STORAGE_KEY:
        useUiStore.setState({ visualizerEnabled: event.newValue !== "false" });
        break;
    }
  });
}
