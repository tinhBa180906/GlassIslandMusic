import { useState, type RefObject } from "react";
import {
  Maximize2,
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
import type { LiveClockSnapshot } from "../../hooks/useLiveClock";
import type { LiveLyricsState } from "../../hooks/useLiveLyrics";
import type { SystemMediaState } from "../../ipc";
import type { IslandPanelTab, ThemeMode } from "../../store";
import { FftVisualizer } from "../player/FftVisualizer";
import { BottomDockBar } from "./BottomDockBar";
import { SmoothProgressBar } from "./SmoothProgressBar";
import type { SplitActivityEvent } from "./splitPillLogic";
import { TopStatusHeader } from "./TopStatusHeader";
import { VinylArtwork } from "./VinylArtwork";

interface ExpandedViewProps {
  media: SystemMediaState;
  primaryColor: string;
  secondaryColor: string;
  clock: LiveClockSnapshot;
  liveLyrics: LiveLyricsState;
  syncedLyricsEnabled: boolean;
  visualizerEnabled: boolean;
  hasIncompleteTodos: boolean;
  hasRunningTimer: boolean;
  stagedFilesCount: number;
  themeMode: ThemeMode;
  petEnabled: boolean;
  splitActivity?: SplitActivityEvent | null;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
  onToggleThemeMode: () => void;
  onTogglePetEnabled: () => void;
  onToggleSyncedLyrics: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekMs: (positionMs: number) => void;
  onSeekRelativeMs: (deltaMs: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSelectTab: (panel: IslandPanelTab) => void;
  onDockRevealedChange?: (revealed: boolean) => void;
  onCollapse: () => void;
}

/**
 * Nusa-inspired 2-Column Split Music + 3-Line Synced Lyrics Hero View (`544x212`)
 * with consistent Top Status Header and frosted Bottom Icon Dock navigation rail.
 */
export function ExpandedView({
  media,
  primaryColor,
  secondaryColor,
  clock,
  liveLyrics,
  syncedLyricsEnabled,
  visualizerEnabled,
  hasIncompleteTodos,
  hasRunningTimer,
  stagedFilesCount,
  themeMode,
  petEnabled,
  splitActivity = null,
  bandsRef,
  hasLiveSignalRef,
  onToggleThemeMode,
  onTogglePetEnabled,
  onToggleSyncedLyrics,
  onTogglePlay,
  onPrev,
  onNext,
  onSeekMs,
  onSeekRelativeMs,
  onToggleShuffle,
  onCycleRepeat,
  onSelectTab,
  onDockRevealedChange,
  onCollapse,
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

  const [lyricsTooltipOpen, setLyricsTooltipOpen] = useState(false);
  const [hoveredControl, setHoveredControl] = useState<string | null>(null);
  const isLight = themeMode === "light";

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

  const lyricsToggleButton = (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={onToggleSyncedLyrics}
        onPointerEnter={() => setLyricsTooltipOpen(true)}
        onPointerLeave={() => setLyricsTooltipOpen(false)}
        onFocus={() => setLyricsTooltipOpen(true)}
        onBlur={() => setLyricsTooltipOpen(false)}
        aria-pressed={syncedLyricsEnabled}
        aria-label={syncedLyricsEnabled ? "Lyrics On" : "Lyrics Off"}
        style={
          syncedLyricsEnabled
            ? {
                borderColor: `${primaryColor}55`,
                backgroundColor: `${primaryColor}24`,
                boxShadow: `0 0 10px -2px ${primaryColor}55`,
              }
            : undefined
        }
        className={`flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-[9.5px] font-medium transition-all duration-150 active:scale-95 ${
          syncedLyricsEnabled
            ? "text-white"
            : "border-white/10 bg-white/[0.05] text-white/55 hover:border-white/20 hover:bg-white/[0.11] hover:text-white/90"
        }`}
      >
        <Mic2 className="h-3 w-3 shrink-0" strokeWidth={1.9} />
        {!syncedLyricsEnabled && <span>Lyrics</span>}
      </button>
      {lyricsTooltipOpen && (
        <span
          role="tooltip"
          className={`pointer-events-none absolute bottom-full left-1/2 z-40 mb-1.5 -translate-x-1/2 rounded-full border px-2 py-0.5 text-[9.5px] font-medium whitespace-nowrap shadow-md backdrop-blur-md ${
            isLight
              ? "border-black/10 bg-white/92 text-slate-900"
              : "border-white/14 bg-slate-950/90 text-white/92"
          }`}
        >
          {syncedLyricsEnabled ? "Lyrics On" : "Lyrics Off"}
        </span>
      )}
    </div>
  );

  const transportControls = (
    <div className="flex items-center justify-between gap-0.5">
      {/* Shuffle */}
      <div
        className="relative"
        onPointerEnter={() => setHoveredControl("shuffle")}
        onPointerLeave={() => setHoveredControl((p) => (p === "shuffle" ? null : p))}
      >
        <button
          type="button"
          onClick={onToggleShuffle}
          disabled={!canShuffle}
          aria-label={shuffleLabel}
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 disabled:cursor-default disabled:opacity-30 ${
            isShuffleActive && canShuffle ? "text-sky-300" : "text-white/60"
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

      {/* Center Transport Cluster: Prev · -10s · Play/Pause · +10s · Next */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={onPrev}
          disabled={!canPrev}
          aria-label="Previous track"
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/90 transition-all hover:bg-white/15 active:scale-90 disabled:cursor-default disabled:opacity-30"
        >
          <SkipBack className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
        </button>

        <div
          className="relative"
          onPointerEnter={() => setHoveredControl("back10")}
          onPointerLeave={() => setHoveredControl((p) => (p === "back10" ? null : p))}
        >
          <button
            type="button"
            onClick={() => onSeekRelativeMs(-10_000)}
            disabled={!canSeek}
            aria-label="Back 10s"
            className="relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/15 hover:text-white active:scale-90 disabled:cursor-default disabled:opacity-30"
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
          className="island-play-btn mx-0.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white text-slate-950 shadow-[0_4px_14px_rgba(255,255,255,0.28)] transition-transform duration-150 hover:scale-105 active:scale-90 disabled:cursor-default disabled:opacity-35 disabled:hover:scale-100"
        >
          {isPlaying ? (
            <Pause className="h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
          ) : (
            <Play className="ml-0.5 h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
          )}
        </button>

        <div
          className="relative"
          onPointerEnter={() => setHoveredControl("fwd10")}
          onPointerLeave={() => setHoveredControl((p) => (p === "fwd10" ? null : p))}
        >
          <button
            type="button"
            onClick={() => onSeekRelativeMs(10_000)}
            disabled={!canSeek}
            aria-label="Forward 10s"
            className="relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/15 hover:text-white active:scale-90 disabled:cursor-default disabled:opacity-30"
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
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/90 transition-all hover:bg-white/15 active:scale-90 disabled:cursor-default disabled:opacity-30"
        >
          <SkipForward className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
        </button>
      </div>

      {/* Repeat (Native GSMTC or Browser Repeat-One Assist) */}
      <div
        className="relative"
        onPointerEnter={() => setHoveredControl("repeat")}
        onPointerLeave={() => setHoveredControl((p) => (p === "repeat" ? null : p))}
      >
        <button
          type="button"
          onClick={onCycleRepeat}
          disabled={!hasTrack}
          aria-label={repeatLabel}
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 disabled:cursor-default disabled:opacity-30 ${
            normalizedRepeat !== "off" ? "text-sky-300" : "text-white/60"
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
    <div className="relative flex h-full w-full flex-col">
      {/* Top Status Header Strip */}
      <TopStatusHeader
        activeTab="MUSIC"
        sourceName={media.source_name}
        hasMediaSession={hasTrack}
        clock={clock}
        themeMode={themeMode}
        petEnabled={petEnabled}
        splitActivity={splitActivity}
        onToggleThemeMode={onToggleThemeMode}
        onTogglePetEnabled={onTogglePetEnabled}
        onCollapse={onCollapse}
      />

      {/* Main Stage: 2-Column Split (Lyrics ON) or Full-Width Artistic Single-Column Hero (Lyrics OFF) */}
      {syncedLyricsEnabled ? (
        <div className="dock-panel-enter flex min-h-0 flex-1 items-stretch gap-3 px-4 py-2">
          {/* Left Column (~46%): Spinning Vinyl + Track Meta + Lyrics Toggle + Seek Bar + Transport */}
          <div className="flex w-[46%] min-w-0 flex-col justify-between pr-0.5">
            <div className="flex items-center gap-2.5">
              <VinylArtwork
                size="expanded"
                artworkUrl={media.artwork_data_url}
                title={hasTrack ? media.title : "No Media Playing"}
                dominantColor={primaryColor}
                artGradient={artGradient}
                isPlaying={isPlaying}
                isBuffering={false}
              />
              <div
                key={media.track_key || "idle-media"}
                className="track-meta-enter min-w-0 flex-1"
              >
                <div className="flex items-center gap-1.5">
                  <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-tight text-white">
                    {hasTrack ? media.title : "No media playing"}
                  </h2>
                  {lyricsToggleButton}
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-200/80">
                  {hasTrack
                    ? media.artist || media.source_name
                    : "Play music on Spotify, YouTube, or SoundCloud"}
                </p>
                {hasTrack && media.album && (
                  <p className="mt-0.5 truncate text-[9.5px] text-white/50">
                    {media.album}
                  </p>
                )}
              </div>
            </div>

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

          {/* Vertical Glass Divider */}
          <div
            aria-hidden="true"
            className="my-1 w-[1px] shrink-0 bg-gradient-to-b from-transparent via-white/15 to-transparent"
          />

          {/* Right Column (~54%): Focused 3-Line Live Synced Lyrics Stage */}
          <div className="relative flex min-w-0 flex-1 flex-col justify-center overflow-hidden pl-1">
            {hasTrack && (
              <button
                type="button"
                onClick={() => onSelectTab("LYRICS")}
                title="Open Full Synced Lyrics"
                aria-label="Open Full Synced Lyrics"
                className="absolute top-0 right-0 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/45 transition-colors hover:bg-white/15 hover:text-white"
              >
                <Maximize2 className="h-2.5 w-2.5" strokeWidth={2} />
              </button>
            )}

            {liveLyrics.isLoading ? (
              <div className="flex flex-col items-center justify-center gap-1.5 text-center">
                <Mic2 className="h-4 w-4 animate-pulse text-white/45" strokeWidth={1.7} />
                <p className="text-[11px] text-white/55">Syncing lyrics...</p>
              </div>
            ) : liveLyrics.hasLyrics && liveLyrics.activeLine ? (
              <div className="flex flex-col gap-2 pr-4">
                <p className="line-clamp-1 text-[11px] font-medium text-white/35 transition-opacity duration-300">
                  {liveLyrics.prevLine ?? "\u00A0"}
                </p>
                <p
                  key={liveLyrics.activeLine}
                  style={{
                    textShadow: `0 0 14px ${primaryColor}66`,
                  }}
                  className="dock-panel-enter line-clamp-2 text-[13.5px] leading-snug font-semibold tracking-tight text-white"
                >
                  {liveLyrics.activeLine}
                </p>
                <p className="line-clamp-1 text-[11px] font-medium text-white/42 transition-opacity duration-300">
                  {liveLyrics.nextLine ?? "\u00A0"}
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl bg-white/[0.03] px-3 py-3 text-center">
                {visualizerEnabled ? (
                  <FftVisualizer
                    variant="expanded"
                    colorHex={primaryColor}
                    secondaryColorHex={secondaryColor}
                    isPlaying={isPlaying}
                    bandsRef={bandsRef}
                    hasLiveSignalRef={hasLiveSignalRef}
                  />
                ) : (
                  <Music2 className="h-4 w-4 text-white/40" strokeWidth={1.7} />
                )}
                <p className="text-[11px] font-medium text-white/70">
                  {hasTrack
                    ? "No synced lyrics for this track"
                    : "Universal Windows Media Sync"}
                </p>
                <p className="text-[9.5px] text-white/45">
                  {hasTrack
                    ? `Synced live from ${media.source_name}`
                    : "Spotify · YouTube Music · Chrome · VLC"}
                </p>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="dock-panel-enter flex min-h-0 flex-1 flex-col justify-between px-5 py-2.5">
          {/* Top Hero Row: Spinning Vinyl + Full Track Meta + Live WASAPI Visualizer + Inline Lyrics Toggle */}
          <div className="flex items-center gap-3.5">
            <VinylArtwork
              size="expanded"
              artworkUrl={media.artwork_data_url}
              title={hasTrack ? media.title : "No Media Playing"}
              dominantColor={primaryColor}
              artGradient={artGradient}
              isPlaying={isPlaying}
              isBuffering={false}
            />
            <div
              key={media.track_key || "idle-media-single"}
              className="track-meta-enter min-w-0 flex-1"
            >
              <div className="flex items-center gap-2">
                <h2 className="min-w-0 flex-1 truncate text-[14.5px] font-semibold tracking-tight text-white">
                  {hasTrack ? media.title : "No media playing"}
                </h2>
                {visualizerEnabled && (
                  <div className="shrink-0 opacity-90">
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
                {lyricsToggleButton}
              </div>
              <p className="mt-0.5 truncate text-[11.5px] text-slate-200/85">
                {hasTrack
                  ? media.artist || media.source_name
                  : "Play music on Spotify, YouTube, or SoundCloud"}
              </p>
              {hasTrack && media.album && (
                <p className="mt-0.5 truncate text-[10px] text-white/50">
                  {media.album}
                </p>
              )}
            </div>
          </div>

          {/* Wide 60fps Seek Bar */}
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

          {/* Centered Full-Width Transport Controls */}
          <div className="mx-auto w-full max-w-[320px]">{transportControls}</div>
        </div>
      )}

      {/* Non-overlapping Expandable Bottom Dock Footer Drawer */}
      <BottomDockBar
        activeTab="MUSIC"
        primaryColor={primaryColor}
        themeMode={themeMode}
        hasIncompleteTodos={hasIncompleteTodos}
        hasRunningTimer={hasRunningTimer}
        stagedFilesCount={stagedFilesCount}
        onSelectTab={onSelectTab}
        onRevealedChange={onDockRevealedChange}
      />
    </div>
  );
}
