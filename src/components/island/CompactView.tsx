import { Music } from "lucide-react";
import type { PreviewTrack } from "../../store";
import { SourceBadge } from "../player/SourceBadge";

interface CompactViewProps {
  track: PreviewTrack;
  isPlaying: boolean;
  systemNotice: string | null;
  onExpand: () => void;
}

const EQ_DELAYS = ["0ms", "140ms", "70ms", "210ms", "110ms"] as const;

export function CompactView({
  track,
  isPlaying,
  systemNotice,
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

      {/* Right: 5-bar placeholder visualizer (real 60Hz FFT arrives in WBS-2.2) */}
      <div
        aria-label={isPlaying ? "Playing" : "Paused"}
        className="flex h-3.5 shrink-0 items-end gap-[2px] pr-0.5"
      >
        {EQ_DELAYS.map((delay, idx) => (
          <span
            key={delay}
            className={`w-[2.5px] rounded-full bg-white/90 transition-all duration-300 ${
              isPlaying ? "eq-bar-active" : "h-[3px] opacity-45"
            }`}
            style={{
              animationDelay: delay,
              height: isPlaying ? `${8 + ((idx * 3) % 7)}px` : "3px",
            }}
          />
        ))}
      </div>
    </div>
  );
}
