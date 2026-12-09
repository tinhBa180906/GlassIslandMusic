import type { IslandPanelTab } from "../../store";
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

interface ExtendedViewProps {
  activePanel: IslandPanelTab;
  primaryColor: string;
  secondaryColor: string;
  onSelectPanel: (panel: IslandPanelTab) => void;
  onCollapse: () => void;
  onSearchFocusChange: (focused: boolean) => void;
}

/**
 * Extended Utility Panel Stage (`HOTFIX-3.5.2`).
 * Rendered inside `DynamicIsland`'s single persistent open shell so `TopStatusHeader`
 * and `BottomDockBar` never unmount or stutter when switching between `MUSIC` and utility tabs.
 */
export function ExtendedView({
  activePanel,
  primaryColor,
  secondaryColor,
  onSelectPanel,
  onCollapse,
  onSearchFocusChange,
}: ExtendedViewProps) {
  return (
    <div className="h-full w-full overflow-hidden px-3.5 py-2">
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
  );
}
