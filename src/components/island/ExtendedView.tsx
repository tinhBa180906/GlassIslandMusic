import { useState } from "react";
import {
  ChevronUp,
  ListMusic,
  Mic2,
  Music,
  Pause,
  Play,
  Search,
  SkipBack,
  SkipForward,
} from "lucide-react";
import type { IslandPanelTab } from "../../store";
import type { PlaybackSnapshot } from "../../types";
import { QueuePanel } from "../panels/QueuePanel";
import { getProviderTheme, SourceBadge } from "../player/SourceBadge";

interface ExtendedViewProps {
  snapshot: PlaybackSnapshot;
  activePanel: IslandPanelTab;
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
  onSelectPanel,
  onTogglePlay,
  onPrev,
  onNext,
  onCollapse,
  onSearchFocusChange,
}: ExtendedViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const track = snapshot.current_track;
  const theme = getProviderTheme(track?.provider ?? null);
  const isPlaying =
    snapshot.status === "PLAYING" || snapshot.status === "BUFFERING";

  return (
    <div className="flex h-full w-full flex-col px-4 py-3">
      {/* Compact Header Player Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/15"
            style={{ background: theme.artGradient }}
          >
            {track?.artwork_url ? (
              <img
                src={track.artwork_url}
                alt={track.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <Music className="h-4 w-4 text-white/95" strokeWidth={1.8} />
            )}
          </div>
          <div className="min-w-0">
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
          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous track"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 hover:bg-white/15"
          >
            <SkipBack className="h-3.5 w-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white text-slate-950"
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
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/85 hover:bg-white/15"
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
      <div className="mt-2.5 flex-1 overflow-hidden">
        {activePanel === "SEARCH" && (
          <div className="flex h-full flex-col gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-black/35 px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-slate-300" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => onSearchFocusChange(true)}
                onBlur={() => onSearchFocusChange(false)}
                placeholder="Quick Search YTM, SoundCloud, Spotify... (Esc to close)"
                className="w-full bg-transparent text-xs text-white placeholder-slate-300/70 outline-none"
              />
            </div>
            <div className="flex flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-black/20 px-4 text-center">
              <p className="text-xs font-medium text-white/90">
                Unified Quick Search
              </p>
              <p className="text-[11px] text-slate-200/75">
                Live multi-provider search & keyboard navigation arrive in WBS-2.5.
              </p>
            </div>
          </div>
        )}

        {activePanel === "LYRICS" && (
          <div className="flex h-full flex-col justify-center gap-1.5 rounded-xl bg-black/20 px-4 text-center">
            <p className="text-xs font-medium text-white/95">
              Synced Lyrics{track ? ` — ${track.title}` : ""}
            </p>
            <p className="text-[11px] text-slate-200/75">
              LRCLIB & real-time timestamp highlighting arrive in Milestone 4 (WBS-4.2).
            </p>
          </div>
        )}

        {activePanel === "QUEUE" && <QueuePanel />}
      </div>
    </div>
  );
}
