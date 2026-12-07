import {
  ChevronUp,
  ListMusic,
  Mic2,
  Pause,
  Play,
  Search,
  SkipBack,
  SkipForward,
} from "lucide-react";
import type { IslandPanelTab } from "../../store";
import type { PlaybackSnapshot } from "../../types";
import { QueuePanel } from "../panels/QueuePanel";
import { QuickSearchPanel } from "../panels/QuickSearchPanel";
import { SyncedLyricsPanel } from "../panels/SyncedLyricsPanel";
import { SourceBadge } from "../player/SourceBadge";
import { InlineSplitPillBadge } from "./SplitPill";
import type { SplitActivityEvent } from "./splitPillLogic";
import { VinylArtwork } from "./VinylArtwork";

interface ExtendedViewProps {
  snapshot: PlaybackSnapshot;
  activePanel: IslandPanelTab;
  primaryColor: string;
  secondaryColor: string;
  splitActivity?: SplitActivityEvent | null;
  onSelectPanel: (panel: IslandPanelTab) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onCollapse: () => void;
  onSearchFocusChange: (focused: boolean) => void;
}

const PANEL_TABS: ReadonlyArray<{ id: IslandPanelTab; label: string }> = [
  { id: "SEARCH", label: "Search" },
  { id: "LYRICS", label: "Lyrics" },
  { id: "QUEUE", label: "Queue" },
];

export function ExtendedView({
  snapshot,
  activePanel,
  primaryColor,
  secondaryColor,
  splitActivity = null,
  onSelectPanel,
  onTogglePlay,
  onPrev,
  onNext,
  onCollapse,
  onSearchFocusChange,
}: ExtendedViewProps) {
  const track = snapshot.current_track;
  const artGradient = `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`;
  const isBuffering = snapshot.status === "BUFFERING";
  const isPlaying = snapshot.status === "PLAYING" || isBuffering;

  return (
    <div className="flex h-full w-full flex-col px-4 py-3">
      {/* Compact Header Player Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <VinylArtwork
            size="extended"
            artworkUrl={track?.artwork_url}
            title={track?.title ?? "Ready to play"}
            dominantColor={primaryColor}
            artGradient={artGradient}
            isPlaying={isPlaying}
            isBuffering={isBuffering}
          />
          <div
            key={track?.track_id ?? "idle-ext"}
            className="track-meta-enter min-w-0"
          >
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-white">
                {track ? track.title : "Ready to play"}
              </span>
              {track && <SourceBadge provider={track.provider} variant="dot" />}
            </div>
            <p className="truncate text-[10px] text-slate-200/80">
              {track ? track.artist : "GlassIsland Music"}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <InlineSplitPillBadge activity={splitActivity} />
          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous track"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-all hover:bg-white/15 active:scale-90"
          >
            <SkipBack className="h-3.5 w-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white text-slate-950 transition-transform hover:scale-105 active:scale-90"
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            aria-label="Next track"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 transition-all hover:bg-white/15 active:scale-90"
          >
            <SkipForward className="h-3.5 w-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse (Esc)"
            aria-label="Collapse panel"
            className="ml-1 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/80 hover:bg-white/15"
          >
            <ChevronUp className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Panel Switcher Pills */}
      <div className="mt-2 flex items-center gap-1.5">
        {PANEL_TABS.map((tab) => {
          const active = activePanel === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectPanel(tab.id)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                active
                  ? "bg-white/20 text-white"
                  : "text-slate-200/75 hover:bg-white/10 hover:text-white"
              }`}
            >
              {tab.id === "SEARCH" && <Search className="h-3 w-3" />}
              {tab.id === "LYRICS" && <Mic2 className="h-3 w-3" />}
              {tab.id === "QUEUE" && <ListMusic className="h-3 w-3" />}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Lower Panel Content */}
      <div className="mt-2 flex-1 overflow-hidden">
        {activePanel === "SEARCH" && (
          <QuickSearchPanel
            onCollapse={onCollapse}
            onSearchFocusChange={onSearchFocusChange}
          />
        )}

        {activePanel === "LYRICS" && <SyncedLyricsPanel />}

        {activePanel === "QUEUE" && <QueuePanel />}
      </div>
    </div>
  );
}
