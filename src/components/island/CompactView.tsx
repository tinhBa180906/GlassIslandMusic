import type { RefObject } from "react";
import type { UnifiedTrack } from "../../types";
import { FftVisualizer } from "../player/FftVisualizer";
import { SourceBadge } from "../player/SourceBadge";
import { VinylArtwork } from "./VinylArtwork";

interface CompactViewProps {
  track: UnifiedTrack | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  primaryColor: string;
  secondaryColor: string;
  systemNotice: string | null;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
  onExpand: () => void;
}

export function CompactView({
  track,
  isPlaying,
  isBuffering = false,
  primaryColor,
  secondaryColor,
  systemNotice,
  bandsRef,
  hasLiveSignalRef,
  onExpand,
}: CompactViewProps) {
  const artGradient = `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`;

  return (
    <div
      onClick={onExpand}
      className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-2.5"
    >
      {/* Left: Spinning Mini Vinyl + Provider Dot + Smooth Title */}
      <div className="flex min-w-0 items-center gap-2">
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
        <span
          key={track?.track_id ?? "idle"}
          className="track-meta-enter truncate text-[11px] font-medium tracking-tight text-white/95"
        >
          {systemNotice ?? track?.title ?? "GlassIsland Music"}
        </span>
      </div>

      {/* Right: 5-bar harmonic gradient FFT visualizer (zero React re-renders) */}
      <FftVisualizer
        variant="compact"
        colorHex={primaryColor}
        secondaryColorHex={secondaryColor}
        isPlaying={isPlaying}
        bandsRef={bandsRef}
        hasLiveSignalRef={hasLiveSignalRef}
      />
    </div>
  );
}
