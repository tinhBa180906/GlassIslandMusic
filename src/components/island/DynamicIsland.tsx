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
  subscribeFftChannel,
  windowSetDockedMode,
} from "../../ipc";
import {
  usePlaybackStore,
  useProductivityStore,
  useShelfStore,
  useUiStore,
  useWeatherStore,
} from "../../store";
import { formatStopwatchMmSs, formatTimerMmSs } from "../../utils/timerLogic";
import {
  DOCKED_FILLET_RADIUS_PX,
  computeNotchHoverIntentMs,
} from "../../utils/notchBehavior";
import { shouldEnterIdlePetMode } from "../../utils/petMoodLogic";
import { wmoCodeToVisual } from "../../utils/weatherLogic";
import { EcoGlassLayer } from "../glass/EcoGlassLayer";
import { LiquidGlassCanvas } from "../glass/LiquidGlassCanvas";
import { LiquidWaveEdge } from "../glass/LiquidWaveEdge";
import type {
  LiquidGlassColors,
  PillGeometry,
  PointerState,
} from "../glass/LiquidGlassRenderer";
import { CompactView, type CompactLiveTimerBadge } from "./CompactView";
import { NotchCompanionLegs } from "./NotchCompanion";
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
  const fftBandsRef = useRef<Float32Array>(new Float32Array(FFT_BAND_COUNT));
  const hasLiveFftRef = useRef<boolean>(false);

  const islandState = useUiStore((s) => s.islandState);
  const activePanel = useUiStore((s) => s.activePanel);
  const liveLyricsMode = useUiStore((s) => s.liveLyricsMode);
  const themeMode = useUiStore((s) => s.themeMode);
  const petEnabled = useUiStore((s) => s.petEnabled);
  const waveEnabled = useUiStore((s) => s.waveEnabled);
  const notchStyle = useUiStore((s) => s.notchStyle);
  const smartAutoTuck = useUiStore((s) => s.smartAutoTuck);
  const ghostClickThrough = useUiStore((s) => s.ghostClickThrough);
  const isSearchFocused = useUiStore((s) => s.isSearchFocused);
  const ecoModeActive = useUiStore((s) => s.ecoModeActive);
  const liquidFrameReady = useUiStore((s) => s.liquidFrameReady);
  const systemNotice = useUiStore((s) => s.systemNotice);
  const splitActivity = useUiStore((s) => s.splitActivity);

  const setIslandState = useUiStore((s) => s.setIslandState);
  const openPanel = useUiStore((s) => s.openPanel);
  const setActivePanel = useUiStore((s) => s.setActivePanel);
  const toggleLiveLyricsMode = useUiStore((s) => s.toggleLiveLyricsMode);
  const toggleThemeMode = useUiStore((s) => s.toggleThemeMode);
  const togglePetEnabled = useUiStore((s) => s.togglePetEnabled);
  const setSearchFocused = useUiStore((s) => s.setSearchFocused);
  const setEcoModeActive = useUiStore((s) => s.setEcoModeActive);
  const setLiquidFrameReady = useUiStore((s) => s.setLiquidFrameReady);
  const triggerSplitActivity = useUiStore((s) => s.triggerSplitActivity);

  const snapshot = usePlaybackStore((s) => s.snapshot);
  const control = usePlaybackStore((s) => s.control);
  const toggleLikeCurrent = usePlaybackStore((s) => s.toggleLikeCurrent);

  const todos = useProductivityStore((s) => s.todos);
  const todosHydrated = useProductivityStore((s) => s.todosHydrated);
  const hydrateTodos = useProductivityStore((s) => s.hydrateTodos);
  const timerStatus = useProductivityStore((s) => s.timerStatus);
  const timerRemainingMs = useProductivityStore((s) => s.timerRemainingMs);
  const stopwatchStatus = useProductivityStore((s) => s.stopwatchStatus);
  const getLiveStopwatchMs = useProductivityStore((s) => s.getLiveStopwatchMs);
  const setTimerToolTab = useProductivityStore((s) => s.setTimerToolTab);

  const weatherReport = useWeatherStore((s) => s.report);
  const hydrateWeather = useWeatherStore((s) => s.hydrateWeather);
  const stagedFilesCount = useShelfStore((s) => s.files.length);
  const isDragHovering = useShelfStore((s) => s.isDragHovering);

  const [compactStopwatchSecMs, setCompactStopwatchSecMs] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [pointerDownInsideIsland, setPointerDownInsideIsland] = useState(false);

  const isDocked = notchStyle === "docked";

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

  const currentTrack = snapshot.current_track;
  const isPlaying =
    snapshot.status === "PLAYING" || snapshot.status === "BUFFERING";
  const palette = useDynamicTrackPalette(currentTrack?.artwork_url);
  const clock = useLiveClock();
  const liveLyrics = useLiveLyrics(
    currentTrack?.track_id ?? null,
    snapshot.position_ms,
    snapshot.duration_ms || currentTrack?.duration_ms || 0,
    snapshot.status,
    liveLyricsMode && (islandState === "COMPACT" || islandState === "EXPANDED"),
  );

  const hasActiveToast = Boolean(splitActivity || systemNotice);
  const notchBehavior = useNotchBehavior({
    notchStyle,
    smartAutoTuck,
    ghostClickThrough,
    islandState,
    isHovered,
    hasActiveToast,
    pointerDownInsideIsland,
  });
  const { isTucked, isGhostDodge } = notchBehavior;

  const isPetIdleMode = shouldEnterIdlePetMode({
    isPlaying,
    islandState,
    isHovered,
    petEnabled,
    hasActiveToast,
  });
  const petTelemetry = usePetTelemetry(
    isPetIdleMode && !isTucked && !isGhostDodge,
  );

  const showingCompactLyricTicker =
    islandState === "COMPACT" &&
    !isTucked &&
    liveLyricsMode &&
    snapshot.status === "PLAYING" &&
    Boolean(liveLyrics.activeLine) &&
    !systemNotice;

  const baseDims = ISLAND_DIMENSIONS[islandState];
  const compactHeight = isDocked ? 32 : 38;
  const compactRadius = isDocked ? 20 : 19;
  const expandedRadius = isDocked ? 26 : 28;
  const dims =
    islandState === "EXPANDED" && liveLyricsMode
      ? { width: 544, height: 162, borderRadius: expandedRadius }
      : isTucked
        ? { width: 132, height: 10, borderRadius: 9 }
        : isPetIdleMode
          ? { width: 172, height: compactHeight, borderRadius: compactRadius }
          : showingCompactLyricTicker
            ? { width: 400, height: compactHeight, borderRadius: compactRadius }
            : islandState === "COMPACT" && compactTimerBadge
              ? {
                  width: 326,
                  height: compactHeight,
                  borderRadius: compactRadius,
                }
              : islandState === "COMPACT" && weatherCompactBadge
                ? {
                    width: 296,
                    height: compactHeight,
                    borderRadius: compactRadius,
                  }
                : islandState === "COMPACT"
                  ? {
                      width: 256,
                      height: compactHeight,
                      borderRadius: compactRadius,
                    }
                  : islandState === "EXPANDED"
                    ? { width: 420, height: 184, borderRadius: expandedRadius }
                    : isDocked && islandState === "EXTENDED"
                      ? { ...baseDims, borderRadius: 26 }
                      : baseDims;

  const showDockedFillets =
    isDocked && !isTucked && !isGhostDodge && islandState !== "PEEK";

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
      (activePanel === "SEARCH" ||
        activePanel === "TODO" ||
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
    isTucked,
    isPetIdleMode,
    notchStyle,
    showingCompactLyricTicker,
    hasActiveToast,
    syncPillGeometry,
    scheduleBoundsSync,
  ]);

  // Collapse back to COMPACT if the Island loses window focus while expanded/extended and not hovered
  useEffect(() => {
    if (islandState !== "EXPANDED" && islandState !== "EXTENDED") {
      return;
    }
    const handleWindowBlur = () => {
      if (!isHovered) {
        setSearchFocused(false);
        setIslandState("COMPACT");
      }
    };
    window.addEventListener("blur", handleWindowBlur);
    return () => window.removeEventListener("blur", handleWindowBlur);
  }, [islandState, isHovered, setIslandState, setSearchFocused]);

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

  // Trigger TRACK_CHANGE Split Activity Pill on track transitions (never on initial startup hydration)
  useEffect(() => {
    const nextId = snapshot.current_queue_item_id;
    const prevId = prevQueueItemIdRef.current;
    prevQueueItemIdRef.current = nextId;
    if (prevId !== null && nextId !== null && prevId !== nextId) {
      triggerSplitActivity({
        kind: "TRACK_CHANGE",
        label: snapshot.current_track?.title,
        accentHex: palette.primary,
      });
    }
  }, [
    snapshot.current_queue_item_id,
    snapshot.current_track?.title,
    palette.primary,
    triggerSplitActivity,
  ]);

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

  // 10s idle-to-PEEK when paused/stopped in COMPACT state (FR-A01)
  useEffect(() => {
    if (idlePeekTimerRef.current !== null) {
      window.clearTimeout(idlePeekTimerRef.current);
      idlePeekTimerRef.current = null;
    }
    if (islandState === "COMPACT" && !isPlaying && !petEnabled) {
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
  }, [islandState, isPlaying, petEnabled, setIslandState]);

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

  const handlePointerLeave = () => {
    setIsHovered(false);
    pointerRef.current.active = false;
    clearPeekWakeTimer();
    clearHoverIntentTimer();
    if (isSearchFocused) {
      return;
    }
    if (islandState === "EXPANDED" || islandState === "EXTENDED") {
      clearCollapseTimer();
      collapseTimerRef.current = window.setTimeout(() => {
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
    void control("TOGGLE");
  };

  const handlePrev = () => {
    void control("PREV");
  };

  const handleNext = () => {
    void control("NEXT");
  };

  const handleSeekMs = (positionMs: number) => {
    void control("SEEK", { positionMs });
  };

  const handleVolumeChange = (volumePct: number) => {
    void control("VOLUME", { volumePct });
    triggerSplitActivity({
      kind: volumePct === 0 ? "MUTE" : "VOLUME",
      label: `${Math.round(volumePct)}%`,
      accentHex: volumePct === 0 ? "#FB7185" : "#38BDF8",
    });
  };

  const handleToggleMute = () => {
    const nextMuted = !snapshot.is_muted;
    void control("MUTE_TOGGLE");
    triggerSplitActivity({
      kind: nextMuted ? "MUTE" : "VOLUME",
      label: nextMuted ? "Muted" : `${snapshot.volume_pct}%`,
      accentHex: nextMuted ? "#FB7185" : "#38BDF8",
    });
  };

  const handleToggleShuffle = () => {
    void control("SHUFFLE_TOGGLE");
  };

  const handleCycleRepeat = () => {
    void control("REPEAT_CYCLE");
  };

  const handleToggleLike = () => {
    const willLike = !snapshot.current_track?.is_liked;
    void toggleLikeCurrent();
    triggerSplitActivity({
      kind: willLike ? "LIKE" : "UNLIKE",
      label: willLike ? "Liked" : "Removed",
      accentHex: willLike ? "#FB7185" : "#94A3B8",
    });
  };

  const showLiquidSurface = !ecoModeActive && liquidFrameReady;

  return (
    <>
      <LiquidGlassCanvas
        enabled={!ecoModeActive}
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
        onPointerDown={() => setPointerDownInsideIsland(true)}
        style={{
          opacity: isGhostDodge ? 0.14 : 1,
          transition: "opacity 150ms ease",
        }}
        className={`${
          islandState === "PEEK"
            ? "relative z-10 flex h-[16px] w-[112px] items-start justify-center pt-[2px]"
            : "relative z-10 inline-flex items-start justify-center"
        } ${isGhostDodge ? "pointer-events-none" : ""}`}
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
            isTucked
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
            transparentSurface={showLiquidSurface}
            themeMode={themeMode}
          >
            {islandState === "PEEK" && (
              <PeekView accentColor={palette.primary} />
            )}

            {islandState === "COMPACT" && (
              <CompactView
                track={currentTrack}
                isPlaying={isPlaying}
                isBuffering={snapshot.status === "BUFFERING"}
                primaryColor={palette.primary}
                secondaryColor={palette.secondary}
                clockTime={clock.time}
                weatherBadge={weatherCompactBadge}
                petEnabled={petEnabled}
                isPetIdleMode={isPetIdleMode}
                isTucked={isTucked}
                petTelemetry={petTelemetry}
                isHovered={isHovered}
                themeMode={themeMode}
                liveLyricLine={liveLyricsMode ? liveLyrics.activeLine : null}
                liveLyricDurationMs={
                  liveLyricsMode ? liveLyrics.activeLineDurationMs : null
                }
                liveTimerBadge={compactTimerBadge}
                systemNotice={systemNotice}
                bandsRef={fftBandsRef}
                hasLiveSignalRef={hasLiveFftRef}
                onExpand={() => {
                  clearHoverIntentTimer();
                  setIslandState("EXPANDED");
                }}
                onOpenTimer={() => {
                  if (compactTimerBadge) {
                    setTimerToolTab(compactTimerBadge.kind);
                  }
                  openPanel("TIMER");
                }}
              />
            )}

            {islandState === "EXPANDED" && (
              <ExpandedView
                snapshot={snapshot}
                ecoModeActive={!showLiquidSurface}
                primaryColor={palette.primary}
                secondaryColor={palette.secondary}
                clock={clock}
                liveLyricsMode={liveLyricsMode}
                liveLyrics={liveLyrics}
                hasIncompleteTodos={hasIncompleteTodos}
                hasRunningTimer={hasRunningTimer}
                themeMode={themeMode}
                petEnabled={petEnabled}
                bandsRef={fftBandsRef}
                hasLiveSignalRef={hasLiveFftRef}
                onToggleLiveLyrics={toggleLiveLyricsMode}
                onToggleThemeMode={toggleThemeMode}
                onTogglePetEnabled={togglePetEnabled}
                onTogglePlay={handleTogglePlay}
                onPrev={handlePrev}
                onNext={handleNext}
                onSeekMs={handleSeekMs}
                onVolumeChange={handleVolumeChange}
                onToggleMute={handleToggleMute}
                onToggleShuffle={handleToggleShuffle}
                onCycleRepeat={handleCycleRepeat}
                onToggleLike={handleToggleLike}
                onOpenPanel={openPanel}
              />
            )}

            {islandState === "EXTENDED" && (
              <ExtendedView
                snapshot={snapshot}
                activePanel={activePanel}
                primaryColor={palette.primary}
                secondaryColor={palette.secondary}
                hasIncompleteTodos={hasIncompleteTodos}
                hasRunningTimer={hasRunningTimer}
                stagedFilesCount={stagedFilesCount}
                themeMode={themeMode}
                petEnabled={petEnabled}
                splitActivity={splitActivity}
                onSelectPanel={setActivePanel}
                onToggleThemeMode={toggleThemeMode}
                onTogglePetEnabled={togglePetEnabled}
                onTogglePlay={handleTogglePlay}
                onPrev={handlePrev}
                onNext={handleNext}
                onCollapse={() => {
                  setSearchFocused(false);
                  setIslandState("COMPACT");
                }}
                onSearchFocusChange={setSearchFocused}
              />
            )}

            {/* Luminous OS Drag-Drop Halo ("Drop to Shelf") */}
            {isDragHovering && (
              <div
                aria-hidden="true"
                style={{
                  borderColor: palette.primary,
                  boxShadow: `inset 0 0 24px ${palette.primary}55`,
                }}
                className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-[inherit] border-2 border-dashed bg-slate-950/70 backdrop-blur-sm"
              >
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tracking-tight text-white">
                  Drop to Shelf
                </span>
              </div>
            )}
          </EcoGlassLayer>

          <LiquidWaveEdge
            enabled={waveEnabled && islandState !== "PEEK" && !isTucked}
            isPlaying={isPlaying}
            isHovered={isHovered}
            isToastActive={Boolean(splitActivity || systemNotice)}
            borderRadius={dims.borderRadius}
            primaryColor={palette.primary}
            secondaryColor={palette.secondary}
            themeMode={themeMode}
            bandsRef={fftBandsRef}
            pointerRef={pointerRef}
            pillGeometryRef={pillGeometryRef}
          />

          <NotchCompanionLegs
            visible={
              petEnabled &&
              islandState === "COMPACT" &&
              !isTucked &&
              (isPlaying || isHovered)
            }
            accentColor={palette.primary}
            themeMode={themeMode}
          />
        </motion.div>
      </div>
    </>
  );
}
