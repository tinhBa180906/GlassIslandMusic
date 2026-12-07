import { useRef, type WheelEvent } from "react";
import {
  Calendar,
  Camera,
  Cat,
  CheckSquare,
  ChevronUp,
  ClipboardList,
  CloudSun,
  FolderInput,
  LayoutGrid,
  ListMusic,
  Mic2,
  Moon,
  Pause,
  Play,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  StickyNote,
  Sun,
  Timer,
  Wand2,
} from "lucide-react";
import { openSettings } from "../../ipc";
import type { IslandPanelTab, ThemeMode } from "../../store";
import type { PlaybackSnapshot } from "../../types";
import { AppsPanel } from "../panels/AppsPanel";
import { CalendarPanel } from "../panels/CalendarPanel";
import { CapturePanel } from "../panels/CapturePanel";
import { ClipboardPanel } from "../panels/ClipboardPanel";
import { ControlCenterPanel } from "../panels/ControlCenterPanel";
import { NotesPanel } from "../panels/NotesPanel";
import { QueuePanel } from "../panels/QueuePanel";
import { QuickSearchPanel } from "../panels/QuickSearchPanel";
import { ShelfPanel } from "../panels/ShelfPanel";
import { SyncedLyricsPanel } from "../panels/SyncedLyricsPanel";
import { TextToolsPanel } from "../panels/TextToolsPanel";
import { TimerPanel } from "../panels/TimerPanel";
import { TodoPanel } from "../panels/TodoPanel";
import { WeatherPanel } from "../panels/WeatherPanel";
import { SourceBadge } from "../player/SourceBadge";
import { InlineSplitPillBadge } from "./SplitPill";
import type { SplitActivityEvent } from "./splitPillLogic";
import { VinylArtwork } from "./VinylArtwork";

interface ExtendedViewProps {
  snapshot: PlaybackSnapshot;
  activePanel: IslandPanelTab;
  primaryColor: string;
  secondaryColor: string;
  hasIncompleteTodos: boolean;
  hasRunningTimer: boolean;
  stagedFilesCount?: number;
  themeMode: ThemeMode;
  petEnabled: boolean;
  splitActivity?: SplitActivityEvent | null;
  onSelectPanel: (panel: IslandPanelTab) => void;
  onToggleThemeMode: () => void;
  onTogglePetEnabled: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onCollapse: () => void;
  onSearchFocusChange: (focused: boolean) => void;
}

const PANEL_TABS: ReadonlyArray<{ id: IslandPanelTab; label: string }> = [
  { id: "APPS", label: "Apps" },
  { id: "SEARCH", label: "Search" },
  { id: "LYRICS", label: "Lyrics" },
  { id: "QUEUE", label: "Queue" },
  { id: "TODO", label: "Todo" },
  { id: "CALENDAR", label: "Cal" },
  { id: "TIMER", label: "Timer" },
  { id: "WEATHER", label: "Weather" },
  { id: "CLIPBOARD", label: "Clip" },
  { id: "TEXT_TOOLS", label: "Text" },
  { id: "NOTES", label: "Notes" },
  { id: "CAPTURE", label: "Cap" },
  { id: "SHELF", label: "Shelf" },
  { id: "CONTROLS", label: "Ctrl" },
];

export function ExtendedView({
  snapshot,
  activePanel,
  primaryColor,
  secondaryColor,
  hasIncompleteTodos,
  hasRunningTimer,
  stagedFilesCount = 0,
  themeMode,
  petEnabled,
  splitActivity = null,
  onSelectPanel,
  onToggleThemeMode,
  onTogglePetEnabled,
  onTogglePlay,
  onPrev,
  onNext,
  onCollapse,
  onSearchFocusChange,
}: ExtendedViewProps) {
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const track = snapshot.current_track;
  const artGradient = `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`;
  const isBuffering = snapshot.status === "BUFFERING";
  const isPlaying = snapshot.status === "PLAYING" || isBuffering;

  const handleTabStripWheel = (event: WheelEvent<HTMLDivElement>) => {
    const el = tabStripRef.current;
    if (!el || Math.abs(event.deltaY) < 1) return;
    el.scrollLeft += event.deltaY;
  };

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
            className="island-play-btn flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white text-slate-950 transition-transform hover:scale-105 active:scale-90"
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

      {/* Unified Sleek Top Icon Tab Strip (scrollbar-free + wheel scroll) + Quick Actions */}
      <div className="mt-2 flex items-center justify-between gap-1">
        <div
          ref={tabStripRef}
          onWheel={handleTabStripWheel}
          className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
        >
          {PANEL_TABS.map((tab) => {
            const active = activePanel === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                title={tab.label}
                aria-label={tab.label}
                onClick={() => onSelectPanel(tab.id)}
                className={`relative inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-1.5 py-1 text-[10px] font-medium transition-colors ${
                  active
                    ? "bg-white/20 px-2 text-white"
                    : "text-slate-200/75 hover:bg-white/10 hover:text-white"
                }`}
              >
                {tab.id === "APPS" && <LayoutGrid className="h-3 w-3" />}
                {tab.id === "SEARCH" && <Search className="h-3 w-3" />}
                {tab.id === "LYRICS" && <Mic2 className="h-3 w-3" />}
                {tab.id === "QUEUE" && <ListMusic className="h-3 w-3" />}
                {tab.id === "TODO" && <CheckSquare className="h-3 w-3" />}
                {tab.id === "CALENDAR" && <Calendar className="h-3 w-3" />}
                {tab.id === "TIMER" && <Timer className="h-3 w-3" />}
                {tab.id === "WEATHER" && <CloudSun className="h-3 w-3" />}
                {tab.id === "CLIPBOARD" && <ClipboardList className="h-3 w-3" />}
                {tab.id === "TEXT_TOOLS" && <Wand2 className="h-3 w-3" />}
                {tab.id === "NOTES" && <StickyNote className="h-3 w-3" />}
                {tab.id === "CAPTURE" && <Camera className="h-3 w-3" />}
                {tab.id === "SHELF" && <FolderInput className="h-3 w-3" />}
                {tab.id === "CONTROLS" && <SlidersHorizontal className="h-3 w-3" />}
                {active && <span>{tab.label}</span>}
                {tab.id === "TODO" && hasIncompleteTodos && (
                  <span
                    style={{ backgroundColor: primaryColor }}
                    className="h-1.5 w-1.5 rounded-full"
                  />
                )}
                {tab.id === "TIMER" && hasRunningTimer && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                )}
                {tab.id === "SHELF" && stagedFilesCount > 0 && (
                  <span
                    style={{ backgroundColor: primaryColor }}
                    className="rounded-full px-1 font-mono text-[8.5px] font-bold text-slate-950"
                  >
                    {stagedFilesCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={onToggleThemeMode}
            title={
              themeMode === "dark"
                ? "Switch to Light Glass"
                : "Switch to Dark Glass"
            }
            aria-label="Toggle Light or Dark Glass Theme"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            {themeMode === "dark" ? (
              <Sun className="h-3 w-3" />
            ) : (
              <Moon className="h-3 w-3" />
            )}
          </button>
          <button
            type="button"
            onClick={onTogglePetEnabled}
            title={petEnabled ? "Hide Notch Pet" : "Show Notch Pet"}
            aria-label="Toggle Notch Companion Pet"
            className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 ${
              petEnabled ? "text-white/85" : "text-white/40"
            }`}
          >
            <Cat className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              void openSettings().catch(() => {
                // Non-Tauri browser preview
              });
            }}
            title="Settings & Accounts"
            aria-label="Open Settings"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Settings className="h-3 w-3" />
          </button>
        </div>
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

        {activePanel === "TODO" && (
          <TodoPanel
            primaryColor={primaryColor}
            onInputFocusChange={onSearchFocusChange}
          />
        )}

        {activePanel === "CALENDAR" && (
          <CalendarPanel
            primaryColor={primaryColor}
            onInputFocusChange={onSearchFocusChange}
          />
        )}

        {activePanel === "TIMER" && (
          <TimerPanel
            primaryColor={primaryColor}
            secondaryColor={secondaryColor}
            onInputFocusChange={onSearchFocusChange}
          />
        )}

        {activePanel === "WEATHER" && (
          <WeatherPanel
            primaryColor={primaryColor}
            secondaryColor={secondaryColor}
            onInputFocusChange={onSearchFocusChange}
          />
        )}

        {activePanel === "APPS" && (
          <AppsPanel
            primaryColor={primaryColor}
            secondaryColor={secondaryColor}
            onCollapse={onCollapse}
            onInputFocusChange={onSearchFocusChange}
          />
        )}

        {activePanel === "CLIPBOARD" && (
          <ClipboardPanel
            primaryColor={primaryColor}
            onSelectPanel={onSelectPanel}
            onInputFocusChange={onSearchFocusChange}
          />
        )}

        {activePanel === "TEXT_TOOLS" && (
          <TextToolsPanel
            primaryColor={primaryColor}
            onInputFocusChange={onSearchFocusChange}
          />
        )}

        {activePanel === "NOTES" && (
          <NotesPanel
            primaryColor={primaryColor}
            onInputFocusChange={onSearchFocusChange}
          />
        )}

        {activePanel === "CAPTURE" && (
          <CapturePanel primaryColor={primaryColor} />
        )}

        {activePanel === "SHELF" && <ShelfPanel primaryColor={primaryColor} />}

        {activePanel === "CONTROLS" && (
          <ControlCenterPanel primaryColor={primaryColor} />
        )}
      </div>
    </div>
  );
}
