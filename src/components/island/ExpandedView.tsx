import type { RefObject } from "react";
import {
  Heart,
  ListMusic,
  Mic2,
  Music,
  Pause,
  Play,
  Search,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { IslandPanelTab, PreviewTrack } from "../../store";
import { FftVisualizer } from "../player/FftVisualizer";
import { SourceBadge } from "../player/SourceBadge";
import { formatDurationMs } from "./constants";

interface ExpandedViewProps {
  track: PreviewTrack;
  isPlaying: boolean;
  progressPct: number;
  volumePct: number;
  isMuted: boolean;
  isLiked: boolean;
  ecoModeActive: boolean;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (pct: number) => void;
  onVolumeChange: (pct: number) => void;
  onToggleMute: () => void;
  onToggleLike: () => void;
  onOpenPanel: (panel: IslandPanelTab) => void;
}

export function ExpandedView({
  track,
  isPlaying,
  progressPct,
  volumePct,
  isMuted,
  isLiked,
  ecoModeActive,
  bandsRef,
  hasLiveSignalRef,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleLike,
  onOpenPanel,
}: ExpandedViewProps) {
  const currentMs = Math.round((track.durationMs * progressPct) / 100);

  return (
    <div className="flex h-full w-full flex-col justify-between px-4 py-3.5">
      {/* Row 1: Artwork + Metadata + Provider Badge */}
      <div className="flex items-center gap-3">
        <div
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/15 shadow-lg"
          style={{ background: track.artGradient }}
        >
          <Music className="h-6 w-6 text-white/95" strokeWidth={1.75} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h2 className="truncate text-sm font-semibold tracking-tight text-white">
              {track.title}
            </h2>
            <div className="flex shrink-0 items-center gap-1.5">
              {track.isPreview && (
                <span className="rounded-full bg-amber-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
                  30s
                </span>
              )}
              <SourceBadge provider={track.provider} variant="pill" />
            </div>
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-200/85">
            {track.artist}
            {track.album ? ` · ${track.album}` : ""}
          </p>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-200/75">
            <span>{ecoModeActive ? "Eco Glass" : "Liquid Glass"}</span>
            <FftVisualizer
              variant="expanded"
              colorHex={track.dominantColor}
              isPlaying={isPlaying}
              bandsRef={bandsRef}
              hasLiveSignalRef={hasLiveSignalRef}
            />
          </div>
        </div>
      </div>

      {/* Row 2: Seekable Progress Bar */}
      <div className="flex items-center gap-2.5">
        <span className="w-8 text-right font-mono text-[10px] text-slate-200/80">
          {formatDurationMs(currentMs)}
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={progressPct}
          aria-label="Seek track position"
          onChange={(e) => onSeek(Number(e.target.value))}
          className="island-slider h-1 flex-1 cursor-pointer accent-white"
        />
        <span className="w-8 font-mono text-[10px] text-slate-200/80">
          {formatDurationMs(track.durationMs)}
        </span>
      </div>

      {/* Row 3: Transport + Like + Volume + Utility Panel Triggers */}
      <div className="flex items-center justify-between gap-2">
        {/* Left: Like + Utility Tabs */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleLike}
            title={isLiked ? "Unlike" : "Like"}
            aria-label={isLiked ? "Unlike track" : "Like track"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Heart
              className={`h-3.5 w-3.5 ${isLiked ? "fill-rose-400 text-rose-400" : ""}`}
              strokeWidth={1.8}
            />
          </button>
          <button
            type="button"
            onClick={() => onOpenPanel("SEARCH")}
            title="Quick Search"
            aria-label="Open Quick Search"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Search className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={() => onOpenPanel("LYRICS")}
            title="Synced Lyrics"
            aria-label="Open Synced Lyrics"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Mic2 className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={() => onOpenPanel("QUEUE")}
            title="Playback Queue"
            aria-label="Open Playback Queue"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white"
          >
            <ListMusic className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        </div>

        {/* Center: Prev / Play-Pause / Next */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onPrev}
            title="Previous track"
            aria-label="Previous track"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15"
          >
            <SkipBack className="h-4 w-4 fill-current" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            title={isPlaying ? "Pause" : "Play"}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white text-slate-950 shadow-md transition-transform active:scale-95"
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
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15"
          >
            <SkipForward className="h-4 w-4 fill-current" strokeWidth={1.6} />
          </button>
        </div>

        {/* Right: Compact Volume */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleMute}
            title={isMuted ? "Unmute" : "Mute"}
            aria-label={isMuted ? "Unmute" : "Mute"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15"
          >
            {isMuted || volumePct === 0 ? (
              <VolumeX className="h-3.5 w-3.5" strokeWidth={1.8} />
            ) : (
              <Volume2 className="h-3.5 w-3.5" strokeWidth={1.8} />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={isMuted ? 0 : volumePct}
            aria-label="Volume"
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            className="island-slider h-1 w-16 cursor-pointer accent-white"
          />
        </div>
      </div>
    </div>
  );
}
