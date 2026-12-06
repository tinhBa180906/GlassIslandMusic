import { create } from "zustand";

export type VisibleIslandState = "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
export type IslandPanelTab = "SEARCH" | "LYRICS" | "QUEUE";

interface UiStoreState {
  islandState: VisibleIslandState;
  activePanel: IslandPanelTab;
  isSearchFocused: boolean;
  ecoModeActive: boolean;
  liquidFrameReady: boolean;
  systemNotice: string | null;

  setIslandState: (state: VisibleIslandState) => void;
  openPanel: (panel: IslandPanelTab) => void;
  setActivePanel: (panel: IslandPanelTab) => void;
  setSearchFocused: (focused: boolean) => void;
  setEcoModeActive: (active: boolean) => void;
  setLiquidFrameReady: (ready: boolean) => void;
  setSystemNotice: (notice: string | null) => void;
}

export const useUiStore = create<UiStoreState>((set) => ({
  islandState: "COMPACT",
  activePanel: "SEARCH",
  isSearchFocused: false,
  ecoModeActive: false,
  liquidFrameReady: false,
  systemNotice: null,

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
  setEcoModeActive: (ecoModeActive) =>
    set((state) => ({
      ecoModeActive,
      liquidFrameReady: ecoModeActive ? false : state.liquidFrameReady,
    })),
  setLiquidFrameReady: (liquidFrameReady) => set({ liquidFrameReady }),
  setSystemNotice: (systemNotice) => set({ systemNotice }),
}));
