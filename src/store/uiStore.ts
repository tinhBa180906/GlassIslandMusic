import { create } from "zustand";
import {
  DEFAULT_HUD_PREFS,
  type HudDisplayPreferences,
} from "../utils/hudLogic";
import {
  MAX_IDLE_NOTE_CHARS,
  isIdleWidgetKind,
  type IdleWidgetKind,
} from "../utils/idleDisplayLogic";
import {
  DEFAULT_ISLAND_POSITION,
  DEFAULT_TASKBAR_AUTO_HIDE_BEHAVIOR,
  clampEdgeOffsetRatio,
  clampHorizontalOffsetPx,
  isDockEdge,
  isIslandPosition,
  islandPositionToAnchor,
  type DockEdge,
  type FloatingAnchorPos,
  type IslandPosition,
  type TaskbarAutoHideBehavior,
} from "../utils/notchBehavior";
import type { TaskbarState } from "../ipc/window";
import {
  DEFAULT_APPEARANCE_CONFIG,
  clampGlowIntensity,
  nextSurfaceStyle,
  type AccentPresetId,
  type AccentSource,
  type RimStyle,
  type SurfaceStyle,
} from "../utils/themeSurfaceLogic";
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
  | "CONTROLS"
  | "NOTIFICATIONS";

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
const AUTO_HIDE_DOCK_STORAGE_KEY = "glassisland.ui.auto_hide_dock.v1";
const HIDDEN_DOCK_TABS_STORAGE_KEY = "glassisland.ui.hidden_dock_tabs.v1";
const HEADER_BATTERY_STORAGE_KEY = "glassisland.ui.header_battery.v1";
const HUD_PREFS_STORAGE_KEY = "glassisland.ui.hud_prefs.v1";
const SURFACE_STYLE_STORAGE_KEY = "glassisland.ui.surface_style.v2";
const ACCENT_SOURCE_STORAGE_KEY = "glassisland.ui.accent_source.v1";
const ACCENT_PRESET_STORAGE_KEY = "glassisland.ui.accent_preset.v1";
const MUSIC_GLOW_STORAGE_KEY = "glassisland.ui.music_glow_intensity.v1";
const RIM_STYLE_STORAGE_KEY = "glassisland.ui.rim_style.v1";
const TINT_COMPACT_STORAGE_KEY = "glassisland.ui.tint_compact_music.v1";
const IDLE_WIDGETS_STORAGE_KEY = "glassisland.ui.idle_widgets.v1";
const IDLE_NOTE_TEXT_STORAGE_KEY = "glassisland.ui.idle_note_text.v1";
const IDLE_SHOW_SECONDS_STORAGE_KEY = "glassisland.ui.idle_show_seconds.v1";
const STARTUP_HELLO_STORAGE_KEY = "glassisland.ui.startup_hello.v1";
const STARTUP_HELLO_REPLAY_KEY = "glassisland.ui.startup_hello_replay.v1";
const ISLAND_POSITION_STORAGE_KEY = "glassisland.ui.island_position.v1";
const ISLAND_H_OFFSET_STORAGE_KEY = "glassisland.ui.island_h_offset.v1";
const TASKBAR_AUTOHIDE_STORAGE_KEY = "glassisland.ui.taskbar_autohide_behavior.v1";
const DOCK_EDGE_STORAGE_KEY = "glassisland.ui.dock_edge.v1";
const EDGE_OFFSET_RATIO_STORAGE_KEY = "glassisland.ui.edge_offset_ratio.v1";
const FLOATING_POS_STORAGE_KEY = "glassisland.ui.floating_pos.v1";
const AUTO_SILENT_BAR_STORAGE_KEY = "glassisland.ui.auto_silent_bar_max.v1";

function loadStoredDockEdge(): DockEdge {
  try {
    const raw = window.localStorage.getItem(DOCK_EDGE_STORAGE_KEY);
    if (isDockEdge(raw)) return raw;
  } catch {
    // Ignore
  }
  return islandPositionToAnchor(loadStoredIslandPosition()).dockEdge;
}

function loadStoredEdgeOffsetRatio(): number {
  try {
    const raw = window.localStorage.getItem(EDGE_OFFSET_RATIO_STORAGE_KEY);
    if (raw !== null) return clampEdgeOffsetRatio(Number(raw));
  } catch {
    // Ignore
  }
  return islandPositionToAnchor(loadStoredIslandPosition()).edgeOffsetRatio;
}

function loadStoredFloatingPos(): FloatingAnchorPos | null {
  try {
    const raw = window.localStorage.getItem(FLOATING_POS_STORAGE_KEY);
    if (!raw || raw === "null") return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      "xRatio" in parsed &&
      "yRatio" in parsed &&
      typeof (parsed as FloatingAnchorPos).xRatio === "number" &&
      typeof (parsed as FloatingAnchorPos).yRatio === "number"
    ) {
      return {
        xRatio: (parsed as FloatingAnchorPos).xRatio,
        yRatio: (parsed as FloatingAnchorPos).yRatio,
      };
    }
  } catch {
    // Ignore
  }
  return null;
}

function loadStoredIslandPosition(): IslandPosition {
  try {
    const raw = window.localStorage.getItem(ISLAND_POSITION_STORAGE_KEY);
    if (isIslandPosition(raw)) return raw;
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_ISLAND_POSITION;
}

function loadStoredHorizontalOffset(): number {
  try {
    const raw = window.localStorage.getItem(ISLAND_H_OFFSET_STORAGE_KEY);
    if (raw !== null) {
      return clampHorizontalOffsetPx(Number(raw));
    }
  } catch {
    // Ignore storage errors
  }
  return 0;
}

function loadStoredTaskbarAutoHideBehavior(): TaskbarAutoHideBehavior {
  try {
    const raw = window.localStorage.getItem(TASKBAR_AUTOHIDE_STORAGE_KEY);
    if (raw === "sync_hide" || raw === "float_dodge") return raw;
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_TASKBAR_AUTO_HIDE_BEHAVIOR;
}

const DEFAULT_TASKBAR_STATE: TaskbarState = {
  is_auto_hide: false,
  is_revealed: true,
  edge: "bottom",
  thickness_logical: 48,
};

function loadStoredIdleWidgets(): IdleWidgetKind[] {
  try {
    const raw = window.localStorage.getItem(IDLE_WIDGETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(isIdleWidgetKind);
    }
  } catch {
    // Ignore malformed JSON
  }
  return [];
}

function loadStoredIdleNoteText(): string {
  try {
    const raw = window.localStorage.getItem(IDLE_NOTE_TEXT_STORAGE_KEY);
    if (typeof raw === "string") {
      return raw.slice(0, MAX_IDLE_NOTE_CHARS);
    }
  } catch {
    // Ignore storage errors
  }
  return "";
}

function loadStoredSurfaceStyle(): SurfaceStyle {
  try {
    const raw = window.localStorage.getItem(SURFACE_STYLE_STORAGE_KEY);
    if (raw === "pitch_black" || raw === "frosted" || raw === "liquid") {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_APPEARANCE_CONFIG.surfaceStyle;
}

function loadStoredAccentSource(): AccentSource {
  try {
    return window.localStorage.getItem(ACCENT_SOURCE_STORAGE_KEY) === "preset"
      ? "preset"
      : "music";
  } catch {
    return "music";
  }
}

function loadStoredAccentPreset(): AccentPresetId {
  try {
    const raw = window.localStorage.getItem(ACCENT_PRESET_STORAGE_KEY);
    if (
      raw === "crimson" ||
      raw === "cobalt" ||
      raw === "violet" ||
      raw === "emerald" ||
      raw === "amber" ||
      raw === "monochrome"
    ) {
      return raw;
    }
    if (raw === "cyan") return "cobalt";
    if (raw === "rose") return "crimson";
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_APPEARANCE_CONFIG.accentPreset;
}

function loadStoredRimStyle(): RimStyle {
  try {
    const raw = window.localStorage.getItem(RIM_STYLE_STORAGE_KEY);
    if (raw === "none" || raw === "subtle" || raw === "music_glow") {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_APPEARANCE_CONFIG.rimStyle;
}

function loadStoredGlowIntensity(): number {
  try {
    const raw = window.localStorage.getItem(MUSIC_GLOW_STORAGE_KEY);
    if (raw !== null) {
      return clampGlowIntensity(Number.parseInt(raw, 10));
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_APPEARANCE_CONFIG.musicGlowIntensity;
}

function loadStoredStringArray(key: string): IslandPanelTab[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (x): x is IslandPanelTab => typeof x === "string" && x !== "MUSIC",
      );
    }
  } catch {
    // Ignore malformed JSON
  }
  return [];
}

function loadStoredHudPrefs(): HudDisplayPreferences {
  try {
    const raw = window.localStorage.getItem(HUD_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_HUD_PREFS };
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        ...DEFAULT_HUD_PREFS,
        ...(parsed as Partial<HudDisplayPreferences>),
      };
    }
  } catch {
    // Ignore malformed JSON
  }
  return { ...DEFAULT_HUD_PREFS };
}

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
  liquidWaveEnabled: boolean;
  notchStyle: NotchStyle;
  smartAutoTuck: boolean;
  ghostClickThrough: boolean;
  syncedLyricsEnabled: boolean;
  visualizerEnabled: boolean;
  autoHideBottomDock: boolean;
  hiddenDockTabs: IslandPanelTab[];
  showHeaderBatteryPill: boolean;
  hudPrefs: HudDisplayPreferences;
  surfaceStyle: SurfaceStyle;
  accentSource: AccentSource;
  accentPreset: AccentPresetId;
  musicGlowIntensity: number;
  rimStyle: RimStyle;
  tintCompactWithMusic: boolean;
  idleWidgets: IdleWidgetKind[];
  idleNoteText: string;
  idleShowSeconds: boolean;
  startupHelloEnabled: boolean;
  startupHelloReplayNonce: number;
  islandPosition: IslandPosition;
  islandHorizontalOffsetPx: number;
  taskbarAutoHideBehavior: TaskbarAutoHideBehavior;
  taskbarState: TaskbarState;
  dockEdge: DockEdge;
  edgeOffsetRatio: number;
  floatingPos: FloatingAnchorPos | null;
  autoSilentBarOnMaximized: boolean;
  eyedropperActive: boolean;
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
  setLiquidWaveEnabled: (enabled: boolean) => void;
  setNotchStyle: (style: NotchStyle) => void;
  toggleNotchStyle: () => void;
  setSmartAutoTuck: (enabled: boolean) => void;
  setGhostClickThrough: (enabled: boolean) => void;
  setSyncedLyricsEnabled: (enabled: boolean) => void;
  setVisualizerEnabled: (enabled: boolean) => void;
  setAutoHideBottomDock: (enabled: boolean) => void;
  toggleAutoHideBottomDock: () => void;
  toggleDockTabVisibility: (tab: IslandPanelTab) => void;
  setShowHeaderBatteryPill: (enabled: boolean) => void;
  updateHudPref: <K extends keyof HudDisplayPreferences>(
    key: K,
    value: HudDisplayPreferences[K],
  ) => void;
  setSurfaceStyle: (style: SurfaceStyle) => void;
  cycleSurfaceStyle: () => void;
  setAccentSource: (source: AccentSource) => void;
  setAccentPreset: (preset: AccentPresetId) => void;
  setMusicGlowIntensity: (intensity: number) => void;
  setRimStyle: (rim: RimStyle) => void;
  setTintCompactWithMusic: (enabled: boolean) => void;
  toggleIdleWidget: (kind: IdleWidgetKind) => void;
  setIdleWidgets: (widgets: IdleWidgetKind[]) => void;
  setIdleNoteText: (text: string) => void;
  setIdleShowSeconds: (show: boolean) => void;
  setStartupHelloEnabled: (enabled: boolean) => void;
  triggerStartupHelloReplay: () => void;
  setIslandPositionState: (position: IslandPosition) => void;
  setIslandHorizontalOffsetPx: (offsetPx: number) => void;
  setTaskbarAutoHideBehavior: (behavior: TaskbarAutoHideBehavior) => void;
  setTaskbarState: (state: TaskbarState) => void;
  setIslandAnchorState: (
    dockEdge: DockEdge,
    edgeOffsetRatio: number,
    floatingPos: FloatingAnchorPos | null,
  ) => void;
  setAutoSilentBarOnMaximized: (enabled: boolean) => void;
  resetIslandPlacement: () => void;
  setEyedropperActive: (active: boolean) => void;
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
  liquidWaveEnabled: loadStoredBool(WAVE_STORAGE_KEY, true),
  notchStyle: loadStoredNotchStyle(),
  smartAutoTuck: loadStoredBool(AUTO_TUCK_STORAGE_KEY, true),
  ghostClickThrough: loadStoredBool(GHOST_CLICK_STORAGE_KEY, true),
  syncedLyricsEnabled: loadStoredBool(SYNCED_LYRICS_STORAGE_KEY, true),
  visualizerEnabled: loadStoredBool(VISUALIZER_STORAGE_KEY, true),
  autoHideBottomDock: loadStoredBool(AUTO_HIDE_DOCK_STORAGE_KEY, true),
  hiddenDockTabs: loadStoredStringArray(HIDDEN_DOCK_TABS_STORAGE_KEY),
  showHeaderBatteryPill: loadStoredBool(HEADER_BATTERY_STORAGE_KEY, true),
  hudPrefs: loadStoredHudPrefs(),
  surfaceStyle: loadStoredSurfaceStyle(),
  accentSource: loadStoredAccentSource(),
  accentPreset: loadStoredAccentPreset(),
  musicGlowIntensity: loadStoredGlowIntensity(),
  rimStyle: loadStoredRimStyle(),
  tintCompactWithMusic: loadStoredBool(TINT_COMPACT_STORAGE_KEY, true),
  idleWidgets: loadStoredIdleWidgets(),
  idleNoteText: loadStoredIdleNoteText(),
  idleShowSeconds: loadStoredBool(IDLE_SHOW_SECONDS_STORAGE_KEY, false),
  startupHelloEnabled: loadStoredBool(STARTUP_HELLO_STORAGE_KEY, true),
  startupHelloReplayNonce: 0,
  islandPosition: loadStoredIslandPosition(),
  islandHorizontalOffsetPx: loadStoredHorizontalOffset(),
  taskbarAutoHideBehavior: loadStoredTaskbarAutoHideBehavior(),
  taskbarState: DEFAULT_TASKBAR_STATE,
  dockEdge: loadStoredDockEdge(),
  edgeOffsetRatio: loadStoredEdgeOffsetRatio(),
  floatingPos: loadStoredFloatingPos(),
  autoSilentBarOnMaximized: loadStoredBool(AUTO_SILENT_BAR_STORAGE_KEY, true),
  eyedropperActive: false,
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
      return { waveEnabled: next, liquidWaveEnabled: next };
    }),

  setLiquidWaveEnabled: (liquidWaveEnabled) => {
    persistStorage(WAVE_STORAGE_KEY, String(liquidWaveEnabled));
    set({ waveEnabled: liquidWaveEnabled, liquidWaveEnabled });
  },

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

  setAutoHideBottomDock: (autoHideBottomDock) => {
    persistStorage(AUTO_HIDE_DOCK_STORAGE_KEY, String(autoHideBottomDock));
    set({ autoHideBottomDock });
  },

  toggleAutoHideBottomDock: () =>
    set((state) => {
      const next = !state.autoHideBottomDock;
      persistStorage(AUTO_HIDE_DOCK_STORAGE_KEY, String(next));
      return { autoHideBottomDock: next };
    }),

  toggleDockTabVisibility: (tab) =>
    set((state) => {
      if (tab === "MUSIC") {
        return state;
      }
      const exists = state.hiddenDockTabs.includes(tab);
      const next = exists
        ? state.hiddenDockTabs.filter((t) => t !== tab)
        : [...state.hiddenDockTabs, tab];
      persistStorage(HIDDEN_DOCK_TABS_STORAGE_KEY, JSON.stringify(next));
      return { hiddenDockTabs: next };
    }),

  setShowHeaderBatteryPill: (showHeaderBatteryPill) => {
    persistStorage(HEADER_BATTERY_STORAGE_KEY, String(showHeaderBatteryPill));
    set({ showHeaderBatteryPill });
  },

  updateHudPref: (key, value) =>
    set((state) => {
      const next: HudDisplayPreferences = { ...state.hudPrefs, [key]: value };
      persistStorage(HUD_PREFS_STORAGE_KEY, JSON.stringify(next));
      return { hudPrefs: next };
    }),

  setSurfaceStyle: (surfaceStyle) => {
    persistStorage(SURFACE_STYLE_STORAGE_KEY, surfaceStyle);
    set({ surfaceStyle });
  },

  cycleSurfaceStyle: () =>
    set((state) => {
      const next = nextSurfaceStyle(state.surfaceStyle);
      persistStorage(SURFACE_STYLE_STORAGE_KEY, next);
      return { surfaceStyle: next };
    }),

  setAccentSource: (accentSource) => {
    persistStorage(ACCENT_SOURCE_STORAGE_KEY, accentSource);
    set({ accentSource });
  },

  setAccentPreset: (accentPreset) => {
    persistStorage(ACCENT_PRESET_STORAGE_KEY, accentPreset);
    set({ accentPreset });
  },

  setMusicGlowIntensity: (intensity) => {
    const clamped = clampGlowIntensity(intensity);
    persistStorage(MUSIC_GLOW_STORAGE_KEY, String(clamped));
    set({ musicGlowIntensity: clamped });
  },

  setRimStyle: (rimStyle) => {
    persistStorage(RIM_STYLE_STORAGE_KEY, rimStyle);
    set({ rimStyle });
  },

  setTintCompactWithMusic: (tintCompactWithMusic) => {
    persistStorage(TINT_COMPACT_STORAGE_KEY, String(tintCompactWithMusic));
    set({ tintCompactWithMusic });
  },

  toggleIdleWidget: (kind) =>
    set((state) => {
      const exists = state.idleWidgets.includes(kind);
      const next = exists
        ? state.idleWidgets.filter((w) => w !== kind)
        : [...state.idleWidgets, kind];
      persistStorage(IDLE_WIDGETS_STORAGE_KEY, JSON.stringify(next));
      return { idleWidgets: next };
    }),

  setIdleWidgets: (widgets) => {
    const clean = widgets.filter(isIdleWidgetKind);
    persistStorage(IDLE_WIDGETS_STORAGE_KEY, JSON.stringify(clean));
    set({ idleWidgets: clean });
  },

  setIdleNoteText: (text) => {
    const clamped = text.slice(0, MAX_IDLE_NOTE_CHARS);
    persistStorage(IDLE_NOTE_TEXT_STORAGE_KEY, clamped);
    set({ idleNoteText: clamped });
  },

  setIdleShowSeconds: (idleShowSeconds) => {
    persistStorage(IDLE_SHOW_SECONDS_STORAGE_KEY, String(idleShowSeconds));
    set({ idleShowSeconds });
  },

  setStartupHelloEnabled: (startupHelloEnabled) => {
    persistStorage(STARTUP_HELLO_STORAGE_KEY, String(startupHelloEnabled));
    set({ startupHelloEnabled });
  },

  triggerStartupHelloReplay: () => {
    const nonce = Date.now();
    persistStorage(STARTUP_HELLO_REPLAY_KEY, String(nonce));
    set({ startupHelloReplayNonce: nonce });
  },

  setIslandPositionState: (islandPosition) => {
    const mapped = islandPositionToAnchor(islandPosition);
    persistStorage(ISLAND_POSITION_STORAGE_KEY, islandPosition);
    persistStorage(DOCK_EDGE_STORAGE_KEY, mapped.dockEdge);
    persistStorage(EDGE_OFFSET_RATIO_STORAGE_KEY, String(mapped.edgeOffsetRatio));
    persistStorage(FLOATING_POS_STORAGE_KEY, "null");
    set({
      islandPosition,
      dockEdge: mapped.dockEdge,
      edgeOffsetRatio: mapped.edgeOffsetRatio,
      floatingPos: null,
    });
  },

  setIslandHorizontalOffsetPx: (offsetPx) => {
    const clamped = clampHorizontalOffsetPx(offsetPx);
    persistStorage(ISLAND_H_OFFSET_STORAGE_KEY, String(clamped));
    set({ islandHorizontalOffsetPx: clamped });
  },

  setTaskbarAutoHideBehavior: (taskbarAutoHideBehavior) => {
    persistStorage(TASKBAR_AUTOHIDE_STORAGE_KEY, taskbarAutoHideBehavior);
    set({ taskbarAutoHideBehavior });
  },

  setTaskbarState: (taskbarState) => set({ taskbarState }),

  setIslandAnchorState: (dockEdge, edgeOffsetRatio, floatingPos) => {
    const clampedRatio = clampEdgeOffsetRatio(edgeOffsetRatio);
    persistStorage(DOCK_EDGE_STORAGE_KEY, dockEdge);
    persistStorage(EDGE_OFFSET_RATIO_STORAGE_KEY, String(clampedRatio));
    persistStorage(
      FLOATING_POS_STORAGE_KEY,
      floatingPos ? JSON.stringify(floatingPos) : "null",
    );
    const derivedPos: IslandPosition =
      dockEdge === "bottom"
        ? clampedRatio < 0.5
          ? "taskbar_left"
          : "taskbar_right"
        : dockEdge === "top"
          ? clampedRatio < 0.33
            ? "top_left"
            : clampedRatio > 0.67
              ? "top_right"
              : "top_center"
          : "top_center";
    persistStorage(ISLAND_POSITION_STORAGE_KEY, derivedPos);
    set({
      dockEdge,
      edgeOffsetRatio: clampedRatio,
      floatingPos,
      islandPosition: derivedPos,
    });
  },

  setAutoSilentBarOnMaximized: (autoSilentBarOnMaximized) => {
    persistStorage(
      AUTO_SILENT_BAR_STORAGE_KEY,
      String(autoSilentBarOnMaximized),
    );
    set({ autoSilentBarOnMaximized });
  },

  resetIslandPlacement: () => {
    persistStorage(ISLAND_POSITION_STORAGE_KEY, "top_center");
    persistStorage(ISLAND_H_OFFSET_STORAGE_KEY, "0");
    persistStorage(DOCK_EDGE_STORAGE_KEY, "top");
    persistStorage(EDGE_OFFSET_RATIO_STORAGE_KEY, "0.5");
    persistStorage(FLOATING_POS_STORAGE_KEY, "null");
    set({
      islandPosition: "top_center",
      islandHorizontalOffsetPx: 0,
      dockEdge: "top",
      edgeOffsetRatio: 0.5,
      floatingPos: null,
    });
  },

  setEyedropperActive: (eyedropperActive) => set({ eyedropperActive }),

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
      case WAVE_STORAGE_KEY: {
        const nextWave = event.newValue !== "false";
        useUiStore.setState({ waveEnabled: nextWave, liquidWaveEnabled: nextWave });
        break;
      }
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
      case AUTO_HIDE_DOCK_STORAGE_KEY:
        useUiStore.setState({ autoHideBottomDock: event.newValue !== "false" });
        break;
      case HIDDEN_DOCK_TABS_STORAGE_KEY:
        useUiStore.setState({
          hiddenDockTabs: loadStoredStringArray(HIDDEN_DOCK_TABS_STORAGE_KEY),
        });
        break;
      case HEADER_BATTERY_STORAGE_KEY:
        useUiStore.setState({
          showHeaderBatteryPill: event.newValue !== "false",
        });
        break;
      case HUD_PREFS_STORAGE_KEY:
        useUiStore.setState({ hudPrefs: loadStoredHudPrefs() });
        break;
      case SURFACE_STYLE_STORAGE_KEY:
        useUiStore.setState({ surfaceStyle: loadStoredSurfaceStyle() });
        break;
      case ACCENT_SOURCE_STORAGE_KEY:
        useUiStore.setState({ accentSource: loadStoredAccentSource() });
        break;
      case ACCENT_PRESET_STORAGE_KEY:
        useUiStore.setState({ accentPreset: loadStoredAccentPreset() });
        break;
      case MUSIC_GLOW_STORAGE_KEY:
        useUiStore.setState({ musicGlowIntensity: loadStoredGlowIntensity() });
        break;
      case RIM_STYLE_STORAGE_KEY:
        useUiStore.setState({ rimStyle: loadStoredRimStyle() });
        break;
      case TINT_COMPACT_STORAGE_KEY:
        useUiStore.setState({
          tintCompactWithMusic: event.newValue !== "false",
        });
        break;
      case IDLE_WIDGETS_STORAGE_KEY:
        useUiStore.setState({ idleWidgets: loadStoredIdleWidgets() });
        break;
      case IDLE_NOTE_TEXT_STORAGE_KEY:
        useUiStore.setState({ idleNoteText: loadStoredIdleNoteText() });
        break;
      case IDLE_SHOW_SECONDS_STORAGE_KEY:
        useUiStore.setState({
          idleShowSeconds: event.newValue === "true",
        });
        break;
      case STARTUP_HELLO_STORAGE_KEY:
        useUiStore.setState({
          startupHelloEnabled: event.newValue !== "false",
        });
        break;
      case STARTUP_HELLO_REPLAY_KEY: {
        const parsed = Number(event.newValue);
        if (Number.isFinite(parsed) && parsed > 0) {
          useUiStore.setState({ startupHelloReplayNonce: parsed });
        }
        break;
      }
      case ISLAND_POSITION_STORAGE_KEY:
        if (isIslandPosition(event.newValue)) {
          useUiStore.setState({ islandPosition: event.newValue });
        }
        break;
      case ISLAND_H_OFFSET_STORAGE_KEY:
        if (event.newValue !== null) {
          useUiStore.setState({
            islandHorizontalOffsetPx: clampHorizontalOffsetPx(
              Number(event.newValue),
            ),
          });
        }
        break;
      case TASKBAR_AUTOHIDE_STORAGE_KEY:
        if (event.newValue === "sync_hide" || event.newValue === "float_dodge") {
          useUiStore.setState({ taskbarAutoHideBehavior: event.newValue });
        }
        break;
      case DOCK_EDGE_STORAGE_KEY:
        if (isDockEdge(event.newValue)) {
          useUiStore.setState({ dockEdge: event.newValue });
        }
        break;
      case EDGE_OFFSET_RATIO_STORAGE_KEY:
        if (event.newValue !== null) {
          useUiStore.setState({
            edgeOffsetRatio: clampEdgeOffsetRatio(Number(event.newValue)),
          });
        }
        break;
      case FLOATING_POS_STORAGE_KEY:
        useUiStore.setState({ floatingPos: loadStoredFloatingPos() });
        break;
      case AUTO_SILENT_BAR_STORAGE_KEY:
        useUiStore.setState({
          autoSilentBarOnMaximized: event.newValue !== "false",
        });
        break;
    }
  });
}
