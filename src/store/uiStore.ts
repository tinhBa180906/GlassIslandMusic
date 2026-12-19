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
  DEFAULT_MUSIC_SCRUBBER_STYLE,
  cycleMusicScrubberStyle as nextMusicScrubberStyle,
  isMusicScrubberStyle,
  type MusicScrubberStyle,
} from "../utils/musicScrubberLogic";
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
const TOP_EDGE_DRAG_ENABLED_KEY = "glassisland.ui.top_edge_drag_enabled.v1";
const TOP_EDGE_OFFSET_X_KEY = "glassisland.ui.top_edge_offset_x.v1";
const LIVE_ACTIVITIES_ENABLED_KEY = "glassisland.ui.live_activities_enabled.v1";
const MONITOR_MODE_STORAGE_KEY = "glassisland.ui.monitor_mode.v1";
const SELECTED_MONITOR_ID_STORAGE_KEY = "glassisland.ui.selected_monitor_id.v1";
const AUTO_HIDE_FULLSCREEN_STORAGE_KEY =
  "glassisland.ui.auto_hide_fullscreen.v1";
const IDE_AUTO_POMODORO_STORAGE_KEY = "glassisland.ui.ide_auto_pomodoro.v1";
const IDE_PROCESS_NAMES_STORAGE_KEY = "glassisland.ui.ide_process_names.v1";
const REPLACE_NATIVE_VOLUME_OSD_KEY =
  "glassisland.ui.replace_native_volume_osd.v1";
const ZERO_OSD_BRIGHTNESS_HOTKEYS_KEY =
  "glassisland.ui.zero_osd_brightness_hotkeys.v1";
const PROBE_NETWORK_ENABLED_KEY = "glassisland.ui.probe_network_enabled.v1";
const PROBE_NETWORK_THRESHOLD_KEY =
  "glassisland.ui.probe_network_threshold_mbps.v1";
const PROBE_NETWORK_ALWAYS_SHOW_KEY =
  "glassisland.ui.probe_network_always_show.v1";
const PROBE_DOCKER_ENABLED_KEY = "glassisland.ui.probe_docker_enabled.v1";
const PROBE_RENDER_ENABLED_KEY = "glassisland.ui.probe_render_enabled.v1";
const MUSIC_SCRUBBER_STYLE_KEY = "glassisland.ui.music_scrubber_style.v1";

function loadStoredMusicScrubberStyle(): MusicScrubberStyle {
  try {
    const raw = window.localStorage.getItem(MUSIC_SCRUBBER_STYLE_KEY);
    return isMusicScrubberStyle(raw) ? raw : DEFAULT_MUSIC_SCRUBBER_STYLE;
  } catch {
    return DEFAULT_MUSIC_SCRUBBER_STYLE;
  }
}

function loadStoredProbeThreshold(): number {
  try {
    const raw = window.localStorage.getItem(PROBE_NETWORK_THRESHOLD_KEY);
    if (!raw) return 2;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 2;
  } catch {
    return 2;
  }
}

export type MonitorMode = "fixed" | "follow_cursor";

export const DEFAULT_IDE_PROCESS_NAMES: readonly string[] = [
  "Code.exe",
  "Cursor.exe",
  "idea64.exe",
  "rider64.exe",
  "pycharm64.exe",
  "webstorm64.exe",
  "clion64.exe",
  "devenv.exe",
  "zed.exe",
  "antigravity.exe",
];

function loadStoredMonitorMode(): MonitorMode {
  try {
    return window.localStorage.getItem(MONITOR_MODE_STORAGE_KEY) ===
      "follow_cursor"
      ? "follow_cursor"
      : "fixed";
  } catch {
    return "fixed";
  }
}

function loadStoredMonitorId(): string {
  try {
    const raw = window.localStorage.getItem(SELECTED_MONITOR_ID_STORAGE_KEY);
    return raw && raw.trim().length > 0 ? raw.trim() : "PRIMARY";
  } catch {
    return "PRIMARY";
  }
}

function loadStoredIdeProcessNames(): string[] {
  const stored = loadStoredStringArray(IDE_PROCESS_NAMES_STORAGE_KEY);
  return stored.length > 0 ? stored : [...DEFAULT_IDE_PROCESS_NAMES];
}

function loadStoredTopEdgeOffsetX(): number {
  try {
    const raw = window.localStorage.getItem(TOP_EDGE_OFFSET_X_KEY);
    if (raw === null) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
  } catch {
    return 0;
  }
}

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
  topEdgeDragEnabled: boolean;
  topEdgeOffsetX: number;
  liveActivitiesEnabled: boolean;
  monitorMode: MonitorMode;
  selectedMonitorId: string;
  autoHideOnFullscreen: boolean;
  ideAutoPomodoroEnabled: boolean;
  ideProcessNames: string[];
  replaceNativeVolumeOsd: boolean;
  zeroOsdBrightnessHotkeys: boolean;
  probeNetworkEnabled: boolean;
  probeNetworkThresholdMbps: number;
  probeNetworkAlwaysShow: boolean;
  probeDockerEnabled: boolean;
  probeRenderEnabled: boolean;
  musicScrubberStyle: MusicScrubberStyle;
  lastForegroundExe: string;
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
  setTopEdgeDragEnabled: (enabled: boolean) => void;
  setTopEdgeOffsetX: (offsetX: number) => void;
  resetTopEdgePosition: () => void;
  setLiveActivitiesEnabled: (enabled: boolean) => void;
  setMonitorMode: (mode: MonitorMode) => void;
  setSelectedMonitorId: (monitorId: string) => void;
  setAutoHideOnFullscreen: (enabled: boolean) => void;
  setIdeAutoPomodoroEnabled: (enabled: boolean) => void;
  setIdeProcessNames: (names: string[]) => void;
  setReplaceNativeVolumeOsd: (enabled: boolean) => void;
  setZeroOsdBrightnessHotkeys: (enabled: boolean) => void;
  setProbeNetworkEnabled: (enabled: boolean) => void;
  setProbeNetworkThresholdMbps: (mbps: number) => void;
  setProbeNetworkAlwaysShow: (alwaysShow: boolean) => void;
  setProbeDockerEnabled: (enabled: boolean) => void;
  setProbeRenderEnabled: (enabled: boolean) => void;
  setMusicScrubberStyle: (style: MusicScrubberStyle) => void;
  cycleMusicScrubberStyle: () => void;
  setLastForegroundExe: (exe: string) => void;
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
  topEdgeDragEnabled: loadStoredBool(TOP_EDGE_DRAG_ENABLED_KEY, false),
  topEdgeOffsetX: loadStoredTopEdgeOffsetX(),
  liveActivitiesEnabled: loadStoredBool(LIVE_ACTIVITIES_ENABLED_KEY, true),
  monitorMode: loadStoredMonitorMode(),
  selectedMonitorId: loadStoredMonitorId(),
  autoHideOnFullscreen: loadStoredBool(AUTO_HIDE_FULLSCREEN_STORAGE_KEY, true),
  ideAutoPomodoroEnabled: loadStoredBool(IDE_AUTO_POMODORO_STORAGE_KEY, true),
  ideProcessNames: loadStoredIdeProcessNames(),
  replaceNativeVolumeOsd: loadStoredBool(REPLACE_NATIVE_VOLUME_OSD_KEY, false),
  zeroOsdBrightnessHotkeys: loadStoredBool(
    ZERO_OSD_BRIGHTNESS_HOTKEYS_KEY,
    false,
  ),
  probeNetworkEnabled: loadStoredBool(PROBE_NETWORK_ENABLED_KEY, true),
  probeNetworkThresholdMbps: loadStoredProbeThreshold(),
  probeNetworkAlwaysShow: loadStoredBool(PROBE_NETWORK_ALWAYS_SHOW_KEY, false),
  probeDockerEnabled: loadStoredBool(PROBE_DOCKER_ENABLED_KEY, true),
  probeRenderEnabled: loadStoredBool(PROBE_RENDER_ENABLED_KEY, true),
  musicScrubberStyle: loadStoredMusicScrubberStyle(),
  lastForegroundExe: "",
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

  setTopEdgeDragEnabled: (topEdgeDragEnabled) => {
    persistStorage(TOP_EDGE_DRAG_ENABLED_KEY, String(topEdgeDragEnabled));
    set({ topEdgeDragEnabled });
  },

  setTopEdgeOffsetX: (offsetX) => {
    const clean = Number.isFinite(offsetX) ? Math.round(offsetX) : 0;
    persistStorage(TOP_EDGE_OFFSET_X_KEY, String(clean));
    set({ topEdgeOffsetX: clean });
  },

  resetTopEdgePosition: () => {
    persistStorage(TOP_EDGE_OFFSET_X_KEY, "0");
    set({ topEdgeOffsetX: 0 });
  },

  setLiveActivitiesEnabled: (liveActivitiesEnabled) => {
    persistStorage(LIVE_ACTIVITIES_ENABLED_KEY, String(liveActivitiesEnabled));
    set({ liveActivitiesEnabled });
  },

  setMonitorMode: (monitorMode) => {
    persistStorage(MONITOR_MODE_STORAGE_KEY, monitorMode);
    set({ monitorMode });
  },

  setSelectedMonitorId: (selectedMonitorId) => {
    const clean = selectedMonitorId.trim() || "PRIMARY";
    persistStorage(SELECTED_MONITOR_ID_STORAGE_KEY, clean);
    set({ selectedMonitorId: clean });
  },

  setAutoHideOnFullscreen: (autoHideOnFullscreen) => {
    persistStorage(
      AUTO_HIDE_FULLSCREEN_STORAGE_KEY,
      String(autoHideOnFullscreen),
    );
    set({ autoHideOnFullscreen });
  },

  setIdeAutoPomodoroEnabled: (ideAutoPomodoroEnabled) => {
    persistStorage(
      IDE_AUTO_POMODORO_STORAGE_KEY,
      String(ideAutoPomodoroEnabled),
    );
    set({ ideAutoPomodoroEnabled });
  },

  setIdeProcessNames: (names) => {
    const deduped: string[] = [];
    for (const raw of names) {
      const clean = raw.trim();
      if (!clean) continue;
      if (!deduped.some((n) => n.toLowerCase() === clean.toLowerCase())) {
        deduped.push(clean);
      }
    }
    const finalNames =
      deduped.length > 0 ? deduped : [...DEFAULT_IDE_PROCESS_NAMES];
    persistStorage(IDE_PROCESS_NAMES_STORAGE_KEY, JSON.stringify(finalNames));
    set({ ideProcessNames: finalNames });
  },

  setReplaceNativeVolumeOsd: (replaceNativeVolumeOsd) => {
    persistStorage(
      REPLACE_NATIVE_VOLUME_OSD_KEY,
      String(replaceNativeVolumeOsd),
    );
    set({ replaceNativeVolumeOsd });
  },

  setZeroOsdBrightnessHotkeys: (zeroOsdBrightnessHotkeys) => {
    persistStorage(
      ZERO_OSD_BRIGHTNESS_HOTKEYS_KEY,
      String(zeroOsdBrightnessHotkeys),
    );
    set({ zeroOsdBrightnessHotkeys });
  },

  setProbeNetworkEnabled: (probeNetworkEnabled) => {
    persistStorage(PROBE_NETWORK_ENABLED_KEY, String(probeNetworkEnabled));
    set({ probeNetworkEnabled });
  },

  setProbeNetworkThresholdMbps: (mbps) => {
    const safe = Number.isFinite(mbps) && mbps > 0 ? mbps : 2;
    persistStorage(PROBE_NETWORK_THRESHOLD_KEY, String(safe));
    set({ probeNetworkThresholdMbps: safe });
  },

  setProbeNetworkAlwaysShow: (probeNetworkAlwaysShow) => {
    persistStorage(
      PROBE_NETWORK_ALWAYS_SHOW_KEY,
      String(probeNetworkAlwaysShow),
    );
    set({ probeNetworkAlwaysShow });
  },

  setProbeDockerEnabled: (probeDockerEnabled) => {
    persistStorage(PROBE_DOCKER_ENABLED_KEY, String(probeDockerEnabled));
    set({ probeDockerEnabled });
  },

  setProbeRenderEnabled: (probeRenderEnabled) => {
    persistStorage(PROBE_RENDER_ENABLED_KEY, String(probeRenderEnabled));
    set({ probeRenderEnabled });
  },

  setMusicScrubberStyle: (musicScrubberStyle) => {
    persistStorage(MUSIC_SCRUBBER_STYLE_KEY, musicScrubberStyle);
    set({ musicScrubberStyle });
  },

  cycleMusicScrubberStyle: () =>
    set((state) => {
      const next = nextMusicScrubberStyle(state.musicScrubberStyle);
      persistStorage(MUSIC_SCRUBBER_STYLE_KEY, next);
      return { musicScrubberStyle: next };
    }),

  setLastForegroundExe: (lastForegroundExe) => set({ lastForegroundExe }),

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
      case TOP_EDGE_DRAG_ENABLED_KEY:
        useUiStore.setState({
          topEdgeDragEnabled: event.newValue === "true",
        });
        break;
      case TOP_EDGE_OFFSET_X_KEY: {
        const parsed = Number(event.newValue);
        useUiStore.setState({
          topEdgeOffsetX: Number.isFinite(parsed) ? Math.round(parsed) : 0,
        });
        break;
      }
      case LIVE_ACTIVITIES_ENABLED_KEY:
        useUiStore.setState({
          liveActivitiesEnabled: event.newValue !== "false",
        });
        break;
      case MONITOR_MODE_STORAGE_KEY:
        useUiStore.setState({
          monitorMode:
            event.newValue === "follow_cursor" ? "follow_cursor" : "fixed",
        });
        break;
      case SELECTED_MONITOR_ID_STORAGE_KEY:
        useUiStore.setState({
          selectedMonitorId: event.newValue?.trim() || "PRIMARY",
        });
        break;
      case AUTO_HIDE_FULLSCREEN_STORAGE_KEY:
        useUiStore.setState({
          autoHideOnFullscreen: event.newValue !== "false",
        });
        break;
      case IDE_AUTO_POMODORO_STORAGE_KEY:
        useUiStore.setState({
          ideAutoPomodoroEnabled: event.newValue !== "false",
        });
        break;
      case IDE_PROCESS_NAMES_STORAGE_KEY:
        useUiStore.setState({
          ideProcessNames: loadStoredIdeProcessNames(),
        });
        break;
      case REPLACE_NATIVE_VOLUME_OSD_KEY:
        useUiStore.setState({
          replaceNativeVolumeOsd: event.newValue === "true",
        });
        break;
      case ZERO_OSD_BRIGHTNESS_HOTKEYS_KEY:
        useUiStore.setState({
          zeroOsdBrightnessHotkeys: event.newValue === "true",
        });
        break;
      case PROBE_NETWORK_ENABLED_KEY:
        useUiStore.setState({
          probeNetworkEnabled: event.newValue !== "false",
        });
        break;
      case PROBE_NETWORK_THRESHOLD_KEY: {
        const parsed = Number(event.newValue);
        useUiStore.setState({
          probeNetworkThresholdMbps:
            Number.isFinite(parsed) && parsed > 0 ? parsed : 2,
        });
        break;
      }
      case PROBE_NETWORK_ALWAYS_SHOW_KEY:
        useUiStore.setState({
          probeNetworkAlwaysShow: event.newValue === "true",
        });
        break;
      case PROBE_DOCKER_ENABLED_KEY:
        useUiStore.setState({
          probeDockerEnabled: event.newValue !== "false",
        });
        break;
      case PROBE_RENDER_ENABLED_KEY:
        useUiStore.setState({
          probeRenderEnabled: event.newValue !== "false",
        });
        break;
      case MUSIC_SCRUBBER_STYLE_KEY:
        useUiStore.setState({
          musicScrubberStyle: isMusicScrubberStyle(event.newValue)
            ? event.newValue
            : DEFAULT_MUSIC_SCRUBBER_STYLE,
        });
        break;
    }
  });
}
