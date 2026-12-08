import { Cat, ChevronUp, Moon, Settings, Sun } from "lucide-react";
import type { LiveClockSnapshot } from "../../hooks/useLiveClock";
import { openSettings } from "../../ipc";
import type { IslandPanelTab, ThemeMode } from "../../store";
import { DOCK_TABS, getSourceAccentColor } from "../../utils/mediaSyncLogic";
import { InlineSplitPillBadge } from "./SplitPill";
import type { SplitActivityEvent } from "./splitPillLogic";

interface TopStatusHeaderProps {
  activeTab: IslandPanelTab;
  sourceName: string;
  hasMediaSession: boolean;
  clock: LiveClockSnapshot;
  themeMode: ThemeMode;
  petEnabled: boolean;
  splitActivity?: SplitActivityEvent | null;
  onToggleThemeMode: () => void;
  onTogglePetEnabled: () => void;
  onCollapse: () => void;
}

/**
 * Clean, consistent Top Status Header Strip across Expanded & Extended notch views.
 * Left: Active page title + live source app badge (when on Music).
 * Right: `Weekday DD Mon · HH:MM` pill + Theme, Pet, Collapse, and Settings controls.
 */
export function TopStatusHeader({
  activeTab,
  sourceName,
  hasMediaSession,
  clock,
  themeMode,
  petEnabled,
  splitActivity = null,
  onToggleThemeMode,
  onTogglePetEnabled,
  onCollapse,
}: TopStatusHeaderProps) {
  const tabMeta = DOCK_TABS.find((t) => t.id === activeTab);
  const pageTitle = tabMeta?.label ?? "Music";
  const sourceColor = getSourceAccentColor(sourceName);

  return (
    <header className="flex h-7 shrink-0 items-center justify-between gap-2 px-3.5 pt-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-[11px] font-semibold tracking-tight text-white/95">
          {pageTitle}
        </span>
        {activeTab === "MUSIC" && hasMediaSession && (
          <span
            style={{
              borderColor: `${sourceColor}44`,
              backgroundColor: `${sourceColor}1c`,
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-medium text-white/90"
          >
            <span
              aria-hidden="true"
              style={{ backgroundColor: sourceColor }}
              className="h-1.5 w-1.5 rounded-full"
            />
            {sourceName}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <InlineSplitPillBadge activity={splitActivity} />
        <span className="rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] font-medium text-white/80">
          {clock.dateShort} ·{" "}
          <span className="font-mono tabular-nums text-white/95">
            {clock.time}
          </span>
        </span>
        <button
          type="button"
          onClick={onToggleThemeMode}
          title={
            themeMode === "dark"
              ? "Switch to Light Glass"
              : "Switch to Dark Glass"
          }
          aria-label="Toggle Light or Dark Glass Theme"
          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/15 hover:text-white active:scale-90"
        >
          {themeMode === "dark" ? (
            <Sun className="h-3 w-3" strokeWidth={1.85} />
          ) : (
            <Moon className="h-3 w-3" strokeWidth={1.85} />
          )}
        </button>
        <button
          type="button"
          onClick={onTogglePetEnabled}
          title={petEnabled ? "Hide Notch Pet" : "Show Notch Pet"}
          aria-label="Toggle Notch Pet"
          className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/15 active:scale-90 ${
            petEnabled ? "text-white/85" : "text-white/40"
          }`}
        >
          <Cat className="h-3 w-3" strokeWidth={1.85} />
        </button>
        <button
          type="button"
          onClick={onCollapse}
          title="Collapse (Esc)"
          aria-label="Collapse notch"
          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/15 hover:text-white active:scale-90"
        >
          <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
        <button
          type="button"
          onClick={() => {
            void openSettings().catch(() => {});
          }}
          title="Settings"
          aria-label="Open Settings"
          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/15 hover:text-white active:scale-90"
        >
          <Settings className="h-3 w-3" strokeWidth={1.85} />
        </button>
      </div>
    </header>
  );
}
