import { useState, type CSSProperties, type RefObject } from "react";
import {
  Maximize2,
  MessageSquareQuote,
  Mic2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
} from "lucide-react";
import type { LiveLyricsState } from "../../hooks/useLiveLyrics";
import type { SystemMediaState } from "../../ipc";
import {
  useWeatherStore,
  type IslandPanelTab,
  type ThemeMode,
} from "../../store";
import type { MusicScrubberStyle } from "../../utils/musicScrubberLogic";
import type { SurfaceStyle } from "../../utils/themeSurfaceLogic";
import { wmoCodeToVisual } from "../../utils/weatherLogic";
import { MusicScrubber } from "../panels/MusicScrubber";
import { FftVisualizer } from "../player/FftVisualizer";
import { VinylArtwork } from "./VinylArtwork";

interface ExpandedViewProps {
  media: SystemMediaState;
  primaryColor: string;
  secondaryColor: string;
  clock?: { time: string; dateShort: string };
  liveLyrics: LiveLyricsState;
  syncedLyricsEnabled: boolean;
  visualizerEnabled: boolean;
  themeMode: ThemeMode;
  surfaceStyle: SurfaceStyle;
  musicScrubberStyle: MusicScrubberStyle;
  onCycleMusicScrubberStyle: () => void;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
  onToggleSyncedLyrics: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekMs: (positionMs: number) => void;
  onSeekRelativeMs: (deltaMs: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSelectTab: (panel: IslandPanelTab) => void;
}

// 24 symmetrical acoustic bar weights (edges soft, center harmonic crest)
const SPECTRUM_BAR_CONFIG = Array.from({ length: 24 }, (_, idx) => {
  const norm = idx / 23;
  const bell = Math.sin(Math.PI * norm);
  const harmonic = 0.28 + 0.72 * Math.pow(bell, 1.15);
  const maxHeightPx = Math.round(14 + harmonic * 44);
  const durationMs = 820 + ((idx * 137) % 520);
  const delayMs = -((idx * 113) % 900);
  return { maxHeightPx, durationMs, delayMs };
});

/**
 * Elevated Studio-Grade Expanded Music Stage (`FEAT-4.1.0`):
 * - Hero Vinyl with subtle play/pause scale + harmoniously integrated weather chip.
 * - Multi-style `<MusicScrubber />` (`liquid_wave` / `waveform` / `minimal`) + floating `MM:SS` preview.
 * - Tactile frosted transport control deck preserving `HOTFIX-3.4.1` stationary far-left Lyrics toggle.
 * - Right optical stage with 5-line vertical-masked synced lyrics OR 24-bar GPU Harmonic Crystal Spectrum fallback.
 */
export function ExpandedView({
  media,
  primaryColor,
  secondaryColor,
  liveLyrics,
  syncedLyricsEnabled,
  visualizerEnabled,
  themeMode,
  surfaceStyle,
  musicScrubberStyle,
  onCycleMusicScrubberStyle,
  bandsRef,
  hasLiveSignalRef,
  onToggleSyncedLyrics,
  onTogglePlay,
  onPrev,
  onNext,
  onSeekMs,
  onSeekRelativeMs,
  onToggleShuffle,
  onCycleRepeat,
  onSelectTab,
}: ExpandedViewProps) {
  const artGradient = `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`;
  const hasTrack = media.has_active_session && Boolean(media.title.trim());
  const isPlaying = hasTrack && media.is_playing;
  const normalizedRepeat = media.repeat_mode.toLowerCase();
  const isShuffleActive = media.is_shuffle_active ?? media.shuffle_active;
  const canSeek = hasTrack && media.can_seek;
  const canPrev = hasTrack && media.can_prev;
  const canNext = hasTrack && media.can_next;
  const canShuffle = hasTrack && media.can_shuffle;

  const [hoveredControl, setHoveredControl] = useState<string | null>(null);
  const isLight = themeMode === "light";
  const isPureLiquid = surfaceStyle === "liquid" && !isLight;

  const weatherReport = useWeatherStore((s) => s.report);
  const weatherCity = useWeatherStore((s) => s.location.name);
  const weatherVisual = weatherReport
    ? wmoCodeToVisual(weatherReport.weather_code)
    : null;

  const tooltipClass = `pointer-events-none absolute bottom-full left-1/2 z-40 mb-1.5 -translate-x-1/2 rounded-full border px-2 py-0.5 text-[9.5px] font-medium whitespace-nowrap shadow-md backdrop-blur-md ${
    isLight
      ? "border-black/10 bg-white/95 text-slate-900"
      : "border-white/14 bg-slate-950/92 text-white/92"
  }`;

  const repeatLabel =
    normalizedRepeat === "one"
      ? "Repeat Track"
      : normalizedRepeat === "all"
        ? "Repeat All"
        : "Repeat Off";

  const shuffleLabel =
    hasTrack && !canShuffle
      ? "Not supported by this app"
      : isShuffleActive
        ? "Shuffle On"
        : "Shuffle Off";

  const leftStageSurfaceClass = isLight
    ? "border-slate-900/[0.07] bg-white/45"
    : isPureLiquid
      ? "border-white/[0.12] bg-black/26"
      : "border-white/[0.08] bg-black/22";

  const rightStageSurfaceClass = isLight
    ? "border-slate-900/[0.07] bg-white/45"
    : isPureLiquid
      ? "border-white/[0.12] bg-black/26"
      : "border-white/[0.08] bg-black/22";

  const controlDeckSurfaceClass = isLight
    ? "border-slate-900/[0.08] bg-white/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]"
    : isPureLiquid
      ? "border-white/[0.13] bg-black/28 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
      : "border-white/[0.09] bg-white/[0.045] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]";

  const spectrumBarFill = isLight
    ? "linear-gradient(180deg, #4F6AF5 0%, #1E293B 100%)"
    : isPureLiquid
      ? "linear-gradient(180deg, rgba(255,255,255,0.92) 0%, rgba(226,232,240,0.28) 100%)"
      : `linear-gradient(180deg, ${secondaryColor} 0%, ${primaryColor} 100%)`;

  const transportControls = (
    <div className="flex items-center justify-between gap-1.5">
      {/* Stationary Far-Left Anchor: Luminous Glass Lyrics Toggle + Shuffle */}
      <div className="flex items-center gap-1">
        <div
          className="relative"
          onPointerEnter={() => setHoveredControl("lyrics")}
          onPointerLeave={() =>
            setHoveredControl((p) => (p === "lyrics" ? null : p))
          }
        >
          <button
            type="button"
            onClick={onToggleSyncedLyrics}
            aria-pressed={syncedLyricsEnabled}
            aria-label={syncedLyricsEnabled ? "Hide Lyrics" : "Show Lyrics"}
            className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border transition-all duration-150 active:scale-95 ${
              syncedLyricsEnabled
                ? isLight
                  ? "border-[#4F6AF5]/35 bg-[#4F6AF5]/15 text-[#3B52D9] shadow-[0_0_8px_rgba(79,106,245,0.18)]"
                  : "border-white/30 bg-white/[0.18] text-white shadow-[0_0_10px_rgba(255,255,255,0.16)]"
                : isLight
                  ? "border-transparent bg-slate-900/[0.06] text-slate-600 hover:bg-slate-900/[0.12] hover:text-slate-900"
                  : "border-transparent bg-white/[0.06] text-white/50 hover:bg-white/14 hover:text-white/90"
            }`}
          >
            <MessageSquareQuote className="h-3 w-3" strokeWidth={2} />
          </button>
          {hoveredControl === "lyrics" && (
            <span role="tooltip" className={tooltipClass}>
              {syncedLyricsEnabled ? "Hide Lyrics" : "Show Lyrics"}
            </span>
          )}
        </div>

        <div
          className="relative"
          onPointerEnter={() => setHoveredControl("shuffle")}
          onPointerLeave={() =>
            setHoveredControl((p) => (p === "shuffle" ? null : p))
          }
        >
          <button
            type="button"
            onClick={onToggleShuffle}
            disabled={!canShuffle}
            aria-label={shuffleLabel}
            className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-95 disabled:cursor-default disabled:opacity-30 ${
              isLight ? "hover:bg-slate-900/[0.08]" : "hover:bg-white/14"
            } ${
              isShuffleActive && canShuffle
                ? isLight
                  ? "text-sky-600"
                  : "text-sky-300"
                : isLight
                  ? "text-slate-600"
                  : "text-white/62"
            }`}
          >
            <Shuffle className="h-3 w-3" strokeWidth={1.85} />
          </button>
          {hoveredControl === "shuffle" && hasTrack && (
            <span role="tooltip" className={tooltipClass}>
              {shuffleLabel}
            </span>
          )}
        </div>
      </div>

      {/* Tactile Inner Frosted Transport Capsule: Prev · -10s · Play/Pause · +10s · Next */}
      <div
        className={`flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 backdrop-blur-md ${controlDeckSurfaceClass}`}
      >
        <button
          type="button"
          onClick={onPrev}
          disabled={!canPrev}
          aria-label="Previous track"
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-95 disabled:cursor-default disabled:opacity-30 ${
            isLight
              ? "text-slate-800 hover:bg-slate-900/[0.08]"
              : "text-white/90 hover:bg-white/14"
          }`}
        >
          <SkipBack className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
        </button>

        <div
          className="relative"
          onPointerEnter={() => setHoveredControl("back10")}
          onPointerLeave={() =>
            setHoveredControl((p) => (p === "back10" ? null : p))
          }
        >
          <button
            type="button"
            onClick={() => onSeekRelativeMs(-10_000)}
            disabled={!canSeek}
            aria-label="Back 10s"
            className={`relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-95 disabled:cursor-default disabled:opacity-30 ${
              isLight
                ? "text-slate-700 hover:bg-slate-900/[0.08] hover:text-slate-950"
                : "text-white/78 hover:bg-white/14 hover:text-white"
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.8} />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute text-[6.5px] font-bold leading-none"
            >
              10
            </span>
          </button>
          {hoveredControl === "back10" && canSeek && (
            <span role="tooltip" className={tooltipClass}>
              Back 10s
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onTogglePlay}
          disabled={!hasTrack}
          aria-label={isPlaying ? "Pause" : "Play"}
          className={`island-play-btn mx-0.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 hover:scale-105 active:scale-95 disabled:cursor-default disabled:opacity-35 disabled:hover:scale-100 ${
            isLight
              ? "bg-slate-900 text-white shadow-[0_4px_14px_rgba(15,23,42,0.24),inset_0_1px_0_rgba(255,255,255,0.2)]"
              : "bg-white text-slate-950 shadow-[0_4px_14px_rgba(255,255,255,0.28),inset_0_1px_0_rgba(255,255,255,0.9)]"
          }`}
        >
          {isPlaying ? (
            <Pause className="h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
          ) : (
            <Play
              className="ml-0.5 h-3.5 w-3.5 fill-current"
              strokeWidth={1.8}
            />
          )}
        </button>

        <div
          className="relative"
          onPointerEnter={() => setHoveredControl("fwd10")}
          onPointerLeave={() =>
            setHoveredControl((p) => (p === "fwd10" ? null : p))
          }
        >
          <button
            type="button"
            onClick={() => onSeekRelativeMs(10_000)}
            disabled={!canSeek}
            aria-label="Forward 10s"
            className={`relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-95 disabled:cursor-default disabled:opacity-30 ${
              isLight
                ? "text-slate-700 hover:bg-slate-900/[0.08] hover:text-slate-950"
                : "text-white/78 hover:bg-white/14 hover:text-white"
            }`}
          >
            <RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute text-[6.5px] font-bold leading-none"
            >
              10
            </span>
          </button>
          {hoveredControl === "fwd10" && canSeek && (
            <span role="tooltip" className={tooltipClass}>
              Forward 10s
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onNext}
          disabled={!canNext}
          aria-label="Next track"
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-95 disabled:cursor-default disabled:opacity-30 ${
            isLight
              ? "text-slate-800 hover:bg-slate-900/[0.08]"
              : "text-white/90 hover:bg-white/14"
          }`}
        >
          <SkipForward className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
        </button>
      </div>

      {/* Repeat */}
      <div
        className="relative"
        onPointerEnter={() => setHoveredControl("repeat")}
        onPointerLeave={() =>
          setHoveredControl((p) => (p === "repeat" ? null : p))
        }
      >
        <button
          type="button"
          onClick={onCycleRepeat}
          disabled={!hasTrack}
          aria-label={repeatLabel}
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-95 disabled:cursor-default disabled:opacity-30 ${
            isLight ? "hover:bg-slate-900/[0.08]" : "hover:bg-white/14"
          } ${
            normalizedRepeat !== "off"
              ? isLight
                ? "text-sky-600"
                : "text-sky-300"
              : isLight
                ? "text-slate-600"
                : "text-white/62"
          }`}
        >
          {normalizedRepeat === "one" ? (
            <Repeat1 className="h-3 w-3" strokeWidth={1.9} />
          ) : (
            <Repeat className="h-3 w-3" strokeWidth={1.85} />
          )}
        </button>
        {hoveredControl === "repeat" && hasTrack && (
          <span role="tooltip" className={tooltipClass}>
            {repeatLabel}
          </span>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex h-full w-full items-stretch gap-2.5 px-3.5 py-2.5">
      {/* Left Column: Optical Depth Music Stage aligned 1:1 with Right Card */}
      <div
        className={`relative my-0 flex min-w-0 flex-col justify-between rounded-2xl border px-3.5 py-3 backdrop-blur-md ${leftStageSurfaceClass} ${
          syncedLyricsEnabled ? "w-[51%] shrink-0" : "w-full"
        }`}
      >
        {/* Hero Vinyl (`96px`, subtle play/pause scale) + Single-Line Title + Harmonious Weather Chip */}
        <div className="flex items-center gap-3">
          <div
            className="shrink-0 transition-transform duration-300 ease-out"
            style={{ transform: isPlaying ? "scale(1)" : "scale(0.95)" }}
          >
            <div
              className={`rounded-full p-[1.5px] ${
                isLight
                  ? "ring-1 ring-slate-900/10"
                  : "ring-1 ring-white/[0.14]"
              }`}
            >
              <VinylArtwork
                size="hero"
                artworkUrl={media.artwork_data_url}
                title={hasTrack ? media.title : "No Media Playing"}
                dominantColor={primaryColor}
                artGradient={artGradient}
                isPlaying={isPlaying}
                isBuffering={false}
              />
            </div>
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between gap-2">
              <div
                key={media.track_key || "idle-media"}
                className="track-meta-enter min-w-0 flex-1"
              >
                <h2
                  title={hasTrack ? media.title : undefined}
                  className={`truncate text-[14.5px] leading-tight font-semibold tracking-tight ${
                    isLight ? "text-slate-900" : "text-white"
                  }`}
                >
                  {hasTrack ? media.title : "No media playing"}
                </h2>
              </div>

              {visualizerEnabled && isPlaying && (
                <div className="shrink-0 opacity-90">
                  <FftVisualizer
                    variant="compact"
                    colorHex={isPureLiquid ? "#FFFFFF" : primaryColor}
                    secondaryColorHex={
                      isPureLiquid ? "#CBD5E1" : secondaryColor
                    }
                    isPlaying={isPlaying}
                    bandsRef={bandsRef}
                    hasLiveSignalRef={hasLiveSignalRef}
                  />
                </div>
              )}
            </div>

            <p
              className={`mt-1 truncate text-[12px] font-medium ${
                isLight ? "text-slate-600" : "text-slate-200/82"
              }`}
            >
              {hasTrack
                ? media.artist || media.source_name
                : "Spotify · YouTube · SoundCloud"}
            </p>
            {hasTrack && media.album && (
              <p
                className={`mt-0.5 truncate text-[10.5px] ${
                  isLight ? "text-slate-500" : "text-white/48"
                }`}
              >
                {media.album}
              </p>
            )}

            {/* Harmonious Inline Weather Micro-Chip tucked inside the metadata column */}
            {weatherReport && weatherVisual && (
              <div className="mt-2 flex items-center">
                <button
                  type="button"
                  onClick={() => onSelectTab("WEATHER")}
                  aria-label={`Open Weather: ${Math.round(weatherReport.temp_c)}° ${weatherVisual.label} in ${weatherCity}`}
                  className={`inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-medium transition-colors ${
                    isLight
                      ? "border-slate-900/[0.08] bg-white/55 text-slate-800 hover:bg-white/80"
                      : "border-white/[0.10] bg-white/[0.06] text-white/80 hover:bg-white/[0.12]"
                  }`}
                >
                  <span aria-hidden="true" className="text-[11px] leading-none">
                    {weatherVisual.emoji}
                  </span>
                  <span className="font-mono font-semibold tabular-nums">
                    {Math.round(weatherReport.temp_c)}°
                  </span>
                  <span
                    className={`truncate ${
                      isLight ? "text-slate-600" : "text-white/60"
                    }`}
                  >
                    {weatherCity}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Scrubber + Tactile Transport Deck */}
        <div className="flex flex-col gap-2">
          <MusicScrubber
            trackId={media.track_key || null}
            trackSeed={`${media.title} ${media.artist}`.trim()}
            positionMs={media.position_ms}
            durationMs={media.duration_ms}
            isPlaying={isPlaying}
            style={musicScrubberStyle}
            onCycleStyle={onCycleMusicScrubberStyle}
            themeMode={themeMode}
            surfaceStyle={surfaceStyle}
            accentColor={primaryColor}
            secondaryColor={secondaryColor}
            disabled={!canSeek}
            onSeekMs={onSeekMs}
          />

          {transportControls}
        </div>
      </div>

      {/* Right Column: Optical Inner Stage — Synced Lyrics OR Harmonic Crystal Spectrum */}
      {syncedLyricsEnabled && (
        <div
          className={`relative my-0 flex min-w-0 flex-1 flex-col justify-center overflow-hidden rounded-2xl border px-3.5 py-3 backdrop-blur-md ${rightStageSurfaceClass}`}
        >
          {hasTrack && liveLyrics.hasLyrics && !liveLyrics.isInstrumental && (
            <button
              type="button"
              onClick={() => onSelectTab("LYRICS")}
              aria-label="Open Full Synced Lyrics"
              className={`absolute top-2 right-2 z-20 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors ${
                isLight
                  ? "text-slate-500 hover:bg-slate-900/[0.08] hover:text-slate-900"
                  : "text-white/45 hover:bg-white/15 hover:text-white"
              }`}
            >
              <Maximize2 className="h-2.5 w-2.5" strokeWidth={2} />
            </button>
          )}

          {liveLyrics.isLoading ? (
            <div className="flex flex-col items-center justify-center gap-1.5 text-center">
              <Mic2
                className={`h-4 w-4 animate-pulse ${
                  isLight ? "text-slate-500" : "text-white/50"
                }`}
                strokeWidth={1.7}
              />
              <p
                className={`text-[11px] font-medium ${
                  isLight ? "text-slate-600" : "text-white/60"
                }`}
              >
                Syncing lyrics...
              </p>
            </div>
          ) : liveLyrics.hasLyrics &&
            liveLyrics.activeLine &&
            !liveLyrics.isInstrumental ? (
            <div
              className="flex h-full flex-col justify-center gap-2 pr-3"
              style={{
                maskImage:
                  "linear-gradient(to bottom, transparent 0%, black 16%, black 84%, transparent 100%)",
                WebkitMaskImage:
                  "linear-gradient(to bottom, transparent 0%, black 16%, black 84%, transparent 100%)",
              }}
            >
              <p
                className={`line-clamp-1 text-[10.5px] font-medium transition-all duration-300 ${
                  isLight ? "text-slate-400/80" : "text-white/28"
                }`}
              >
                {liveLyrics.prev2Line ?? "\u00A0"}
              </p>
              <p
                className={`line-clamp-1 text-[12px] font-medium transition-all duration-300 ${
                  isLight ? "text-slate-500" : "text-white/48"
                }`}
              >
                {liveLyrics.prevLine ?? "\u00A0"}
              </p>
              <p
                key={liveLyrics.activeLine}
                style={
                  isLight || isPureLiquid
                    ? undefined
                    : { textShadow: `0 0 18px ${primaryColor}70` }
                }
                className={`dock-panel-enter line-clamp-2 text-[14.5px] leading-snug font-bold tracking-tight ${
                  isLight ? "text-slate-900" : "text-white"
                }`}
              >
                {liveLyrics.activeLine}
              </p>
              <p
                className={`line-clamp-1 text-[12px] font-medium transition-all duration-300 ${
                  isLight ? "text-slate-500" : "text-white/52"
                }`}
              >
                {liveLyrics.nextLine ?? "\u00A0"}
              </p>
              <p
                className={`line-clamp-1 text-[10.5px] font-medium transition-all duration-300 ${
                  isLight ? "text-slate-400/80" : "text-white/30"
                }`}
              >
                {liveLyrics.next2Line ?? "\u00A0"}
              </p>
            </div>
          ) : (
            /* Atmospheric Harmonic Crystal Spectrum Fallback (0% idle CPU when paused) */
            <div className="flex h-full flex-col items-center justify-between py-2">
              <div className="flex w-full items-center justify-between">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9.5px] font-medium ${
                    isLight
                      ? "border-slate-900/[0.08] bg-white/60 text-slate-600"
                      : "border-white/[0.10] bg-white/[0.06] text-white/65"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isPlaying
                        ? isLight
                          ? "bg-[#4F6AF5]"
                          : "bg-white"
                        : isLight
                          ? "bg-slate-400"
                          : "bg-white/35"
                    }`}
                  />
                  <span>
                    {liveLyrics.isInstrumental
                      ? "Instrumental · Spectrum"
                      : "Live Spectrum"}
                  </span>
                </span>

                {hasTrack && !liveLyrics.isInstrumental && (
                  <button
                    type="button"
                    onClick={liveLyrics.retry}
                    title="Retry synced lyrics lookup"
                    aria-label="Retry synced lyrics lookup"
                    className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors ${
                      isLight
                        ? "text-slate-500 hover:bg-slate-900/[0.08] hover:text-slate-900"
                        : "text-white/45 hover:bg-white/12 hover:text-white"
                    }`}
                  >
                    <RefreshCw className="h-2.5 w-2.5" strokeWidth={2} />
                  </button>
                )}
              </div>

              {/* 24 Symmetrical Crystal Frequency Bars + Subtle Optical Floor Reflection */}
              <div className="relative flex w-full flex-1 flex-col items-center justify-center px-1">
                <div
                  aria-hidden="true"
                  className="pointer-events-none flex h-[62px] w-full items-end justify-center gap-[3.5px]"
                >
                  {SPECTRUM_BAR_CONFIG.map((bar, idx) => (
                    <span
                      key={idx}
                      style={
                        {
                          height: `${bar.maxHeightPx}px`,
                          background: spectrumBarFill,
                          animationPlayState: isPlaying ? "running" : "paused",
                          transform: isPlaying ? undefined : "scaleY(0.14)",
                          opacity: isPlaying ? 0.92 : 0.38,
                          "--spec-dur": `${bar.durationMs}ms`,
                          "--spec-delay": `${bar.delayMs}ms`,
                        } as CSSProperties
                      }
                      className="music-spectrum-bar w-[3px] rounded-full transition-opacity duration-300"
                    />
                  ))}
                </div>
                <div
                  aria-hidden="true"
                  className={`pointer-events-none mt-1 h-[1px] w-[88%] rounded-full bg-gradient-to-r from-transparent to-transparent ${
                    isLight ? "via-slate-900/18" : "via-white/22"
                  }`}
                />
              </div>

              <p
                className={`text-[10px] font-medium ${
                  isLight ? "text-slate-500" : "text-white/45"
                }`}
              >
                {liveLyrics.isInstrumental
                  ? "Instrumental track"
                  : "No synced lyrics · Live Spectrum"}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
