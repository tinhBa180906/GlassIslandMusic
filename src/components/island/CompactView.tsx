import type { RefObject } from "react";
import type { PetTelemetryState } from "../../hooks/usePetTelemetry";
import type { SystemMediaState } from "../../ipc";
import type { ActiveNotchHud, ThemeMode } from "../../store";
import { getSourceAccentColor } from "../../utils/mediaSyncLogic";
import { FftVisualizer } from "../player/FftVisualizer";
import { ActionNotchHud } from "./ActionNotchHud";
import { IdlePetFace } from "./IdlePetFace";
import { MiniPetEmblem } from "./MiniPetEmblem";
import { ScrollingLyricText } from "./ScrollingLyricText";
import { VinylArtwork } from "./VinylArtwork";

export interface CompactLiveTimerBadge {
  kind: "COUNTDOWN" | "STOPWATCH";
  label: string;
}

interface CompactViewProps {
  media: SystemMediaState;
  isPlaying: boolean;
  visualizerEnabled?: boolean;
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
  activeHud?: ActiveNotchHud | null;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
  onExpand: () => void;
  onOpenTimer?: () => void;
  onOpenNotifications?: () => void;
}

export function CompactView({
  media,
  isPlaying,
  visualizerEnabled = true,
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
  activeHud = null,
  bandsRef,
  hasLiveSignalRef,
  onExpand,
  onOpenTimer,
  onOpenNotifications,
}: CompactViewProps) {
  const artGradient = `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`;
  const hasTrack = media.has_active_session && Boolean(media.title.trim());
  const sourceColor = getSourceAccentColor(media.source_name);
  const showingLyricTicker = Boolean(
    liveLyricLine && isPlaying && !systemNotice,
  );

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

  // Action-Tailored Contextual Micro-HUD (Volume/Brightness Circular Ring, Notifications, Copy, etc.)
  if (activeHud) {
    return (
      <ActionNotchHud
        hud={activeHud}
        onExpand={onExpand}
        onOpenNotifications={onOpenNotifications}
      />
    );
  }

  // Paused-Mode Cute Minimalist Pet Face (cursor eye-tracking!)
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

  // Minimal Clock + Weather pill when paused & pet disabled
  if (!isPlaying && !systemNotice && !liveTimerBadge) {
    return (
      <div
        onClick={onExpand}
        className="flex h-full w-full cursor-pointer items-center justify-center gap-2 px-3"
      >
        <span className="font-mono text-[11px] font-semibold tabular-nums text-white/90">
          {clockTime}
        </span>
        {weatherBadge && (
          <>
            <span className="text-white/30">·</span>
            <span className="font-mono text-[10.5px] font-medium tabular-nums text-white/80">
              {weatherBadge}
            </span>
          </>
        )}
      </div>
    );
  }

  return (
    <div
      onClick={onExpand}
      className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
    >
      {/* Left: Spinning Mini Vinyl + Source App Dot + Live Lyric Ticker or Track Title · Artist */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <VinylArtwork
          size="compact"
          artworkUrl={media.artwork_data_url}
          title={hasTrack ? media.title : "GlassIsland"}
          dominantColor={primaryColor}
          artGradient={artGradient}
          isPlaying={isPlaying}
          isBuffering={false}
        />
        {hasTrack && (
          <span
            aria-hidden="true"
            title={media.source_name}
            style={{ backgroundColor: sourceColor }}
            className="h-1.5 w-1.5 shrink-0 rounded-full"
          />
        )}

        {showingLyricTicker && liveLyricLine ? (
          <ScrollingLyricText
            text={liveLyricLine}
            lineDurationMs={liveLyricDurationMs}
            className="text-[11px] font-medium tracking-tight text-white"
          />
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {systemNotice ? (
              <span className="truncate text-[11px] font-medium tracking-tight text-white/95">
                {systemNotice}
              </span>
            ) : hasTrack ? (
              <span
                key={media.track_key || "idle"}
                className="track-meta-enter truncate text-[11px] font-medium tracking-tight text-white/95"
              >
                {media.title}
                {media.artist ? (
                  <span className="text-white/60"> · {media.artist}</span>
                ) : null}
              </span>
            ) : (
              <>
                <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums text-white/80">
                  {clockTime}
                </span>
                {weatherBadge && (
                  <span className="shrink-0 font-mono text-[10px] font-medium tabular-nums text-white/80">
                    {weatherBadge}
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Right: Minimalist Pet Emblem + Live Background Timer Pill + 5-bar FFT visualizer */}
      <div className="flex shrink-0 items-center gap-1.5">
        {petEnabled && !liveTimerBadge && (
          <MiniPetEmblem
            primaryColor={primaryColor}
            secondaryColor={secondaryColor}
            themeMode={themeMode}
            active={isPlaying || isHovered}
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
        {visualizerEnabled && (
          <FftVisualizer
            variant="compact"
            colorHex={primaryColor}
            secondaryColorHex={secondaryColor}
            isPlaying={isPlaying}
            bandsRef={bandsRef}
            hasLiveSignalRef={hasLiveSignalRef}
          />
        )}
      </div>
    </div>
  );
}
