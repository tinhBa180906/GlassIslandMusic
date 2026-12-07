import type { RefObject } from "react";
import {
  Calendar,
  Cat,
  CheckSquare,
  CloudSun,
  Heart,
  LayoutGrid,
  ListMusic,
  Mic2,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Sun,
  Timer,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { LiveClockSnapshot } from "../../hooks/useLiveClock";
import type { LiveLyricsState } from "../../hooks/useLiveLyrics";
import { openSettings } from "../../ipc";
import type { IslandPanelTab, ThemeMode } from "../../store";
import type { PlaybackSnapshot } from "../../types";
import { FftVisualizer } from "../player/FftVisualizer";
import { SourceBadge } from "../player/SourceBadge";
import { SmoothProgressBar } from "./SmoothProgressBar";
import { VinylArtwork } from "./VinylArtwork";

interface ExpandedViewProps {
  snapshot: PlaybackSnapshot;
  ecoModeActive: boolean;
  primaryColor: string;
  secondaryColor: string;
  clock: LiveClockSnapshot;
  liveLyricsMode: boolean;
  liveLyrics: LiveLyricsState;
  hasIncompleteTodos: boolean;
  hasRunningTimer: boolean;
  themeMode: ThemeMode;
  petEnabled: boolean;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
  onToggleLiveLyrics: () => void;
  onToggleThemeMode: () => void;
  onTogglePetEnabled: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekMs: (positionMs: number) => void;
  onVolumeChange: (pct: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onOpenPanel: (panel: IslandPanelTab) => void;
}

export function ExpandedView({
  snapshot,
  primaryColor,
  secondaryColor,
  clock,
  liveLyricsMode,
  liveLyrics,
  hasIncompleteTodos,
  hasRunningTimer,
  themeMode,
  petEnabled,
  bandsRef,
  hasLiveSignalRef,
  onToggleLiveLyrics,
  onToggleThemeMode,
  onTogglePetEnabled,
  onTogglePlay,
  onPrev,
  onNext,
  onSeekMs,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onOpenPanel,
}: ExpandedViewProps) {
  const track = snapshot.current_track;
  const artGradient = `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`;
  const isBuffering = snapshot.status === "BUFFERING";
  const isPlaying = snapshot.status === "PLAYING" || isBuffering;
  const isLiked = Boolean(track?.is_liked);
  const durationMs = snapshot.duration_ms || track?.duration_ms || 0;

  const repeatLabel =
    snapshot.repeat_mode === "ONE"
      ? "Repeat One"
      : snapshot.repeat_mode === "ALL"
        ? "Repeat All"
        : "Repeat Off";

  const handleOpenSettings = () => {
    void openSettings().catch(() => {
      // Non-Tauri browser preview
    });
  };

  const heartButton = (
    <button
      type="button"
      disabled={!track}
      onClick={onToggleLike}
      title={isLiked ? "Unlike" : "Like"}
      aria-label={isLiked ? "Unlike track" : "Like track"}
      style={
        isLiked
          ? {
              color: "#FF3B5C",
              filter: "drop-shadow(0 0 8px rgba(255, 59, 92, 0.65))",
            }
          : undefined
      }
      className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-all hover:bg-white/15 active:scale-90 disabled:cursor-default disabled:opacity-35 ${
        isLiked ? "heart-liked-pop" : "text-white/75 hover:text-white"
      }`}
    >
      <Heart
        key={isLiked ? "liked" : "unliked"}
        className="h-3.5 w-3.5"
        fill={isLiked ? "#FF3B5C" : "none"}
        stroke={isLiked ? "#FF3B5C" : "currentColor"}
        strokeWidth={1.9}
      />
    </button>
  );

  const lyricsToggleButton = (
    <button
      type="button"
      onClick={onToggleLiveLyrics}
      title={liveLyricsMode ? "Hide Split Lyrics" : "Show Split Lyrics"}
      aria-label={liveLyricsMode ? "Hide Split Lyrics" : "Show Split Lyrics"}
      aria-pressed={liveLyricsMode}
      className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-all hover:bg-white/15 active:scale-90 ${
        liveLyricsMode
          ? "bg-white/20 text-white ring-1 ring-white/30"
          : "text-white/80 hover:text-white"
      }`}
    >
      <Mic2 className="h-3.5 w-3.5" strokeWidth={1.85} />
    </button>
  );

  const productivityButtons = (
    <>
      <button
        type="button"
        onClick={() => onOpenPanel("APPS")}
        title="Quick App Launcher (Alt+Space)"
        aria-label="Open Quick App Launcher"
        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/15 hover:text-white active:scale-90"
      >
        <LayoutGrid className="h-3 w-3" strokeWidth={1.9} />
      </button>
      <button
        type="button"
        onClick={() => onOpenPanel("TODO")}
        title="Todo List"
        aria-label="Open Todo List"
        className="relative flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/15 hover:text-white active:scale-90"
      >
        <CheckSquare className="h-3 w-3" strokeWidth={1.9} />
        {hasIncompleteTodos && (
          <span
            style={{ backgroundColor: primaryColor }}
            className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full"
          />
        )}
      </button>
      <button
        type="button"
        onClick={() => onOpenPanel("CALENDAR")}
        title="Mini Calendar"
        aria-label="Open Calendar"
        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/15 hover:text-white active:scale-90"
      >
        <Calendar className="h-3 w-3" strokeWidth={1.9} />
      </button>
      <button
        type="button"
        onClick={() => onOpenPanel("TIMER")}
        title="Timer & Stopwatch"
        aria-label="Open Timer and Stopwatch"
        className="relative flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/15 hover:text-white active:scale-90"
      >
        <Timer className="h-3 w-3" strokeWidth={1.9} />
        {hasRunningTimer && (
          <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
        )}
      </button>
      <button
        type="button"
        onClick={() => onOpenPanel("WEATHER")}
        title="Live Weather"
        aria-label="Open Weather"
        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/15 hover:text-white active:scale-90"
      >
        <CloudSun className="h-3 w-3" strokeWidth={1.9} />
      </button>
      <button
        type="button"
        onClick={onToggleThemeMode}
        title={themeMode === "dark" ? "Switch to Light Glass" : "Switch to Dark Glass"}
        aria-label="Toggle Light or Dark Glass Theme"
        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/15 hover:text-white active:scale-90"
      >
        {themeMode === "dark" ? (
          <Sun className="h-3 w-3" strokeWidth={1.9} />
        ) : (
          <Moon className="h-3 w-3" strokeWidth={1.9} />
        )}
      </button>
      <button
        type="button"
        onClick={onTogglePetEnabled}
        title={petEnabled ? "Hide Notch Pet" : "Show Notch Pet"}
        aria-label="Toggle Notch Companion Pet"
        className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-all hover:bg-white/15 active:scale-90 ${
          petEnabled ? "text-white/85" : "text-white/40"
        }`}
      >
        <Cat className="h-3 w-3" strokeWidth={1.9} />
      </button>
    </>
  );

  // Wide Horizontal 2-Column Split-Lyrics Showcase (544x162)
  if (liveLyricsMode) {
    return (
      <div className="flex h-full w-full items-stretch gap-3 px-4 py-3">
        {/* Left Column (~49%): Vinyl + Date/Time + Meta + Progress + Controls */}
        <div className="flex w-[49%] min-w-0 flex-col justify-between pr-1">
          <div className="flex items-center justify-between gap-1.5 text-[10px] text-white/65">
            <span className="truncate font-medium">
              {clock.dateShort} ·{" "}
              <span className="font-mono tabular-nums text-white/85">
                {clock.time}
              </span>
            </span>
            <div className="flex shrink-0 items-center gap-1">
              {track && <SourceBadge provider={track.provider} variant="dot" />}
              {productivityButtons}
              <button
                type="button"
                onClick={handleOpenSettings}
                title="Settings & Accounts"
                aria-label="Open Settings"
                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/70 transition-all hover:bg-white/15 hover:text-white active:scale-90"
              >
                <Settings className="h-3 w-3" strokeWidth={1.8} />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <VinylArtwork
              size="expanded"
              artworkUrl={track?.artwork_url}
              title={track?.title ?? "Ready to play"}
              dominantColor={primaryColor}
              artGradient={artGradient}
              isPlaying={isPlaying}
              isBuffering={isBuffering}
            />
            <div
              key={track?.track_id ?? "idle-split"}
              className="track-meta-enter min-w-0 flex-1"
            >
              <h2 className="truncate text-[13px] font-semibold tracking-tight text-white">
                {track ? track.title : "Ready to play"}
              </h2>
              <p className="mt-0.5 truncate text-[11px] text-slate-200/80">
                {track ? track.artist : "Select a track"}
              </p>
            </div>
          </div>

          <SmoothProgressBar
            trackId={track?.track_id ?? null}
            positionMs={snapshot.position_ms}
            durationMs={durationMs}
            status={snapshot.status}
            accentColor={primaryColor}
            secondaryColor={secondaryColor}
            showRemaining
            disabled={!track}
            onSeekMs={onSeekMs}
          />

          <div className="flex items-center justify-between gap-0.5">
            <div className="flex items-center gap-0.5">
              {lyricsToggleButton}
              {heartButton}
            </div>
            <div className="flex items-center gap-0.5">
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
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => onOpenPanel("SEARCH")}
                title="Quick Search"
                aria-label="Open Quick Search"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/80 transition-all hover:bg-white/15 hover:text-white active:scale-90"
              >
                <Search className="h-3.5 w-3.5" strokeWidth={1.8} />
              </button>
              <button
                type="button"
                onClick={() => onOpenPanel("QUEUE")}
                title="Playback Queue"
                aria-label="Open Playback Queue"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/80 transition-all hover:bg-white/15 hover:text-white active:scale-90"
              >
                <ListMusic className="h-3.5 w-3.5" strokeWidth={1.8} />
              </button>
            </div>
          </div>
        </div>

        {/* Vertical Glass Divider */}
        <div
          aria-hidden="true"
          className="my-1 w-[1px] shrink-0 bg-gradient-to-b from-transparent via-white/18 to-transparent"
        />

        {/* Right Column (~51%): Live 3-Line Synced Lyrics Stage */}
        <div className="flex min-w-0 flex-1 flex-col justify-center overflow-hidden pl-1">
          {liveLyrics.isLoading ? (
            <p className="text-center text-xs text-white/55">
              Loading lyrics...
            </p>
          ) : liveLyrics.hasLyrics && liveLyrics.activeLine ? (
            <div className="flex flex-col gap-2">
              <p className="line-clamp-1 text-[11px] font-medium text-white/35 transition-opacity duration-300">
                {liveLyrics.prevLine ?? "\u00A0"}
              </p>
              <p
                key={liveLyrics.activeLine}
                className="track-meta-enter line-clamp-2 text-[13px] leading-snug font-semibold tracking-tight text-white"
              >
                {liveLyrics.activeLine}
              </p>
              <p className="line-clamp-1 text-[11px] font-medium text-white/40 transition-opacity duration-300">
                {liveLyrics.nextLine ?? "\u00A0"}
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-1 text-center">
              <Mic2 className="h-4 w-4 text-white/35" strokeWidth={1.6} />
              <p className="text-xs font-medium text-white/60">
                Lyrics not available
              </p>
              <button
                type="button"
                onClick={() => onOpenPanel("LYRICS")}
                className="mt-0.5 cursor-pointer rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] text-white/80 hover:bg-white/20"
              >
                Open Full Lyrics
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Standard Expanded Player (420x184)
  return (
    <div className="flex h-full w-full flex-col justify-between px-4 py-3">
      {/* Micro Status Header: Live Date & Time + Provider Pill + Settings Gear */}
      <div className="flex items-center justify-between gap-2 text-[10px] text-white/70">
        <span className="truncate font-medium">
          {clock.dateShort} ·{" "}
          <span className="font-mono tabular-nums text-white/90">
            {clock.time}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {track?.is_preview && (
            <span className="rounded-full bg-amber-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
              30s
            </span>
          )}
          {track && <SourceBadge provider={track.provider} variant="pill" />}
          {productivityButtons}
          <button
            type="button"
            onClick={handleOpenSettings}
            title="Settings & Accounts"
            aria-label="Open Settings"
            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/15 hover:text-white active:scale-90"
          >
            <Settings className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        </div>
      </div>

      {/* Row 1: Hero Spinning Vinyl + Tonearm + Crossfade Metadata + Harmonic FFT */}
      <div className="flex items-center gap-3.5">
        <VinylArtwork
          size="expanded"
          artworkUrl={track?.artwork_url}
          title={track?.title ?? "Ready to play"}
          dominantColor={primaryColor}
          artGradient={artGradient}
          isPlaying={isPlaying}
          isBuffering={isBuffering}
        />

        <div className="min-w-0 flex-1">
          <div
            key={track?.track_id ?? "idle-meta"}
            className="track-meta-enter min-w-0"
          >
            <h2 className="truncate text-sm font-semibold tracking-tight text-white">
              {track ? track.title : "Ready to play"}
            </h2>
            <p className="mt-0.5 truncate text-xs text-slate-200/85">
              {track
                ? `${track.artist}${track.album ? ` · ${track.album}` : ""}`
                : "Search or select a track from your queue"}
            </p>
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-200/75">
            <span className="truncate">
              {isBuffering ? "Buffering..." : ""}
            </span>
            <FftVisualizer
              variant="expanded"
              colorHex={primaryColor}
              secondaryColorHex={secondaryColor}
              isPlaying={isPlaying}
              bandsRef={bandsRef}
              hasLiveSignalRef={hasLiveSignalRef}
            />
          </div>
        </div>
      </div>

      {/* Row 2: 60fps Smooth Interpolated Seekable Progress Bar (Elapsed + Remaining) */}
      <SmoothProgressBar
        trackId={track?.track_id ?? null}
        positionMs={snapshot.position_ms}
        durationMs={durationMs}
        status={snapshot.status}
        accentColor={primaryColor}
        secondaryColor={secondaryColor}
        showRemaining
        disabled={!track}
        onSeekMs={onSeekMs}
      />

      {/* Row 3: Transport + Glowing Heart + Split-Lyrics Toggle + Shuffle/Repeat + Volume */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-0.5">
          {heartButton}
          <button
            type="button"
            onClick={() => onOpenPanel("SEARCH")}
            title="Quick Search"
            aria-label="Open Quick Search"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white active:scale-90"
          >
            <Search className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
          {lyricsToggleButton}
          <button
            type="button"
            onClick={() => onOpenPanel("QUEUE")}
            title="Playback Queue"
            aria-label="Open Playback Queue"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white active:scale-90"
          >
            <ListMusic className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleShuffle}
            title={snapshot.shuffle_mode ? "Shuffle On" : "Shuffle Off"}
            aria-label={
              snapshot.shuffle_mode ? "Disable shuffle" : "Enable shuffle"
            }
            className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 ${
              snapshot.shuffle_mode ? "text-sky-300" : "text-white/70"
            }`}
          >
            <Shuffle className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={onPrev}
            title="Previous track"
            aria-label="Previous track"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-white/90 transition-all hover:bg-white/15 active:scale-90"
          >
            <SkipBack className="h-4 w-4 fill-current" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            title={isPlaying ? "Pause" : "Play"}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="island-play-btn flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white text-slate-950 shadow-[0_4px_14px_rgba(255,255,255,0.28)] transition-transform duration-150 hover:scale-105 active:scale-90"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" strokeWidth={1.8} />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" strokeWidth={1.8} />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            title="Next track"
            aria-label="Next track"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-white/90 transition-all hover:bg-white/15 active:scale-90"
          >
            <SkipForward className="h-4 w-4 fill-current" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={onCycleRepeat}
            title={repeatLabel}
            aria-label={repeatLabel}
            className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 ${
              snapshot.repeat_mode !== "OFF" ? "text-sky-300" : "text-white/70"
            }`}
          >
            {snapshot.repeat_mode === "ONE" ? (
              <Repeat1 className="h-3.5 w-3.5" strokeWidth={1.8} />
            ) : (
              <Repeat className="h-3.5 w-3.5" strokeWidth={1.8} />
            )}
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleMute}
            title={snapshot.is_muted ? "Unmute" : "Mute"}
            aria-label={snapshot.is_muted ? "Unmute" : "Mute"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15"
          >
            {snapshot.is_muted || snapshot.volume_pct === 0 ? (
              <VolumeX className="h-3.5 w-3.5" strokeWidth={1.8} />
            ) : (
              <Volume2 className="h-3.5 w-3.5" strokeWidth={1.8} />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={snapshot.is_muted ? 0 : snapshot.volume_pct}
            aria-label="Volume"
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            className="island-slider h-1 w-14 cursor-pointer accent-white"
          />
        </div>
      </div>
    </div>
  );
}
