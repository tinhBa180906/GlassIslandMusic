import type { RefObject } from "react";
import {
  Maximize2,
  Mic2,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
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
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekMs: (positionMs: number) => void;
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
  onTogglePlay,
  onPrev,
  onNext,
  onSeekMs,
  onToggleShuffle,
  onCycleRepeat,
  onSelectTab,
  onDockRevealedChange,
  onCollapse,
}: ExpandedViewProps) {
  const artGradient = `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`;
  const isPlaying = media.is_playing;
  const hasTrack = media.has_session && Boolean(media.title.trim());

  const repeatLabel =
    media.repeat_mode === "ONE"
      ? "Repeat One"
      : media.repeat_mode === "ALL"
        ? "Repeat All"
        : "Repeat Off";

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

      {/* Main 2-Column Split Music + Live Synced Lyrics Stage */}
      <div className="dock-panel-enter flex min-h-0 flex-1 items-stretch gap-3 px-4 py-2">
        {/* Left Column (~46%): Spinning Vinyl + Track Meta + 60fps Seek Bar + Transport */}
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
              <h2 className="truncate text-[13px] font-semibold tracking-tight text-white">
                {hasTrack ? media.title : "Ready to Sync"}
              </h2>
              <p className="mt-0.5 truncate text-[11px] text-slate-200/80">
                {hasTrack
                  ? media.artist || media.source_name
                  : "Play Spotify, YouTube Music, or any app"}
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
            disabled={!hasTrack}
            onSeekMs={onSeekMs}
          />

          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={onToggleShuffle}
              disabled={!hasTrack}
              title={media.shuffle_active ? "Shuffle On" : "Shuffle Off"}
              aria-label="Toggle shuffle"
              className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 disabled:cursor-default disabled:opacity-35 ${
                media.shuffle_active ? "text-sky-300" : "text-white/60"
              }`}
            >
              <Shuffle className="h-3 w-3" strokeWidth={1.85} />
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onPrev}
                aria-label="Previous track"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/90 transition-all hover:bg-white/15 active:scale-90"
              >
                <SkipBack className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? "Pause" : "Play"}
                className="island-play-btn flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white text-slate-950 shadow-[0_4px_14px_rgba(255,255,255,0.28)] transition-transform duration-150 hover:scale-105 active:scale-90"
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
                ) : (
                  <Play className="ml-0.5 h-3.5 w-3.5 fill-current" strokeWidth={1.8} />
                )}
              </button>
              <button
                type="button"
                onClick={onNext}
                aria-label="Next track"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/90 transition-all hover:bg-white/15 active:scale-90"
              >
                <SkipForward className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
              </button>
            </div>

            <button
              type="button"
              onClick={onCycleRepeat}
              disabled={!hasTrack}
              title={repeatLabel}
              aria-label={repeatLabel}
              className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 disabled:cursor-default disabled:opacity-35 ${
                media.repeat_mode !== "OFF" ? "text-sky-300" : "text-white/60"
              }`}
            >
              {media.repeat_mode === "ONE" ? (
                <Repeat1 className="h-3 w-3" strokeWidth={1.85} />
              ) : (
                <Repeat className="h-3 w-3" strokeWidth={1.85} />
              )}
            </button>
          </div>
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

          {syncedLyricsEnabled && liveLyrics.isLoading ? (
            <div className="flex flex-col items-center justify-center gap-1.5 text-center">
              <Mic2 className="h-4 w-4 animate-pulse text-white/45" strokeWidth={1.7} />
              <p className="text-[11px] text-white/55">Syncing lyrics...</p>
            </div>
          ) : syncedLyricsEnabled && liveLyrics.hasLyrics && liveLyrics.activeLine ? (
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
                  ? syncedLyricsEnabled
                    ? "No synced lyrics for this track"
                    : "Live lyrics paused in Settings"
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
