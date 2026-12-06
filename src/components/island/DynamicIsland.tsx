import { useCallback, useEffect, useRef } from "react";
import { motion } from "motion/react";
import { useIslandBounds } from "../../hooks/useIslandBounds";
import { FFT_BAND_COUNT, subscribeFftChannel } from "../../ipc";
import { getPreviewTrack, useUiStore } from "../../store";
import { EcoGlassLayer } from "../glass/EcoGlassLayer";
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

  const previewTrackIndex = useUiStore((s) => s.previewTrackIndex);
  const isPlaying = useUiStore((s) => s.isPlaying);
  const progressPct = useUiStore((s) => s.progressPct);
  const volumePct = useUiStore((s) => s.volumePct);
  const isMuted = useUiStore((s) => s.isMuted);
  const likedIds = useUiStore((s) => s.likedIds);

  const setIslandState = useUiStore((s) => s.setIslandState);
  const openPanel = useUiStore((s) => s.openPanel);
  const setActivePanel = useUiStore((s) => s.setActivePanel);
  const setSearchFocused = useUiStore((s) => s.setSearchFocused);
  const togglePlay = useUiStore((s) => s.togglePlay);
  const nextPreviewTrack = useUiStore((s) => s.nextPreviewTrack);
  const prevPreviewTrack = useUiStore((s) => s.prevPreviewTrack);
  const setProgressPct = useUiStore((s) => s.setProgressPct);
  const setVolumePct = useUiStore((s) => s.setVolumePct);
  const toggleMuted = useUiStore((s) => s.toggleMuted);
  const toggleLikedCurrent = useUiStore((s) => s.toggleLikedCurrent);

  const track = getPreviewTrack(previewTrackIndex);
  const isLiked = Boolean(likedIds[track.id]);
  const dims = ISLAND_DIMENSIONS[islandState];

  const scheduleBoundsSync = useIslandBounds(pillRef, islandState, isSearchFocused);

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
      if (event.key === "Escape" && (islandState === "EXTENDED" || isSearchFocused)) {
        setSearchFocused(false);
        setIslandState("COMPACT");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [islandState, isSearchFocused, setIslandState, setSearchFocused]);

  // 10s idle-to-PEEK when paused in COMPACT state (FR-A01)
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
          dominantColor={track.dominantColor}
          accentColor={track.accentColor}
          borderRadius={dims.borderRadius}
          isPeek={islandState === "PEEK"}
        >
          {islandState === "PEEK" && <PeekView accentColor={track.dominantColor} />}

          {islandState === "COMPACT" && (
            <CompactView
              track={track}
              isPlaying={isPlaying}
              systemNotice={systemNotice}
              bandsRef={fftBandsRef}
              hasLiveSignalRef={hasLiveFftRef}
              onExpand={() => setIslandState("EXPANDED")}
            />
          )}

          {islandState === "EXPANDED" && (
            <ExpandedView
              track={track}
              isPlaying={isPlaying}
              progressPct={progressPct}
              volumePct={volumePct}
              isMuted={isMuted}
              isLiked={isLiked}
              ecoModeActive={ecoModeActive}
              bandsRef={fftBandsRef}
              hasLiveSignalRef={hasLiveFftRef}
              onTogglePlay={togglePlay}
              onPrev={prevPreviewTrack}
              onNext={nextPreviewTrack}
              onSeek={setProgressPct}
              onVolumeChange={setVolumePct}
              onToggleMute={toggleMuted}
              onToggleLike={toggleLikedCurrent}
              onOpenPanel={openPanel}
            />
          )}

          {islandState === "EXTENDED" && (
            <ExtendedView
              track={track}
              isPlaying={isPlaying}
              activePanel={activePanel}
              onSelectPanel={setActivePanel}
              onTogglePlay={togglePlay}
              onPrev={prevPreviewTrack}
              onNext={nextPreviewTrack}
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
