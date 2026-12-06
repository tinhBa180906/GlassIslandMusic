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
import { M1_PREVIEW_TRACKS, type IslandPanelTab, type PreviewTrack } from "../../store";
import { SourceBadge } from "../player/SourceBadge";

interface ExtendedViewProps {
  track: PreviewTrack;
  isPlaying: boolean;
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
  track,
  isPlaying,
  activePanel,
  onSelectPanel,
  onTogglePlay,
  onPrev,
  onNext,
  onCollapse,
  onSearchFocusChange,
}: ExtendedViewProps) {
  const [searchQuery, setSearchQuery] = useState("");

  const filteredPreview = M1_PREVIEW_TRACKS.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return true;
    }
    return (
      item.title.toLowerCase().includes(q) ||
      item.artist.toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex h-full w-full flex-col px-4 py-3">
      {/* Compact Header Player Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15"
            style={{ background: track.artGradient }}
          >
            <Music className="h-4 w-4 text-white/95" strokeWidth={1.8} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-white">
                {track.title}
              </span>
              <SourceBadge provider={track.provider} variant="dot" />
            </div>
            <p className="truncate text-[10px] text-slate-200/80">{track.artist}</p>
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

      {/* Lower Panel Content (Milestone 1 Placeholders — wired in M2 & M4) */}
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
            <div className="flex flex-1 flex-col gap-1 overflow-y-auto pr-1">
              {filteredPreview.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-lg px-2 py-1 text-xs hover:bg-white/10"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-white/95">{item.title}</p>
                    <p className="truncate text-[10px] text-slate-200/75">{item.artist}</p>
                  </div>
                  <SourceBadge provider={item.provider} variant="pill" />
                </div>
              ))}
            </div>
          </div>
        )}

        {activePanel === "LYRICS" && (
          <div className="flex h-full flex-col justify-center gap-1.5 rounded-xl bg-black/20 px-4 text-center">
            <p className="text-xs font-medium text-white/95">
              Synced Lyrics Preview — {track.title}
            </p>
            <p className="text-[11px] text-slate-200/75">
              LRCLIB & real-time timestamp highlighting arrive in Milestone 4 (WBS-4.2).
            </p>
          </div>
        )}

        {activePanel === "QUEUE" && (
          <div className="flex h-full flex-col gap-1 overflow-y-auto pr-1">
            {M1_PREVIEW_TRACKS.map((item, idx) => (
              <div
                key={item.id}
                className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                  item.id === track.id ? "bg-white/15" : "hover:bg-white/10"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-3 font-mono text-[10px] text-slate-300/80">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-white/95">{item.title}</p>
                    <p className="truncate text-[10px] text-slate-200/75">{item.artist}</p>
                  </div>
                </div>
                <SourceBadge provider={item.provider} variant="dot" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
