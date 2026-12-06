import type { RefObject } from "react";
import { Music } from "lucide-react";
import type { PreviewTrack } from "../../store";
import { FftVisualizer } from "../player/FftVisualizer";
import { SourceBadge } from "../player/SourceBadge";

interface CompactViewProps {
  track: PreviewTrack;
  isPlaying: boolean;
  systemNotice: string | null;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
  onExpand: () => void;
}

export function CompactView({
  track,
  isPlaying,
  systemNotice,
  bandsRef,
  hasLiveSignalRef,
  onExpand,
}: CompactViewProps) {
  return (
    <div
      onClick={onExpand}
      className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-2.5"
    >
      {/* Left: 24x24 Album Art + Provider Dot */}
      <div className="flex min-w-0 items-center gap-2">
        <div
          className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full shadow-inner"
          style={{ background: track.artGradient }}
        >
          <Music className="h-3 w-3 text-white/95" strokeWidth={2} />
        </div>
        <SourceBadge provider={track.provider} variant="dot" />
        <span className="truncate text-[11px] font-medium tracking-tight text-white/95">
          {systemNotice ?? track.title}
        </span>
      </div>

      {/* Right: 5-bar real-time FFT visualizer (zero React re-renders) */}
      <FftVisualizer
        variant="compact"
        colorHex={track.dominantColor}
        isPlaying={isPlaying}
        bandsRef={bandsRef}
        hasLiveSignalRef={hasLiveSignalRef}
      />
    </div>
  );
}
