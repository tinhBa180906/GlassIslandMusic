import { create } from "zustand";
import {
  SPLIT_PILL_HOLD_MS,
  type SplitActivityEvent,
  type SplitActivityPayload,
} from "../components/island/splitPillLogic";

export type VisibleIslandState = "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
export type IslandPanelTab =
  | "SEARCH"
  | "LYRICS"
  | "QUEUE"
  | "TODO"
  | "CALENDAR"
  | "TIMER";

function isInputCapablePanel(panel: IslandPanelTab): boolean {
  return (
    panel === "SEARCH" ||
    panel === "TODO" ||
    panel === "CALENDAR" ||
    panel === "TIMER"
  );
}

let splitActivitySeq = 0;
let splitMergeTimer: ReturnType<typeof setTimeout> | null = null;

interface UiStoreState {
  islandState: VisibleIslandState;
  activePanel: IslandPanelTab;
  liveLyricsMode: boolean;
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
