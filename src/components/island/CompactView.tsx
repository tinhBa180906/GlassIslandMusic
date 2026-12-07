import type { RefObject } from "react";
import type { PetTelemetryState } from "../../hooks/usePetTelemetry";
import type { ThemeMode } from "../../store";
import type { UnifiedTrack } from "../../types";
import { FftVisualizer } from "../player/FftVisualizer";
import { SourceBadge } from "../player/SourceBadge";
import { IdlePetFace } from "./IdlePetFace";
import { NotchCompanionFace } from "./NotchCompanion";
import { ScrollingLyricText } from "./ScrollingLyricText";
import { VinylArtwork } from "./VinylArtwork";

export interface CompactLiveTimerBadge {
  kind: "COUNTDOWN" | "STOPWATCH";
  label: string;
}

interface CompactViewProps {
  track: UnifiedTrack | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  primaryColor: string;
  secondaryColor: string;
  clockTime: string;
  weatherBadge?: string | null;
  petEnabled?: boolean;
  isPetIdleMode?: boolean;
  isTucked?: boolean;
  petTelemetry?: PetTelemetryState;
  isHovered?: boolean;
  themeMode?: ThemeMode;
  liveLyricLine: string | null;
  liveLyricDurationMs?: number | null;
  liveTimerBadge?: CompactLiveTimerBadge | null;
  systemNotice: string | null;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
  onExpand: () => void;
  onOpenTimer?: () => void;
}

export function CompactView({
  track,
  isPlaying,
  isBuffering = false,
  primaryColor,
  secondaryColor,
  clockTime,
  weatherBadge = null,
  petEnabled = true,
  isPetIdleMode = false,
  isTucked = false,
  petTelemetry = {
    normX: 0,
    normY: 0,
    distance: 1,
    idleMs: 0,
    cursorActive: false,
  },
  isHovered = false,
  themeMode = "dark",
  liveLyricLine,
  liveLyricDurationMs = null,
  liveTimerBadge = null,
  systemNotice,
  bandsRef,
  hasLiveSignalRef,
  onExpand,
  onOpenTimer,
}: CompactViewProps) {
  const artGradient = `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`;
  const showingLyricTicker = Boolean(liveLyricLine && isPlaying && !systemNotice);

  // Smart Auto-Tuck Micro-Notch (132x10px flush hardware status tab)
  if (isTucked) {
    return (
      <div
        onClick={onExpand}
        className="flex h-full w-full cursor-pointer items-center justify-center"
      >
        <span
          aria-hidden="true"
          style={{
            backgroundColor: isPlaying
              ? primaryColor
              : themeMode === "light"
                ? "rgba(15, 23, 42, 0.36)"
                : "rgba(241, 245, 249, 0.42)",
            boxShadow: isPlaying ? `0 0 8px ${primaryColor}AA` : undefined,
          }}
          className={`h-[3px] w-[36px] rounded-full transition-colors duration-300 ${
            isPlaying ? "animate-pulse" : ""
          }`}
        />
      </div>
    );
  }

  // Paused-Mode Cute Minimalist Pet Face (clean, uncluttered pill with cursor gaze)
  if (isPetIdleMode) {
    return (
      <div
        onClick={onExpand}
        className="flex h-full w-full cursor-pointer items-center justify-center px-3"
      >
        <IdlePetFace
          primaryColor={primaryColor}
          secondaryColor={secondaryColor}
          themeMode={themeMode}
          telemetry={petTelemetry}
        />
      </div>
    );
  }

  return (
    <div
      onClick={onExpand}
      className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
    >
      {/* Left: Spinning Mini Vinyl + Provider Dot + Live Lyric Ticker or Clock/Title */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <VinylArtwork
          size="compact"
          artworkUrl={track?.artwork_url}
          title={track?.title ?? "GlassIsland Music"}
          dominantColor={primaryColor}
          artGradient={artGradient}
          isPlaying={isPlaying}
          isBuffering={isBuffering}
        />
        {track && <SourceBadge provider={track.provider} variant="dot" />}

        {showingLyricTicker && liveLyricLine ? (
          <ScrollingLyricText
            text={liveLyricLine}
            lineDurationMs={liveLyricDurationMs}
            className="text-[11px] font-medium tracking-tight text-white"
          />
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums text-white/75">
              {clockTime}
            </span>
            {weatherBadge && (
              <span className="shrink-0 font-mono text-[10px] font-medium tabular-nums text-white/80">
                {weatherBadge}
              </span>
            )}
            <span className="text-white/30">·</span>
            <span
              key={track?.track_id ?? "idle"}
              className="track-meta-enter truncate text-[11px] font-medium tracking-tight text-white/95"
            >
              {systemNotice ?? track?.title ?? "GlassIsland Music"}
            </span>
          </div>
        )}
      </div>

      {/* Right: Optional Notch Pet + Live Background Timer Pill + 5-bar FFT visualizer */}
      <div className="flex shrink-0 items-center gap-1.5">
        {petEnabled && !liveTimerBadge && (
          <NotchCompanionFace
            isPlaying={isPlaying}
            isHovered={isHovered}
            accentColor={primaryColor}
            themeMode={themeMode}
          />
        )}
        {liveTimerBadge && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTimer?.();
            }}
            title={
              liveTimerBadge.kind === "COUNTDOWN"
                ? "Open Countdown Timer"
                : "Open Stopwatch"
            }
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-white/15 bg-white/12 px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-white transition-colors hover:bg-white/22"
          >
            <span aria-hidden="true">
              {liveTimerBadge.kind === "COUNTDOWN" ? "⏳" : "⏱"}
            </span>
            <span>{liveTimerBadge.label}</span>
          </button>
        )}
        <FftVisualizer
          variant="compact"
          colorHex={primaryColor}
          secondaryColorHex={secondaryColor}
          isPlaying={isPlaying}
          bandsRef={bandsRef}
          hasLiveSignalRef={hasLiveSignalRef}
        />
      </div>
    </div>
  );
}
