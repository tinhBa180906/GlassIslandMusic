import type { LiveClockSnapshot } from "../../hooks/useLiveClock";
import type { SystemMediaState } from "../../ipc";
import type { IslandPanelTab, ThemeMode } from "../../store";
import { AppsPanel } from "../panels/AppsPanel";
import { CalendarPanel } from "../panels/CalendarPanel";
import { CapturePanel } from "../panels/CapturePanel";
import { ClipboardPanel } from "../panels/ClipboardPanel";
import { ControlCenterPanel } from "../panels/ControlCenterPanel";
import { NotesPanel } from "../panels/NotesPanel";
import { NotificationsPanel } from "../panels/NotificationsPanel";
import { ShelfPanel } from "../panels/ShelfPanel";
import { SyncedLyricsPanel } from "../panels/SyncedLyricsPanel";
import { SystemMonitorPanel } from "../panels/SystemMonitorPanel";
import { TextToolsPanel } from "../panels/TextToolsPanel";
import { TimerPanel } from "../panels/TimerPanel";
import { TodoPanel } from "../panels/TodoPanel";
import { WeatherPanel } from "../panels/WeatherPanel";
import { BottomDockBar } from "./BottomDockBar";
import type { SplitActivityEvent } from "./splitPillLogic";
import { TopStatusHeader } from "./TopStatusHeader";

interface ExtendedViewProps {
  media: SystemMediaState;
  activePanel: IslandPanelTab;
  clock: LiveClockSnapshot;
  primaryColor: string;
  secondaryColor: string;
  hasIncompleteTodos: boolean;
  hasRunningTimer: boolean;
  stagedFilesCount?: number;
  themeMode: ThemeMode;
  petEnabled: boolean;
  splitActivity?: SplitActivityEvent | null;
  onSelectPanel: (panel: IslandPanelTab) => void;
  onDockRevealedChange?: (revealed: boolean) => void;
  onToggleThemeMode: () => void;
  onTogglePetEnabled: () => void;
  onCollapse: () => void;
  onSearchFocusChange: (focused: boolean) => void;
}

/**
 * Nusa-inspired Extended Notch Shelf (`544x316`) featuring:
 * - Clean Top Status Header Strip
 * - 180ms directional fade-slide panel content stage
 * - Frosted Bottom Icon Dock switcher (Search & Queue cleanly removed)
 */
export function ExtendedView({
  media,
  activePanel,
  clock,
  primaryColor,
  secondaryColor,
  hasIncompleteTodos,
  hasRunningTimer,
  stagedFilesCount = 0,
  themeMode,
  petEnabled,
  splitActivity = null,
  onSelectPanel,
  onDockRevealedChange,
  onToggleThemeMode,
  onTogglePetEnabled,
  onCollapse,
  onSearchFocusChange,
}: ExtendedViewProps) {
  return (
    <div className="relative flex h-full w-full flex-col">
      {/* Top Status Header Strip */}
      <TopStatusHeader
        activeTab={activePanel}
        sourceName={media.source_name}
        hasMediaSession={media.has_session && Boolean(media.title.trim())}
        clock={clock}
        themeMode={themeMode}
        petEnabled={petEnabled}
        splitActivity={splitActivity}
        onToggleThemeMode={onToggleThemeMode}
        onTogglePetEnabled={onTogglePetEnabled}
        onCollapse={onCollapse}
      />

      {/* Panel Content Stage with smooth 180ms directional fade-slide transition */}
      <div
        key={activePanel}
        className="dock-panel-enter min-h-0 flex-1 overflow-hidden px-3.5 py-2"
      >
        {activePanel === "LYRICS" && <SyncedLyricsPanel />}

        {activePanel === "SYSTEM" && <SystemMonitorPanel />}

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

        {activePanel === "NOTIFICATIONS" && (
          <NotificationsPanel primaryColor={primaryColor} />
        )}
      </div>

      {/* Non-overlapping Expandable Bottom Dock Footer Drawer */}
      <BottomDockBar
        activeTab={activePanel}
        primaryColor={primaryColor}
        themeMode={themeMode}
        hasIncompleteTodos={hasIncompleteTodos}
        hasRunningTimer={hasRunningTimer}
        stagedFilesCount={stagedFilesCount}
        onSelectTab={onSelectPanel}
        onRevealedChange={onDockRevealedChange}
      />
    </div>
  );
}
