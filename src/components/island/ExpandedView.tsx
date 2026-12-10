import { useState, type RefObject } from "react";
import {
  Maximize2,
  MessageSquareQuote,
  Mic2,
  Music2,
  Pause,
  Play,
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
import { useWeatherStore, type IslandPanelTab, type ThemeMode } from "../../store";
import { wmoCodeToVisual } from "../../utils/weatherLogic";
import { FftVisualizer } from "../player/FftVisualizer";
import { SmoothProgressBar } from "./SmoothProgressBar";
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

/**
 * Refined 2-Column Split Music + Synced Lyrics / Zen Context Stage (`HOTFIX-3.5.2`).
 * - Rendered inside `DynamicIsland`'s single persistent open shell (`TopStatusHeader` + `BottomDockBar` never remount).
 * - Dedicated `48px` Visualizer Stage strictly inside the fixed `w-[50%]` left column (0% overlap over Lyrics or controls).
 * - Preserves `HOTFIX-3.4.1`: stationary far-left `MessageSquareQuote` Lyrics toggle never shifts horizontally.
 */
export function ExpandedView({
  media,
  primaryColor,
  secondaryColor,
  liveLyrics,
  syncedLyricsEnabled,
  visualizerEnabled,
  themeMode,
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

  const weatherReport = useWeatherStore((s) => s.report);
  const weatherCity = useWeatherStore((s) => s.location.name);
  const weatherVisual = weatherReport
    ? wmoCodeToVisual(weatherReport.weather_code)
    : null;

  const tooltipClass = `pointer-events-none absolute bottom-full left-1/2 z-40 mb-1.5 -translate-x-1/2 rounded-full border px-2 py-0.5 text-[9.5px] font-medium whitespace-nowrap shadow-md backdrop-blur-md ${
    isLight
      ? "border-black/10 bg-white/92 text-slate-900"
      : "border-white/14 bg-slate-950/90 text-white/92"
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

  const transportControls = (
    <div className="flex items-center justify-between gap-0.5">
      {/* Fixed Left-Side Anchor: Lyrics ON/OFF Toggle + Shuffle */}
      <div className="flex items-center gap-0.5">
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
            className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all duration-150 active:scale-90 ${
              syncedLyricsEnabled
                ? isLight
                  ? "bg-slate-900 text-white shadow-[0_2px_10px_rgba(15,23,42,0.22)]"
                  : "bg-white text-[#08080A] shadow-[0_2px_10px_rgba(255,255,255,0.22)]"
                : isLight
                  ? "bg-slate-900/[0.07] text-slate-600 hover:bg-slate-900/[0.12] hover:text-slate-900"
                  : "bg-white/[0.06] text-white/45 hover:bg-white/12 hover:text-white/85"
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

        {/* Shuffle */}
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
            className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors disabled:cursor-default disabled:opacity-30 ${
              isLight ? "hover:bg-slate-900/[0.08]" : "hover:bg-white/15"
            } ${
              isShuffleActive && canShuffle
                ? isLight
                  ? "text-sky-600"
                  : "text-sky-300"
                : isLight
                  ? "text-slate-600"
                  : "text-white/60"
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

      {/* Center Transport Cluster: Prev · -10s · Play/Pause · +10s · Next */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={onPrev}
          disabled={!canPrev}
          aria-label="Previous track"
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-90 disabled:cursor-default disabled:opacity-30 ${
            isLight
              ? "text-slate-800 hover:bg-slate-900/[0.08]"
              : "text-white/90 hover:bg-white/15"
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
            className={`relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-90 disabled:cursor-default disabled:opacity-30 ${
              isLight
                ? "text-slate-700 hover:bg-slate-900/[0.08] hover:text-slate-950"
                : "text-white/75 hover:bg-white/15 hover:text-white"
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
          className={`island-play-btn mx-0.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 hover:scale-105 active:scale-90 disabled:cursor-default disabled:opacity-35 disabled:hover:scale-100 ${
            isLight
              ? "bg-slate-900 text-white shadow-[0_4px_14px_rgba(15,23,42,0.22)]"
              : "bg-white text-slate-950 shadow-[0_4px_14px_rgba(255,255,255,0.28)]"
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
            className={`relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-90 disabled:cursor-default disabled:opacity-30 ${
              isLight
                ? "text-slate-700 hover:bg-slate-900/[0.08] hover:text-slate-950"
                : "text-white/75 hover:bg-white/15 hover:text-white"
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
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-all active:scale-90 disabled:cursor-default disabled:opacity-30 ${
            isLight
              ? "text-slate-800 hover:bg-slate-900/[0.08]"
              : "text-white/90 hover:bg-white/15"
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
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors disabled:cursor-default disabled:opacity-30 ${
            isLight ? "hover:bg-slate-900/[0.08]" : "hover:bg-white/15"
          } ${
            normalizedRepeat !== "off"
              ? isLight
                ? "text-sky-600"
                : "text-sky-300"
              : isLight
                ? "text-slate-600"
                : "text-white/60"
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
    <div className="flex h-full w-full items-stretch gap-3.5 px-4 py-3.5">
      {/* Left Column: 50% when Lyrics ON, expands smoothly to 100% when Lyrics OFF (keeping bottom-left Lyrics toggle stationary at exact same (x,y)) */}
      <div
        className={`relative flex min-w-0 flex-col justify-between ${
          syncedLyricsEnabled ? "w-[50%] shrink-0 pr-0.5" : "w-full"
        }`}
      >
        {/* Hero Vinyl (`96px`) + Crisp Track Metadata + Classic Subtle 5-Bar FFT Indicator */}
        <div className="flex items-start gap-3.5 pt-1">
          <VinylArtwork
            size="hero"
            artworkUrl={media.artwork_data_url}
            title={hasTrack ? media.title : "No Media Playing"}
            dominantColor={primaryColor}
            artGradient={artGradient}
            isPlaying={isPlaying}
            isBuffering={false}
          />
          <div className="flex min-w-0 flex-1 flex-col pt-0.5">
            <div className="flex items-start justify-between gap-2">
              <div
                key={media.track_key || "idle-media"}
                className="track-meta-enter min-w-0 flex-1"
              >
                <h2
                  className={`line-clamp-2 text-[15px] leading-snug font-semibold tracking-tight ${
                    isLight ? "text-slate-900" : "text-white"
                  }`}
                >
                  {hasTrack ? media.title : "No media playing"}
                </h2>
              </div>

              {visualizerEnabled && isPlaying && (
                <div className="shrink-0 pt-1 opacity-90">
                  <FftVisualizer
                    variant="compact"
                    colorHex={primaryColor}
                    secondaryColorHex={secondaryColor}
                    isPlaying={isPlaying}
                    bandsRef={bandsRef}
                    hasLiveSignalRef={hasLiveSignalRef}
                  />
                </div>
              )}
            </div>

            <p
              className={`mt-1.5 truncate text-[12.5px] font-medium ${
                isLight ? "text-slate-600" : "text-slate-200/82"
              }`}
            >
              {hasTrack
                ? media.artist || media.source_name
                : "Spotify · YouTube · SoundCloud"}
            </p>
            {hasTrack && media.album && (
              <p
                className={`mt-0.5 truncate text-[11px] ${
                  isLight ? "text-slate-500" : "text-white/48"
                }`}
              >
                {media.album}
              </p>
            )}
          </div>
        </div>

        {/* Compact Weather Micro-Strip positioned cleanly below Vinyl Artwork & above Progress Bar */}
        {weatherReport && weatherVisual && (
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => onSelectTab("WEATHER")}
              aria-label={`Open Weather: ${Math.round(weatherReport.temp_c)}° ${weatherVisual.label} in ${weatherCity}`}
              className={`inline-flex max-w-full cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                isLight
                  ? "border-slate-900/[0.09] bg-slate-900/[0.045] text-slate-800 hover:bg-slate-900/[0.08]"
                  : "border-white/[0.08] bg-white/[0.05] text-white/82 hover:bg-white/[0.10]"
              }`}
            >
              <span aria-hidden="true" className="text-[12px] leading-none">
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
                {weatherVisual.label}
              </span>
              <span
                aria-hidden="true"
                className={isLight ? "text-slate-400" : "text-white/30"}
              >
                ·
              </span>
              <span
                className={`truncate ${
                  isLight ? "text-slate-600" : "text-white/65"
                }`}
              >
                {weatherCity}
              </span>
            </button>
          </div>
        )}

        {/* Bottom Progress Bar + Stationary Transport Row */}
        <div className="flex flex-col gap-2.5">
          <SmoothProgressBar
            trackId={media.track_key || null}
            positionMs={media.position_ms}
            durationMs={media.duration_ms}
            status={isPlaying ? "PLAYING" : hasTrack ? "PAUSED" : "STOPPED"}
            accentColor={primaryColor}
            secondaryColor={secondaryColor}
            showRemaining
            disabled={!canSeek}
            onSeekMs={onSeekMs}
          />

          {transportControls}
        </div>
      </div>

      {/* Right Column: Strictly Lyrics Only (hidden cleanly when syncedLyricsEnabled === false) */}
      {syncedLyricsEnabled && (
        <>
          <div
            aria-hidden="true"
            className={`my-1.5 w-[1px] shrink-0 bg-gradient-to-b from-transparent to-transparent ${
              isLight ? "via-slate-900/12" : "via-white/12"
            }`}
          />

          <div className="relative flex min-w-0 flex-1 flex-col justify-center overflow-hidden pl-0.5">
            {hasTrack && liveLyrics.hasLyrics && !liveLyrics.isInstrumental && (
              <button
                type="button"
                onClick={() => onSelectTab("LYRICS")}
                aria-label="Open Full Synced Lyrics"
                className={`absolute top-0 right-0 z-20 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors ${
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
                    isLight ? "text-slate-500" : "text-white/45"
                  }`}
                  strokeWidth={1.7}
                />
                <p
                  className={`text-[11px] ${
                    isLight ? "text-slate-600" : "text-white/55"
                  }`}
                >
                  Syncing lyrics...
                </p>
              </div>
            ) : liveLyrics.hasLyrics &&
              liveLyrics.isSynced &&
              liveLyrics.activeLine &&
              !liveLyrics.isInstrumental ? (
              <div
                className="flex flex-col justify-center gap-2.5 py-2 pr-4"
                style={{
                  maskImage:
                    "linear-gradient(180deg, transparent 0%, black 18%, black 82%, transparent 100%)",
                  WebkitMaskImage:
                    "linear-gradient(180deg, transparent 0%, black 18%, black 82%, transparent 100%)",
                }}
              >
                <p
                  className={`line-clamp-1 text-[11px] font-medium transition-all duration-300 ${
                    isLight ? "text-slate-400/75" : "text-white/26"
                  }`}
                >
                  {liveLyrics.prev2Line ?? "\u00A0"}
                </p>
                <p
                  className={`line-clamp-1 text-[12px] font-medium transition-all duration-300 ${
                    isLight ? "text-slate-500" : "text-white/44"
                  }`}
                >
                  {liveLyrics.prevLine ?? "\u00A0"}
                </p>
                <p
                  key={liveLyrics.activeLine}
                  style={
                    isLight
                      ? undefined
                      : { textShadow: `0 0 18px ${primaryColor}70` }
                  }
                  className={`dock-panel-enter line-clamp-2 text-[15px] leading-snug font-bold tracking-tight ${
                    isLight ? "text-slate-900" : "text-white"
                  }`}
                >
                  {liveLyrics.activeLine}
                </p>
                <p
                  className={`line-clamp-1 text-[12px] font-medium transition-all duration-300 ${
                    isLight ? "text-slate-500" : "text-white/48"
                  }`}
                >
                  {liveLyrics.nextLine ?? "\u00A0"}
                </p>
                <p
                  className={`line-clamp-1 text-[11px] font-medium transition-all duration-300 ${
                    isLight ? "text-slate-400/75" : "text-white/28"
                  }`}
                >
                  {liveLyrics.next2Line ?? "\u00A0"}
                </p>
              </div>
            ) : liveLyrics.hasLyrics &&
              !liveLyrics.isSynced &&
              liveLyrics.plainLines.length > 0 &&
              !liveLyrics.isInstrumental ? (
              <div className="flex h-full min-h-0 flex-col gap-1.5 pt-1 pr-4">
                <div className="flex items-center">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[9px] font-medium ${
                      isLight
                        ? "border-slate-900/12 bg-slate-900/[0.06] text-slate-600"
                        : "border-white/12 bg-white/[0.06] text-white/60"
                    }`}
                  >
                    Unsynced
                  </span>
                </div>
                <div className="no-scrollbar flex-1 space-y-1.5 overflow-y-auto pr-1 pb-2">
                  {liveLyrics.plainLines.map((line, idx) => (
                    <p
                      key={`${idx}-${line.slice(0, 16)}`}
                      className={`text-[12px] leading-relaxed font-medium ${
                        isLight ? "text-slate-800" : "text-white/84"
                      }`}
                    >
                      {line}
                    </p>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 px-4 text-center">
                <Music2
                  className={`h-4 w-4 ${
                    isLight ? "text-slate-400" : "text-white/30"
                  }`}
                  strokeWidth={1.7}
                />
                <p
                  className={`text-[11.5px] font-medium ${
                    isLight ? "text-slate-500" : "text-white/45"
                  }`}
                >
                  {liveLyrics.isInstrumental
                    ? "Instrumental"
                    : "No synced lyrics available"}
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
