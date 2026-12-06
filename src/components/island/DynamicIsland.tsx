import { useCallback, useEffect, useRef } from "react";
import { motion } from "motion/react";
import { useIslandBounds } from "../../hooks/useIslandBounds";
import { FFT_BAND_COUNT, subscribeFftChannel } from "../../ipc";
import { usePlaybackStore, useUiStore } from "../../store";
import { EcoGlassLayer } from "../glass/EcoGlassLayer";
import { getProviderTheme } from "../player/SourceBadge";
import { CompactView } from "./CompactView";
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

export function DynamicIsland() {
  const pillRef = useRef<HTMLDivElement | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const peekWakeTimerRef = useRef<number | null>(null);
  const idlePeekTimerRef = useRef<number | null>(null);
  const fftBandsRef = useRef<Float32Array>(new Float32Array(FFT_BAND_COUNT));
  const hasLiveFftRef = useRef<boolean>(false);

  const islandState = useUiStore((s) => s.islandState);
  const activePanel = useUiStore((s) => s.activePanel);
  const isSearchFocused = useUiStore((s) => s.isSearchFocused);
  const ecoModeActive = useUiStore((s) => s.ecoModeActive);
  const systemNotice = useUiStore((s) => s.systemNotice);

  const setIslandState = useUiStore((s) => s.setIslandState);
  const openPanel = useUiStore((s) => s.openPanel);
  const setActivePanel = useUiStore((s) => s.setActivePanel);
  const setSearchFocused = useUiStore((s) => s.setSearchFocused);

  const snapshot = usePlaybackStore((s) => s.snapshot);
  const control = usePlaybackStore((s) => s.control);
  const toggleLikeCurrent = usePlaybackStore((s) => s.toggleLikeCurrent);

  const currentTrack = snapshot.current_track;
  const isPlaying =
    snapshot.status === "PLAYING" || snapshot.status === "BUFFERING";
  const theme = getProviderTheme(currentTrack?.provider ?? null);
  const dims = ISLAND_DIMENSIONS[islandState];

  const scheduleBoundsSync = useIslandBounds(
    pillRef,
    islandState,
    isSearchFocused,
  );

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

  // Cleanup all timers on unmount
  useEffect(() => {
    return () => {
      clearCollapseTimer();
      clearPeekWakeTimer();
      if (idlePeekTimerRef.current !== null) {
        window.clearTimeout(idlePeekTimerRef.current);
      }
    };
  }, [clearCollapseTimer, clearPeekWakeTimer]);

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
    if (islandState === "COMPACT" && !isPlaying) {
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
  }, [islandState, isPlaying, setIslandState]);

  const handlePointerEnter = () => {
    clearCollapseTimer();
    if (islandState === "PEEK") {
      clearPeekWakeTimer();
      peekWakeTimerRef.current = window.setTimeout(() => {
        setIslandState("COMPACT");
      }, PEEK_WAKE_HOVER_MS);
    } else if (islandState === "COMPACT") {
      setIslandState("EXPANDED");
    }
  };

  const handlePointerLeave = () => {
    clearPeekWakeTimer();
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
  };

  const handleToggleMute = () => {
    void control("MUTE_TOGGLE");
  };

  const handleToggleShuffle = () => {
    void control("SHUFFLE_TOGGLE");
  };

  const handleCycleRepeat = () => {
    void control("REPEAT_CYCLE");
  };

  const handleToggleLike = () => {
    void toggleLikeCurrent();
  };

  return (
    <div
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      className={
        islandState === "PEEK"
          ? "flex h-[16px] w-[112px] items-start justify-center pt-[2px]"
          : "inline-flex items-start justify-center"
      }
    >
      <motion.div
        ref={pillRef}
        initial={false}
        animate={{
          width: dims.width,
          height: dims.height,
          borderRadius: dims.borderRadius,
        }}
        transition={ISLAND_SPRING}
        onUpdate={() => scheduleBoundsSync()}
        onAnimationComplete={() => scheduleBoundsSync()}
        className="relative"
      >
        <EcoGlassLayer
          dominantColor={theme.dominantColor}
          accentColor={theme.accentColor}
          borderRadius={dims.borderRadius}
          isPeek={islandState === "PEEK"}
        >
          {islandState === "PEEK" && (
            <PeekView accentColor={theme.dominantColor} />
          )}

          {islandState === "COMPACT" && (
            <CompactView
              track={currentTrack}
              isPlaying={isPlaying}
              systemNotice={systemNotice}
              bandsRef={fftBandsRef}
              hasLiveSignalRef={hasLiveFftRef}
              onExpand={() => setIslandState("EXPANDED")}
            />
          )}

          {islandState === "EXPANDED" && (
            <ExpandedView
              snapshot={snapshot}
              ecoModeActive={ecoModeActive}
              bandsRef={fftBandsRef}
              hasLiveSignalRef={hasLiveFftRef}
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
              onSelectPanel={setActivePanel}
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
        </EcoGlassLayer>
      </motion.div>
    </div>
  );
}
