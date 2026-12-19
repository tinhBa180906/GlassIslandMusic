import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { motion } from "motion/react";
import { useDynamicTrackPalette } from "../../hooks/useDynamicTrackPalette";
import { useIslandBounds } from "../../hooks/useIslandBounds";
import { useLiveClock } from "../../hooks/useLiveClock";
import { useLiveLyrics } from "../../hooks/useLiveLyrics";
import { useNotchBehavior } from "../../hooks/useNotchBehavior";
import { usePetTelemetry } from "../../hooks/usePetTelemetry";
import {
  FFT_BAND_COUNT,
  liveActivitiesSetProbesConfig,
  setContextRules,
  setIslandInteractionBusy,
  setIslandTopEdgeOffset,
  setMonitorRouting,
  setNativeOsdReplacement,
  subscribeFftChannel,
  systemGetPcTelemetry,
  windowSetDockedMode,
  type ContextStateEvent,
} from "../../ipc";
import {
  initDownloadStoreListener,
  initLiveActivityStoreListener,
  useDownloadStore,
  useHudStore,
  useLiveActivityStore,
  useMediaStore,
  useProductivityStore,
  useRecorderStore,
  useShelfStore,
  useUiStore,
  useWeatherStore,
  type IslandPanelTab,
} from "../../store";
import { getHudBehaviorSpec } from "../../utils/hudLogic";
import {
  HELLO_INTRO_DURATION_MS,
  computeCompactShellDimensions,
  resolveCompactDisplayMode,
} from "../../utils/idleDisplayLogic";
import { formatStopwatchMmSs, formatTimerMmSs } from "../../utils/timerLogic";
import {
  DOCKED_FILLET_RADIUS_PX,
  TAB_SWITCH_BLUR_GUARD_MS,
  computeNotchHoverIntentMs,
  getUnifiedPanelDimensions,
  hasExceededHorizontalDragThreshold,
  isInteractiveDragExclusionTag,
  shouldCollapseOnWindowBlur,
} from "../../utils/notchBehavior";
import {
  resolveEffectiveAccentPalette,
  type AppearanceConfig,
} from "../../utils/themeSurfaceLogic";
import { wmoCodeToVisual } from "../../utils/weatherLogic";
import { EcoGlassLayer } from "../glass/EcoGlassLayer";
import { LiquidGlassCanvas } from "../glass/LiquidGlassCanvas";
import { LiquidWaveEdge } from "../glass/LiquidWaveEdge";
import type {
  LiquidGlassColors,
  PillGeometry,
  PointerState,
} from "../glass/LiquidGlassRenderer";
import { BottomDockBar } from "./BottomDockBar";
import {
  CompactView,
  type CompactIdleBatteryInfo,
  type CompactLiveTimerBadge,
} from "./CompactView";
import {
  AUTO_COLLAPSE_MS,
  IDLE_PEEK_MS,
  ISLAND_DIMENSIONS,
  ISLAND_SPRING,
  PEEK_WAKE_HOVER_MS,
} from "./constants";
import { ExpandedView } from "./ExpandedView";
import { ExtendedView } from "./ExtendedView";
import { PeekView } from "./PeekView";
import { SplitPill } from "./SplitPill";
import { TopStatusHeader } from "./TopStatusHeader";
import {
  SPLIT_PILL_RADIUS,
  type SplitBlobUniforms,
} from "./splitPillLogic";

export function DynamicIsland() {
  const pillRef = useRef<HTMLDivElement | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const peekWakeTimerRef = useRef<number | null>(null);
  const idlePeekTimerRef = useRef<number | null>(null);
  const hoverIntentTimerRef = useRef<number | null>(null);
  const tabSwitchGuardUntilRef = useRef<number>(0);
  const fftBandsRef = useRef<Float32Array>(new Float32Array(FFT_BAND_COUNT));
  const hasLiveFftRef = useRef<boolean>(false);

  const islandState = useUiStore((s) => s.islandState);
  const activePanel = useUiStore((s) => s.activePanel);
  const themeMode = useUiStore((s) => s.themeMode);
  const petEnabled = useUiStore((s) => s.petEnabled);
  const liquidWaveEnabled = useUiStore((s) => s.liquidWaveEnabled);
  const notchStyle = useUiStore((s) => s.notchStyle);
  const smartAutoTuck = useUiStore((s) => s.smartAutoTuck);
  const ghostClickThrough = useUiStore((s) => s.ghostClickThrough);
  const syncedLyricsEnabled = useUiStore((s) => s.syncedLyricsEnabled);
  const visualizerEnabled = useUiStore((s) => s.visualizerEnabled);
  const autoHideBottomDock = useUiStore((s) => s.autoHideBottomDock);
  const surfaceStyle = useUiStore((s) => s.surfaceStyle);
  const accentSource = useUiStore((s) => s.accentSource);
  const accentPreset = useUiStore((s) => s.accentPreset);
  const musicGlowIntensity = useUiStore((s) => s.musicGlowIntensity);
  const rimStyle = useUiStore((s) => s.rimStyle);
  const tintCompactWithMusic = useUiStore((s) => s.tintCompactWithMusic);
  const idleWidgets = useUiStore((s) => s.idleWidgets);
  const idleNoteText = useUiStore((s) => s.idleNoteText);
  const idleShowSeconds = useUiStore((s) => s.idleShowSeconds);
  const startupHelloReplayNonce = useUiStore((s) => s.startupHelloReplayNonce);
  const topEdgeDragEnabled = useUiStore((s) => s.topEdgeDragEnabled);
  const topEdgeOffsetX = useUiStore((s) => s.topEdgeOffsetX);
  const setTopEdgeOffsetX = useUiStore((s) => s.setTopEdgeOffsetX);
  const liveActivitiesEnabled = useUiStore((s) => s.liveActivitiesEnabled);
  const monitorMode = useUiStore((s) => s.monitorMode);
  const selectedMonitorId = useUiStore((s) => s.selectedMonitorId);
  const autoHideOnFullscreen = useUiStore((s) => s.autoHideOnFullscreen);
  const ideProcessNames = useUiStore((s) => s.ideProcessNames);
  const replaceNativeVolumeOsd = useUiStore((s) => s.replaceNativeVolumeOsd);
  const zeroOsdBrightnessHotkeys = useUiStore(
    (s) => s.zeroOsdBrightnessHotkeys,
  );
  const probeNetworkEnabled = useUiStore((s) => s.probeNetworkEnabled);
  const probeNetworkThresholdMbps = useUiStore(
    (s) => s.probeNetworkThresholdMbps,
  );
  const probeNetworkAlwaysShow = useUiStore((s) => s.probeNetworkAlwaysShow);
  const probeDockerEnabled = useUiStore((s) => s.probeDockerEnabled);
  const probeRenderEnabled = useUiStore((s) => s.probeRenderEnabled);
  const musicScrubberStyle = useUiStore((s) => s.musicScrubberStyle);
  const cycleMusicScrubberStyle = useUiStore((s) => s.cycleMusicScrubberStyle);
  const setLastForegroundExe = useUiStore((s) => s.setLastForegroundExe);
  const eyedropperActive = useUiStore((s) => s.eyedropperActive);
  const isSearchFocused = useUiStore((s) => s.isSearchFocused);
  const ecoModeActive = useUiStore((s) => s.ecoModeActive);
  const liquidFrameReady = useUiStore((s) => s.liquidFrameReady);
  const systemNotice = useUiStore((s) => s.systemNotice);
  const splitActivity = useUiStore((s) => s.splitActivity);

  const setIslandState = useUiStore((s) => s.setIslandState);
  const openPanel = useUiStore((s) => s.openPanel);
  const setActivePanel = useUiStore((s) => s.setActivePanel);
  const toggleThemeMode = useUiStore((s) => s.toggleThemeMode);
  const togglePetEnabled = useUiStore((s) => s.togglePetEnabled);
  const setSearchFocused = useUiStore((s) => s.setSearchFocused);
  const setEcoModeActive = useUiStore((s) => s.setEcoModeActive);
  const setLiquidFrameReady = useUiStore((s) => s.setLiquidFrameReady);
  const setSyncedLyricsEnabled = useUiStore((s) => s.setSyncedLyricsEnabled);
  const triggerSplitActivity = useUiStore((s) => s.triggerSplitActivity);

  const media = useMediaStore((s) => s.media);
  const activeHud = useHudStore((s) => s.activeHud);
  const togglePlayPause = useMediaStore((s) => s.togglePlayPause);
  const prevTrack = useMediaStore((s) => s.prevTrack);
  const nextTrack = useMediaStore((s) => s.nextTrack);
  const seekMedia = useMediaStore((s) => s.seek);
  const seekRelativeMedia = useMediaStore((s) => s.seekRelative);
  const toggleShuffle = useMediaStore((s) => s.toggleShuffle);
  const cycleRepeat = useMediaStore((s) => s.cycleRepeat);

  const todos = useProductivityStore((s) => s.todos);
  const todosHydrated = useProductivityStore((s) => s.todosHydrated);
  const hydrateTodos = useProductivityStore((s) => s.hydrateTodos);
  const timerStatus = useProductivityStore((s) => s.timerStatus);
  const timerDurationMs = useProductivityStore((s) => s.timerDurationMs);
  const timerRemainingMs = useProductivityStore((s) => s.timerRemainingMs);
  const timerLabel = useProductivityStore((s) => s.timerLabel);
  const stopwatchStatus = useProductivityStore((s) => s.stopwatchStatus);
  const getLiveStopwatchMs = useProductivityStore((s) => s.getLiveStopwatchMs);
  const setTimerToolTab = useProductivityStore((s) => s.setTimerToolTab);

  const weatherReport = useWeatherStore((s) => s.report);
  const hydrateWeather = useWeatherStore((s) => s.hydrateWeather);
  const stagedFilesCount = useShelfStore((s) => s.files.length);
  const isDragHovering = useShelfStore((s) => s.isDragHovering);
  const dragHoverImageCount = useShelfStore((s) => s.dragHoverImageCount);
  const dragHoverPathsCount = useShelfStore((s) => s.dragHoverPathsCount);
  const recordingStatus = useRecorderStore((s) => s.status);
  const recordingKind = useRecorderStore((s) => s.kind);
  const recordingElapsedMs = useRecorderStore((s) => s.elapsedMs);
  const stopRecording = useRecorderStore((s) => s.stopRecording);
  const activeDownloads = useDownloadStore((s) => s.active);
  const primaryActiveDownload = activeDownloads[0] ?? null;
  const liveActivities = useLiveActivityStore((s) => s.items);
  const primaryLiveActivity = liveActivitiesEnabled
    ? (liveActivities[0] ?? null)
    : null;

  const lastIdeActiveRef = useRef<boolean>(false);
  const lastIdeAutoStartRef = useRef<number>(0);

  useEffect(() => {
    initDownloadStoreListener();
    initLiveActivityStoreListener();
  }, []);

  // Hydrate & sync Context Rules (`autoHideOnFullscreen` + `ideProcessNames`) into Rust
  useEffect(() => {
    void setContextRules(autoHideOnFullscreen, ideProcessNames).catch(() => {});
  }, [autoHideOnFullscreen, ideProcessNames]);

  // Hydrate & sync Multi-Monitor routing (`fixed` vs `follow_cursor`) into Rust
  useEffect(() => {
    void setMonitorRouting(monitorMode, selectedMonitorId).catch(() => {});
  }, [monitorMode, selectedMonitorId]);

  // Hydrate & sync Native Windows Volume OSD Replacement + Zero-OSD Brightness Hotkeys hook
  useEffect(() => {
    void setNativeOsdReplacement(
      replaceNativeVolumeOsd,
      zeroOsdBrightnessHotkeys,
    ).catch(() => {});
  }, [replaceNativeVolumeOsd, zeroOsdBrightnessHotkeys]);

  // Hydrate & sync Built-In Native System/Docker/Render Probes (`FEAT-4.0.0-P1`)
  useEffect(() => {
    void liveActivitiesSetProbesConfig({
      networkEnabled: probeNetworkEnabled,
      networkThresholdMbps: probeNetworkThresholdMbps,
      networkAlwaysShow: probeNetworkAlwaysShow,
      dockerEnabled: probeDockerEnabled,
      renderEnabled: probeRenderEnabled,
    }).catch(() => {});
  }, [
    probeNetworkEnabled,
    probeNetworkThresholdMbps,
    probeNetworkAlwaysShow,
    probeDockerEnabled,
    probeRenderEnabled,
  ]);

  // Listen to Rust `context:state` for IDE -> Auto Pomodoro (15s cooldown & non-destructive guard)
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void listen<ContextStateEvent>("context:state", (event) => {
      const payload = event.payload;
      if (!payload) return;
      setLastForegroundExe(payload.foregroundExe);

      const wasIde = lastIdeActiveRef.current;
      lastIdeActiveRef.current = payload.isIdeActive;

      if (
        useUiStore.getState().ideAutoPomodoroEnabled &&
        payload.isIdeActive &&
        !wasIde
      ) {
        const now = Date.now();
        if (now - lastIdeAutoStartRef.current >= 15_000) {
          const prod = useProductivityStore.getState();
          if (prod.timerStatus === "IDLE" || prod.timerStatus === "FINISHED") {
            lastIdeAutoStartRef.current = now;
            const cleanIde = payload.foregroundExe.replace(/\.exe$/i, "");
            prod.setTimerPreset(25);
            prod.setTimerLabel(cleanIde ? `Focus · ${cleanIde}` : "IDE Focus");
            prod.startTimer();
          }
        }
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [setLastForegroundExe]);

  const [compactStopwatchSecMs, setCompactStopwatchSecMs] = useState(0);
  const [isHelloIntroActive, setIsHelloIntroActive] = useState<boolean>(() =>
    useUiStore.getState().startupHelloEnabled,
  );
  const [helloIntroRunKey, setHelloIntroRunKey] = useState<number>(0);
  const helloTimerRef = useRef<number | null>(null);
  const lastHelloReplayNonceRef = useRef<number>(
    useUiStore.getState().startupHelloReplayNonce,
  );

  // One-shot startup "hello" greeting timer on initial mount
  useEffect(() => {
    if (!useUiStore.getState().startupHelloEnabled) {
      return;
    }
    helloTimerRef.current = window.setTimeout(() => {
      helloTimerRef.current = null;
      setIsHelloIntroActive(false);
    }, HELLO_INTRO_DURATION_MS);
    return () => {
      if (helloTimerRef.current !== null) {
        window.clearTimeout(helloTimerRef.current);
        helloTimerRef.current = null;
      }
    };
  }, []);

  // Cross-window "Replay Greeting" trigger from Settings -> Appearance
  useEffect(() => {
    if (
      startupHelloReplayNonce <= 0 ||
      startupHelloReplayNonce === lastHelloReplayNonceRef.current
    ) {
      return;
    }
    lastHelloReplayNonceRef.current = startupHelloReplayNonce;
    if (useUiStore.getState().islandState !== "COMPACT") {
      setIslandState("COMPACT");
    }
    if (helloTimerRef.current !== null) {
      window.clearTimeout(helloTimerRef.current);
      helloTimerRef.current = null;
    }
    setIsHelloIntroActive(true);
    setHelloIntroRunKey((k) => k + 1);
    helloTimerRef.current = window.setTimeout(() => {
      helloTimerRef.current = null;
      setIsHelloIntroActive(false);
    }, HELLO_INTRO_DURATION_MS);
  }, [startupHelloReplayNonce, setIslandState]);

  // Immediately cancel startup greeting if user opens/interacts with the Island
  useEffect(() => {
    if (islandState !== "COMPACT" && isHelloIntroActive) {
      if (helloTimerRef.current !== null) {
        window.clearTimeout(helloTimerRef.current);
        helloTimerRef.current = null;
      }
      setIsHelloIntroActive(false);
    }
  }, [islandState, isHelloIntroActive]);
  const [idleBattery, setIdleBattery] = useState<CompactIdleBatteryInfo | null>(
    null,
  );
  const [isHovered, setIsHovered] = useState(false);
  const [pointerDownInsideIsland, setPointerDownInsideIsland] = useState(false);
  const [isDraggingTopEdge, setIsDraggingTopEdge] = useState(false);

  // Pause Follow Cursor monitor switching while expanded, dragging, or dropping files
  useEffect(() => {
    const busy =
      islandState !== "COMPACT" || isDraggingTopEdge || isDragHovering;
    void setIslandInteractionBusy(busy).catch(() => {});
  }, [islandState, isDraggingTopEdge, isDragHovering]);
  const dragSessionRef = useRef<{
    pointerId: number;
    startScreenX: number;
    baseOffsetX: number;
    active: boolean;
    latestOffsetX: number;
    visibleWidth: number;
  } | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const suppressNextClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const [dockRevealed, setDockRevealed] = useState(false);

  const isDocked = notchStyle === "docked";
  const isDockDrawerOpen = !autoHideBottomDock || dockRevealed;

  // Sync Win32 Island HWND top anchor (`y = 0` when docked, restored `top_margin_px` when floating)
  useEffect(() => {
    void windowSetDockedMode(isDocked).catch(() => {});
  }, [isDocked]);

  // Clear internal pointer-down guard reliably on window pointerup / blur
  useEffect(() => {
    if (!pointerDownInsideIsland) {
      return;
    }
    const reset = () => setPointerDownInsideIsland(false);
    window.addEventListener("pointerup", reset);
    window.addEventListener("pointercancel", reset);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("pointerup", reset);
      window.removeEventListener("pointercancel", reset);
      window.removeEventListener("blur", reset);
    };
  }, [pointerDownInsideIsland]);

  useEffect(() => {
    if (!todosHydrated) {
      void hydrateTodos();
    }
  }, [hydrateTodos, todosHydrated]);

  useEffect(() => {
    void hydrateWeather();
  }, [hydrateWeather]);

  const weatherCompactBadge = weatherReport
    ? `${wmoCodeToVisual(weatherReport.weather_code).emoji} ${Math.round(weatherReport.temp_c)}°`
    : null;

  useEffect(() => {
    if (islandState !== "COMPACT" || stopwatchStatus !== "RUNNING") {
      return;
    }
    setCompactStopwatchSecMs(getLiveStopwatchMs());
    const id = window.setInterval(() => {
      setCompactStopwatchSecMs(getLiveStopwatchMs());
    }, 500);
    return () => window.clearInterval(id);
  }, [islandState, stopwatchStatus, getLiveStopwatchMs]);

  const hasIncompleteTodos = todos.some((t) => !t.completed);
  const hasRunningTimer =
    timerStatus === "RUNNING" || stopwatchStatus === "RUNNING";

  const compactTimerBadge: CompactLiveTimerBadge | null =
    timerStatus === "RUNNING"
      ? { kind: "COUNTDOWN", label: formatTimerMmSs(timerRemainingMs) }
      : stopwatchStatus === "RUNNING"
        ? {
            kind: "STOPWATCH",
            label: formatStopwatchMmSs(compactStopwatchSecMs),
          }
        : null;

  const hasActiveMedia = media.has_active_session && Boolean(media.title.trim());
  const isPlaying = hasActiveMedia && media.is_playing;
  const rawTrackPalette = useDynamicTrackPalette(
    hasActiveMedia ? media.artwork_data_url : null,
  );
  const effectivePalette = resolveEffectiveAccentPalette(
    rawTrackPalette,
    hasActiveMedia,
    accentSource,
    accentPreset,
    surfaceStyle === "pitch_black",
  );
  const palette = {
    primary: effectivePalette.primary,
    secondary: effectivePalette.secondary,
  };
  const compactPrimaryColor =
    tintCompactWithMusic || accentSource === "preset"
      ? palette.primary
      : "#94A3B8";
  const compactSecondaryColor =
    tintCompactWithMusic || accentSource === "preset"
      ? palette.secondary
      : "#CBD5E1";
  const effectiveThemeMode = themeMode;
  const appearanceConfig: AppearanceConfig = {
    surfaceStyle,
    accentSource,
    accentPreset,
    musicGlowIntensity,
    rimStyle,
    tintCompactWithMusic,
  };
  const clock = useLiveClock(idleShowSeconds && islandState === "COMPACT");
  const liveLyrics = useLiveLyrics({
    trackKey: hasActiveMedia ? media.track_key : "",
    title: hasActiveMedia ? media.title : "",
    artist: hasActiveMedia ? media.artist : "",
    album: hasActiveMedia ? media.album : "",
    positionMs: media.position_ms,
    durationMs: media.duration_ms,
    isPlaying,
    enabled:
      syncedLyricsEnabled &&
      hasActiveMedia &&
      (islandState === "COMPACT" || islandState === "EXPANDED"),
  });

  const isRecordingActive =
    recordingStatus === "recording" || recordingStatus === "paused";
  const hasActiveCountdown =
    timerStatus === "RUNNING" || timerStatus === "PAUSED";
  const hasActiveToast = Boolean(
    splitActivity ||
      systemNotice ||
      activeHud ||
      isHelloIntroActive ||
      isDraggingTopEdge ||
      isRecordingActive ||
      primaryLiveActivity ||
      primaryActiveDownload,
  );
  const notchBehavior = useNotchBehavior({
    notchStyle,
    smartAutoTuck,
    ghostClickThrough,
    islandState,
    isHovered,
    hasActiveToast,
    hasActiveCountdown,
    pointerDownInsideIsland:
      pointerDownInsideIsland || isDraggingTopEdge || isDragHovering,
  });
  const { isTucked, isGhostDodge } = notchBehavior;

  const compactMode = resolveCompactDisplayMode({
    hasHudOverride: Boolean(activeHud),
    isHelloIntroActive,
    isRecordingActive,
    hasActiveLiveActivity: Boolean(primaryLiveActivity),
    hasActiveDownload: Boolean(primaryActiveDownload),
    hasActiveCountdown,
    hasActiveMusicSession: isPlaying || Boolean(systemNotice),
    idlePetEnabled: petEnabled,
    enabledIdleWidgets: idleWidgets,
    idleNoteText,
  });

  const isPetIdleMode = islandState === "COMPACT" && compactMode === "pet";
  const petTelemetry = usePetTelemetry(
    isPetIdleMode && !isTucked && !isGhostDodge,
  );

  // Lightly poll battery telemetry ONLY when the custom_idle system widget is actively displayed
  const shouldPollIdleBattery =
    islandState === "COMPACT" &&
    !isTucked &&
    compactMode === "custom_idle" &&
    idleWidgets.includes("system");
  useEffect(() => {
    if (!shouldPollIdleBattery) {
      return;
    }
    let cancelled = false;
    const readBattery = () => {
      void systemGetPcTelemetry()
        .then((t) => {
          if (!cancelled && t.battery.has_battery) {
            setIdleBattery({
              percent: t.battery.percent,
              isCharging: t.battery.is_charging || t.battery.is_plugged_in,
            });
          }
        })
        .catch(() => {});
    };
    readBattery();
    const id = window.setInterval(readBattery, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [shouldPollIdleBattery]);

  const showingCompactLyricTicker =
    islandState === "COMPACT" &&
    compactMode === "music" &&
    !isTucked &&
    syncedLyricsEnabled &&
    isPlaying &&
    Boolean(liveLyrics.activeLine) &&
    !systemNotice;

  const baseDims = ISLAND_DIMENSIONS[islandState];
  const unifiedPanelDims = getUnifiedPanelDimensions(isDockDrawerOpen, isDocked);
  const compactDims = computeCompactShellDimensions({
    mode: compactMode,
    notchStyle,
    hudWidthPx: activeHud
      ? getHudBehaviorSpec(activeHud.kind).compactWidthPx
      : undefined,
    hasTimerLabel: timerLabel.trim().length > 0,
    isTimerPaused: timerStatus === "PAUSED",
    showingLyricTicker: showingCompactLyricTicker,
    hasStopwatchBadge: Boolean(compactTimerBadge),
    enabledIdleWidgets: idleWidgets,
    idleNoteText,
    idleShowSeconds,
    idlePetEnabled: petEnabled,
  });
  const dims =
    islandState === "EXPANDED" || islandState === "EXTENDED"
      ? unifiedPanelDims
      : isTucked
        ? { width: 132, height: 10, borderRadius: 9 }
        : islandState === "COMPACT"
          ? compactDims
          : baseDims;

  const isSlimCompactBar =
    isTucked || (islandState === "COMPACT" && compactDims.isThinLine);
  const showDockedFillets =
    isDocked && !isSlimCompactBar && !isGhostDodge && islandState !== "PEEK";

  // Zero-re-render refs synced at 60 FPS into WebGL2 LiquidGlassCanvas
  const pillGeometryRef = useRef<PillGeometry>({
    centerX: 300,
    centerY: (isDocked ? 0 : 6) + dims.height / 2,
    width: dims.width,
    height: dims.height,
    borderRadius: dims.borderRadius,
    docked: isDocked,
    filletRadius: showDockedFillets ? DOCKED_FILLET_RADIUS_PX : 0,
  });
  pillGeometryRef.current.docked = isDocked;
  pillGeometryRef.current.filletRadius = showDockedFillets
    ? DOCKED_FILLET_RADIUS_PX
    : 0;
  const splitGeometryRef = useRef<SplitBlobUniforms>({
    active: 0,
    centerX: 410,
    centerY: 24,
    radius: SPLIT_PILL_RADIUS,
  });
  const prevQueueItemIdRef = useRef<string | null>(null);
  const pointerRef = useRef<PointerState>({ x: 300, y: 20, active: false });
  const colorsRef = useRef<LiquidGlassColors>({
    dominantHex: palette.primary,
    accentHex: palette.secondary,
  });
  colorsRef.current.dominantHex = palette.primary;
  colorsRef.current.accentHex = palette.secondary;

  const effectiveNeedsFocus =
    (islandState === "EXTENDED" &&
      (activePanel === "TODO" ||
        activePanel === "CALENDAR" ||
        activePanel === "TIMER" ||
        activePanel === "WEATHER" ||
        activePanel === "APPS" ||
        activePanel === "CLIPBOARD" ||
        activePanel === "TEXT_TOOLS" ||
        activePanel === "NOTES")) ||
    isSearchFocused;

  const scheduleBoundsSync = useIslandBounds(
    pillRef,
    islandState,
    effectiveNeedsFocus,
  );

  const syncPillGeometry = useCallback(() => {
    const el = pillRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const computedRadius = Number.parseFloat(
      window.getComputedStyle(el).borderBottomLeftRadius,
    );
    const geom = pillGeometryRef.current;
    geom.centerX = rect.left + rect.width * 0.5;
    geom.centerY = rect.top + rect.height * 0.5;
    geom.width = rect.width;
    geom.height = rect.height;
    geom.borderRadius = Number.isFinite(computedRadius)
      ? computedRadius
      : dims.borderRadius;
  }, [dims.borderRadius]);

  useEffect(() => {
    syncPillGeometry();
    scheduleBoundsSync();
    const el = pillRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      syncPillGeometry();
      scheduleBoundsSync();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    islandState,
    dims.width,
    dims.height,
    isTucked,
    isPetIdleMode,
    isDockDrawerOpen,
    notchStyle,
    showingCompactLyricTicker,
    hasActiveToast,
    activeHud,
    isRecordingActive,
    primaryActiveDownload,
    syncPillGeometry,
    scheduleBoundsSync,
  ]);

  // Collapse back to COMPACT when the user genuinely clicks an external window outside the notch
  // (`HOTFIX-3.6.2`: guarded against transient `blur` fired during tab switches or while cursor is inside).
  useEffect(() => {
    if (
      eyedropperActive ||
      isDraggingTopEdge ||
      (islandState !== "EXPANDED" && islandState !== "EXTENDED")
    ) {
      return;
    }
    const handleWindowBlur = () => {
      const el = pillRef.current;
      const ptr = pointerRef.current;
      let cursorInsideNotch = false;
      if (el && ptr.active) {
        const rect = el.getBoundingClientRect();
        cursorInsideNotch =
          ptr.x >= rect.left - 2 &&
          ptr.x <= rect.right + 2 &&
          ptr.y >= rect.top - 2 &&
          ptr.y <= rect.bottom + 2;
      }
      if (
        !shouldCollapseOnWindowBlur(
          Date.now(),
          tabSwitchGuardUntilRef.current,
          cursorInsideNotch,
          useUiStore.getState().eyedropperActive,
        )
      ) {
        return;
      }
      setIsHovered(false);
      pointerRef.current.active = false;
      setSearchFocused(false);
      setIslandState("COMPACT");
    };
    window.addEventListener("blur", handleWindowBlur);
    return () => window.removeEventListener("blur", handleWindowBlur);
  }, [eyedropperActive, islandState, setIslandState, setSearchFocused]);

  const clearCollapseTimer = useCallback(() => {
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
  }, []);

  const clearPeekWakeTimer = useCallback(() => {
    if (peekWakeTimerRef.current !== null) {
      window.clearTimeout(peekWakeTimerRef.current);
      peekWakeTimerRef.current = null;
    }
  }, []);

  const clearHoverIntentTimer = useCallback(() => {
    if (hoverIntentTimerRef.current !== null) {
      window.clearTimeout(hoverIntentTimerRef.current);
      hoverIntentTimerRef.current = null;
    }
  }, []);

  // Cleanup all timers on unmount
  useEffect(() => {
    return () => {
      clearCollapseTimer();
      clearPeekWakeTimer();
      clearHoverIntentTimer();
      if (idlePeekTimerRef.current !== null) {
        window.clearTimeout(idlePeekTimerRef.current);
      }
    };
  }, [clearCollapseTimer, clearPeekWakeTimer, clearHoverIntentTimer]);

  // Single shared FFT Binary Channel subscription writing strictly into refs (zero React re-renders)
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | null = null;

    subscribeFftChannel((incomingBands) => {
      fftBandsRef.current.set(incomingBands);
      hasLiveFftRef.current = incomingBands.some((val) => val > 0.001);
    }, 30)
      .then((unsub) => {
        if (disposed) {
          unsub();
        } else {
          unsubscribe = unsub;
        }
      })
      .catch(() => {
        // Running in browser dev mode without Tauri runtime
      });

    return () => {
      disposed = true;
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, []);

  // Trigger TRACK_CHANGE Split Activity Pill on GSMTC track transitions
  useEffect(() => {
    const nextKey = media.track_key;
    const prevKey = prevQueueItemIdRef.current;
    prevQueueItemIdRef.current = nextKey || null;
    if (prevKey !== null && nextKey && prevKey !== nextKey) {
      triggerSplitActivity({
        kind: "TRACK_CHANGE",
        label: media.title || media.source_name,
        accentHex: palette.primary,
      });
    }
  }, [media.track_key, media.title, media.source_name, palette.primary, triggerSplitActivity]);

  // Esc key collapses EXTENDED -> COMPACT and immediately releases keyboard focus (FR-A03)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        (islandState === "EXTENDED" || isSearchFocused)
      ) {
        setSearchFocused(false);
        setIslandState("COMPACT");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [islandState, isSearchFocused, setIslandState, setSearchFocused]);

  // 10s idle-to-PEEK disabled when displaying thin_line, custom_idle widgets, pet, or active countdown
  useEffect(() => {
    if (idlePeekTimerRef.current !== null) {
      window.clearTimeout(idlePeekTimerRef.current);
      idlePeekTimerRef.current = null;
    }
    if (
      islandState === "COMPACT" &&
      !isPlaying &&
      !petEnabled &&
      compactMode !== "thin_line" &&
      compactMode !== "custom_idle" &&
      compactMode !== "timer"
    ) {
      idlePeekTimerRef.current = window.setTimeout(() => {
        setIslandState("PEEK");
      }, IDLE_PEEK_MS);
    }
    return () => {
      if (idlePeekTimerRef.current !== null) {
        window.clearTimeout(idlePeekTimerRef.current);
        idlePeekTimerRef.current = null;
      }
    };
  }, [islandState, isPlaying, petEnabled, compactMode, setIslandState]);

  const handlePointerEnter = () => {
    setIsHovered(true);
    clearCollapseTimer();
    clearHoverIntentTimer();
    if (islandState === "PEEK") {
      clearPeekWakeTimer();
      peekWakeTimerRef.current = window.setTimeout(() => {
        setIslandState("COMPACT");
      }, PEEK_WAKE_HOVER_MS);
    } else if (islandState === "COMPACT") {
      const hoverDelayMs = computeNotchHoverIntentMs(notchStyle);
      if (hoverDelayMs > 0) {
        hoverIntentTimerRef.current = window.setTimeout(() => {
          hoverIntentTimerRef.current = null;
          setIslandState("EXPANDED");
        }, hoverDelayMs);
      } else {
        setIslandState("EXPANDED");
      }
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    pointerRef.current.x = event.clientX;
    pointerRef.current.y = event.clientY;
    pointerRef.current.active = true;
  };

  // Sync persisted horizontal top-edge offset on startup & whenever Settings resets/changes it
  useEffect(() => {
    if (isDraggingTopEdge) {
      return;
    }
    void setIslandTopEdgeOffset(topEdgeOffsetX, dims.width).catch(() => {});
  }, [topEdgeOffsetX, isDraggingTopEdge]);

  // Cleanup drag RAF & click suppression timer on unmount
  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = null;
      }
    };
  }, []);

  const handleTopEdgePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    setPointerDownInsideIsland(true);
    if (!topEdgeDragEnabled || event.button !== 0 || isGhostDodge) {
      return;
    }
    // Check interactive exclusion walking up from event target
    let node: Element | null =
      event.target instanceof Element ? event.target : null;
    let insideHeaderHandle = false;
    while (node) {
      if (
        isInteractiveDragExclusionTag(
          node.tagName,
          node.getAttribute("role"),
          node.getAttribute("data-no-drag") === "true",
        )
      ) {
        return;
      }
      if (node.getAttribute("data-top-edge-drag-handle") === "true") {
        insideHeaderHandle = true;
      }
      node = node.parentElement;
    }
    if (islandState !== "COMPACT" && !insideHeaderHandle) {
      return;
    }

    const startOffset = useUiStore.getState().topEdgeOffsetX;
    dragSessionRef.current = {
      pointerId: event.pointerId,
      startScreenX: event.screenX,
      baseOffsetX: startOffset,
      active: false,
      latestOffsetX: startOffset,
      visibleWidth: dims.width,
    };

    const onWindowMove = (moveEvt: globalThis.PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || moveEvt.pointerId !== session.pointerId) {
        return;
      }
      if (!session.active) {
        if (
          !hasExceededHorizontalDragThreshold(
            session.startScreenX,
            moveEvt.screenX,
          )
        ) {
          return;
        }
        session.active = true;
        clearHoverIntentTimer();
        clearCollapseTimer();
        setIsDraggingTopEdge(true);
      }

      session.latestOffsetX =
        session.baseOffsetX + (moveEvt.screenX - session.startScreenX);
      if (dragRafRef.current === null) {
        dragRafRef.current = window.requestAnimationFrame(() => {
          dragRafRef.current = null;
          const activeSession = dragSessionRef.current;
          if (!activeSession || !activeSession.active) {
            return;
          }
          void setIslandTopEdgeOffset(
            activeSession.latestOffsetX,
            activeSession.visibleWidth,
          ).catch(() => {});
        });
      }
    };

    const finishDrag = (endEvt: globalThis.PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || endEvt.pointerId !== session.pointerId) {
        return;
      }
      window.removeEventListener("pointermove", onWindowMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
      dragSessionRef.current = null;

      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }

      if (session.active) {
        suppressNextClickRef.current = true;
        if (suppressClickTimerRef.current !== null) {
          window.clearTimeout(suppressClickTimerRef.current);
        }
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressNextClickRef.current = false;
          suppressClickTimerRef.current = null;
        }, 140);

        const finalRequested = session.latestOffsetX;
        const visW = session.visibleWidth;
        void setIslandTopEdgeOffset(finalRequested, visW)
          .then((snappedOffset) => {
            setTopEdgeOffsetX(snappedOffset);
          })
          .catch(() => {
            setTopEdgeOffsetX(Math.round(finalRequested));
          })
          .finally(() => {
            setIsDraggingTopEdge(false);
          });
      }
    };

    window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
  };

  const handlePointerLeave = () => {
    if (isDraggingTopEdge) {
      return;
    }
    setIsHovered(false);
    pointerRef.current.active = false;
    clearPeekWakeTimer();
    clearHoverIntentTimer();
    if (isSearchFocused || eyedropperActive) {
      return;
    }
    if (islandState === "EXPANDED" || islandState === "EXTENDED") {
      clearCollapseTimer();
      collapseTimerRef.current = window.setTimeout(() => {
        if (useUiStore.getState().eyedropperActive) {
          return;
        }
        setSearchFocused(false);
        setIslandState("COMPACT");
      }, AUTO_COLLAPSE_MS);
    }
  };

  const handleFirstLiquidFrame = useCallback(() => {
    setLiquidFrameReady(true);
  }, [setLiquidFrameReady]);

  const handleLiquidFallback = useCallback(() => {
    setEcoModeActive(true);
  }, [setEcoModeActive]);

  const handleTogglePlay = () => {
    void togglePlayPause();
  };

  const handlePrev = () => {
    void prevTrack();
  };

  const handleNext = () => {
    void nextTrack();
  };

  const handleSeekMs = (positionMs: number) => {
    void seekMedia(positionMs);
  };

  const handleSeekRelativeMs = (deltaMs: number) => {
    void seekRelativeMedia(deltaMs);
  };

  const handleToggleShuffle = () => {
    void toggleShuffle();
  };

  const handleCycleRepeat = () => {
    void cycleRepeat();
  };

  const handleSelectDockTab = (tab: IslandPanelTab) => {
    tabSwitchGuardUntilRef.current = Date.now() + TAB_SWITCH_BLUR_GUARD_MS;
    clearCollapseTimer();
    setIsHovered(true);
    pointerRef.current.active = true;
    if (tab === "MUSIC") {
      setSearchFocused(false);
      setActivePanel("MUSIC");
      setIslandState("EXPANDED");
    } else {
      openPanel(tab);
    }
  };

  const liquidCanvasEnabled = surfaceStyle === "liquid" && !ecoModeActive;
  const showLiquidSurface = liquidCanvasEnabled && liquidFrameReady;

  return (
    <>
      <LiquidGlassCanvas
        enabled={liquidCanvasEnabled}
        dimmed={isGhostDodge}
        geometryRef={pillGeometryRef}
        splitGeometryRef={splitGeometryRef}
        pointerRef={pointerRef}
        colorsRef={colorsRef}
        onFirstFrameReady={handleFirstLiquidFrame}
        onFallbackRequested={handleLiquidFallback}
      />

      <SplitPill
        islandState={islandState}
        activity={splitActivity}
        useLiquidSdf={showLiquidSurface}
        pillGeometryRef={pillGeometryRef}
        splitGeometryRef={splitGeometryRef}
      />

      <div
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerDown={handleTopEdgePointerDown}
        style={{
          opacity: isGhostDodge ? 0.14 : 1,
          transition: "opacity 150ms ease",
        }}
        className={`${
          islandState === "PEEK"
            ? "relative z-10 flex h-[16px] w-[112px] items-start justify-center pt-[2px]"
            : "relative z-10 inline-flex items-start justify-center"
        } ${isGhostDodge ? "pointer-events-none" : "pointer-events-auto"} ${
          topEdgeDragEnabled && islandState === "COMPACT"
            ? isDraggingTopEdge
              ? "cursor-grabbing select-none"
              : "cursor-grab select-none"
            : ""
        }`}
      >
        <motion.div
          ref={pillRef}
          initial={false}
          animate={{
            width: dims.width,
            height: dims.height,
            borderTopLeftRadius: isDocked ? 0 : dims.borderRadius,
            borderTopRightRadius: isDocked ? 0 : dims.borderRadius,
            borderBottomLeftRadius: dims.borderRadius,
            borderBottomRightRadius: dims.borderRadius,
          }}
          transition={
            isSlimCompactBar
              ? { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
              : ISLAND_SPRING
          }
          onUpdate={() => {
            syncPillGeometry();
            scheduleBoundsSync();
          }}
          onAnimationComplete={() => {
            syncPillGeometry();
            scheduleBoundsSync();
          }}
          className="relative"
        >
          <EcoGlassLayer
            dominantColor={palette.primary}
            accentColor={palette.secondary}
            borderRadius={dims.borderRadius}
            width={dims.width}
            height={dims.height}
            docked={isDocked}
            showDockedFillets={showDockedFillets}
            isPeek={islandState === "PEEK"}
            isCompact={islandState === "COMPACT"}
            transparentSurface={showLiquidSurface}
            themeMode={effectiveThemeMode}
            appearanceConfig={appearanceConfig}
            effectivePalette={effectivePalette}
          >
            {islandState === "PEEK" && (
              <PeekView accentColor={palette.primary} />
            )}

            {islandState === "COMPACT" && (
              <CompactView
                compactMode={compactMode}
                helloIntroRunKey={helloIntroRunKey}
                media={media}
                isPlaying={isPlaying}
                visualizerEnabled={visualizerEnabled}
                primaryColor={compactPrimaryColor}
                secondaryColor={compactSecondaryColor}
                ringColor={effectivePalette.primary}
                ringGlowRgba={effectivePalette.glowRgba}
                clock={clock}
                weatherBadge={weatherCompactBadge}
                petEnabled={petEnabled}
                isTucked={isTucked}
                petTelemetry={petTelemetry}
                isHovered={isHovered}
                themeMode={effectiveThemeMode}
                liveLyricLine={syncedLyricsEnabled ? liveLyrics.activeLine : null}
                liveLyricDurationMs={
                  syncedLyricsEnabled ? liveLyrics.activeLineDurationMs : null
                }
                liveTimerBadge={compactTimerBadge}
                timerDurationMs={timerDurationMs}
                timerRemainingMs={timerRemainingMs}
                timerStatus={timerStatus}
                timerLabel={timerLabel}
                idleWidgets={idleWidgets}
                idleNoteText={idleNoteText}
                idleShowSeconds={idleShowSeconds}
                idleBattery={idleBattery}
                recordingStatus={recordingStatus}
                recordingKind={recordingKind}
                recordingElapsedMs={recordingElapsedMs}
                activeDownload={primaryActiveDownload}
                activeLiveActivity={primaryLiveActivity}
                systemNotice={systemNotice}
                activeHud={activeHud}
                bandsRef={fftBandsRef}
                hasLiveSignalRef={hasLiveFftRef}
                onExpand={() => {
                  if (suppressNextClickRef.current) {
                    return;
                  }
                  clearHoverIntentTimer();
                  setIslandState("EXPANDED");
                }}
                onStopRecording={() => {
                  void stopRecording();
                }}
                onOpenCaptureStudio={() => {
                  clearHoverIntentTimer();
                  openPanel("CAPTURE");
                }}
                onOpenTimer={() => {
                  if (compactTimerBadge) {
                    setTimerToolTab(compactTimerBadge.kind);
                  } else {
                    setTimerToolTab("COUNTDOWN");
                  }
                  openPanel("TIMER");
                }}
                onOpenNotifications={() => {
                  clearHoverIntentTimer();
                  useHudStore.getState().markAllNotificationsRead();
                  useHudStore.getState().clearHud();
                  openPanel("NOTIFICATIONS");
                }}
              />
            )}

            {/* Single Persistent Open Shell: TopStatusHeader & BottomDockBar NEVER unmount between MUSIC and utility tabs */}
            {(islandState === "EXPANDED" || islandState === "EXTENDED") && (
              <div className="relative flex h-full w-full flex-col">
                <TopStatusHeader
                  activeTab={islandState === "EXPANDED" ? "MUSIC" : activePanel}
                  sourceName={media.source_name}
                  hasMediaSession={hasActiveMedia}
                  clock={clock}
                  themeMode={effectiveThemeMode}
                  petEnabled={petEnabled}
                  splitActivity={splitActivity}
                  topEdgeDragEnabled={topEdgeDragEnabled}
                  isDraggingTopEdge={isDraggingTopEdge}
                  onToggleThemeMode={toggleThemeMode}
                  onTogglePetEnabled={togglePetEnabled}
                  onCollapse={() => {
                    setSearchFocused(false);
                    setIslandState("COMPACT");
                  }}
                />

                <div className="relative min-h-0 flex-1 overflow-hidden">
                  <motion.div
                    key={islandState === "EXPANDED" ? "MUSIC" : activePanel}
                    initial={{ opacity: 0, y: 3 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                    className="h-full w-full"
                  >
                    {islandState === "EXPANDED" ? (
                      <ExpandedView
                        media={media}
                        primaryColor={palette.primary}
                        secondaryColor={palette.secondary}
                        clock={clock}
                        liveLyrics={liveLyrics}
                        syncedLyricsEnabled={syncedLyricsEnabled}
                        visualizerEnabled={visualizerEnabled}
                        themeMode={effectiveThemeMode}
                        surfaceStyle={surfaceStyle}
                        musicScrubberStyle={musicScrubberStyle}
                        onCycleMusicScrubberStyle={cycleMusicScrubberStyle}
                        bandsRef={fftBandsRef}
                        hasLiveSignalRef={hasLiveFftRef}
                        onToggleSyncedLyrics={() =>
                          setSyncedLyricsEnabled(!syncedLyricsEnabled)
                        }
                        onTogglePlay={handleTogglePlay}
                        onPrev={handlePrev}
                        onNext={handleNext}
                        onSeekMs={handleSeekMs}
                        onSeekRelativeMs={handleSeekRelativeMs}
                        onToggleShuffle={handleToggleShuffle}
                        onCycleRepeat={handleCycleRepeat}
                        onSelectTab={handleSelectDockTab}
                      />
                    ) : (
                      <ExtendedView
                        activePanel={activePanel}
                        primaryColor={palette.primary}
                        secondaryColor={palette.secondary}
                        onSelectPanel={handleSelectDockTab}
                        onCollapse={() => {
                          setSearchFocused(false);
                          setIslandState("COMPACT");
                        }}
                        onSearchFocusChange={setSearchFocused}
                      />
                    )}
                  </motion.div>
                </div>

                <BottomDockBar
                  activeTab={islandState === "EXPANDED" ? "MUSIC" : activePanel}
                  primaryColor={palette.primary}
                  themeMode={effectiveThemeMode}
                  hasIncompleteTodos={hasIncompleteTodos}
                  hasRunningTimer={hasRunningTimer}
                  stagedFilesCount={stagedFilesCount}
                  onSelectTab={handleSelectDockTab}
                  onRevealedChange={setDockRevealed}
                />
              </div>
            )}

            {/* Luminous OS Smart Drag-Drop Halo (strictly pointer-events-none) */}
            {isDragHovering && (
              <div
                aria-hidden="true"
                style={{
                  borderColor: palette.primary,
                  boxShadow: `inset 0 0 24px ${palette.primary}55`,
                }}
                className={`pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-[inherit] border-2 border-dashed backdrop-blur-sm ${
                  themeMode === "light" ? "bg-white/80" : "bg-slate-950/75"
                }`}
              >
                <span
                  className={`rounded-full px-3 py-1 text-[10.5px] font-semibold tracking-tight ${
                    themeMode === "light"
                      ? "bg-slate-900/10 text-slate-900"
                      : "bg-white/15 text-white"
                  }`}
                >
                  {dragHoverImageCount > 0
                    ? `Drop ${dragHoverImageCount} image${dragHoverImageCount === 1 ? "" : "s"} to Compress · Convert · Merge PDF`
                    : dragHoverPathsCount > 0
                      ? `Drop ${dragHoverPathsCount} file${dragHoverPathsCount === 1 ? "" : "s"} to Shelf`
                      : islandState === "COMPACT"
                        ? "Drop Images · Compress / PDF / Shelf"
                        : "Drop images to Compress · PNG/WebP · Merge PDF — or drop any file to Shelf"}
                </span>
              </div>
            )}
          </EcoGlassLayer>

          <LiquidWaveEdge
            variant={islandState === "COMPACT" ? "compact" : "expanded"}
            enabled={
              liquidWaveEnabled &&
              islandState !== "PEEK" &&
              !isSlimCompactBar &&
              !activeHud &&
              (islandState === "COMPACT"
                ? hasActiveMedia && isPlaying && compactMode === "music"
                : islandState === "EXPANDED"
                  ? isPlaying
                  : false)
            }
            isPlaying={isPlaying}
            isHovered={isHovered}
            isToastActive={Boolean(splitActivity || systemNotice)}
            borderRadius={dims.borderRadius}
            primaryColor={palette.primary}
            secondaryColor={palette.secondary}
            themeMode={effectiveThemeMode}
            bandsRef={fftBandsRef}
            pointerRef={pointerRef}
            pillGeometryRef={pillGeometryRef}
          />
        </motion.div>
      </div>
    </>
  );
}
