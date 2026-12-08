import {
  Calendar,
  Camera,
  CheckSquare,
  ClipboardList,
  CloudSun,
  Cpu,
  FolderInput,
  LayoutGrid,
  Mic2,
  Music2,
  SlidersHorizontal,
  StickyNote,
  Timer,
  Wand2,
} from "lucide-react";
import type { IslandPanelTab } from "../../store";
import { DOCK_TABS, type DockTabId } from "../../utils/mediaSyncLogic";

interface BottomDockBarProps {
  activeTab: IslandPanelTab;
  primaryColor: string;
  hasIncompleteTodos: boolean;
  hasRunningTimer: boolean;
  stagedFilesCount: number;
  onSelectTab: (tab: IslandPanelTab) => void;
}

function renderDockIcon(id: DockTabId) {
  const cls = "h-[15px] w-[15px]";
  switch (id) {
    case "MUSIC":
      return <Music2 className={cls} strokeWidth={1.85} />;
    case "LYRICS":
      return <Mic2 className={cls} strokeWidth={1.85} />;
    case "APPS":
      return <LayoutGrid className={cls} strokeWidth={1.85} />;
    case "SYSTEM":
      return <Cpu className={cls} strokeWidth={1.85} />;
    case "WEATHER":
      return <CloudSun className={cls} strokeWidth={1.85} />;
    case "TODO":
      return <CheckSquare className={cls} strokeWidth={1.85} />;
    case "CALENDAR":
      return <Calendar className={cls} strokeWidth={1.85} />;
    case "TIMER":
      return <Timer className={cls} strokeWidth={1.85} />;
    case "CLIPBOARD":
      return <ClipboardList className={cls} strokeWidth={1.85} />;
    case "NOTES":
      return <StickyNote className={cls} strokeWidth={1.85} />;
    case "TEXT_TOOLS":
      return <Wand2 className={cls} strokeWidth={1.85} />;
    case "CAPTURE":
      return <Camera className={cls} strokeWidth={1.85} />;
    case "SHELF":
      return <FolderInput className={cls} strokeWidth={1.85} />;
    case "CONTROLS":
      return <SlidersHorizontal className={cls} strokeWidth={1.85} />;
  }
}

/**
 * Nusa-inspired frosted Bottom Icon Dock navigation rail (`36px`).
 * Displays crisp uniform stroke icons with luminous active pill capsule & palette indicator dot.
 */
export function BottomDockBar({
  activeTab,
  primaryColor,
  hasIncompleteTodos,
  hasRunningTimer,
  stagedFilesCount,
  onSelectTab,
}: BottomDockBarProps) {
  return (
    <nav
      aria-label="Notch dock navigation"
      className="mt-auto flex h-[36px] shrink-0 items-center justify-between gap-0.5 border-t border-white/[0.08] bg-white/[0.025] px-2.5"
    >
      {DOCK_TABS.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            title={tab.title}
            aria-label={tab.title}
            aria-current={active ? "page" : undefined}
            onClick={() => onSelectTab(tab.id)}
            className={`relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-all duration-150 active:scale-90 ${
              active
                ? "bg-white/[0.16] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
                : "text-white/60 hover:bg-white/[0.09] hover:text-white/95"
            }`}
          >
            {renderDockIcon(tab.id)}

            {/* Active palette accent dot */}
            {active && (
              <span
                aria-hidden="true"
                style={{
                  backgroundColor: primaryColor,
                  boxShadow: `0 0 6px ${primaryColor}`,
                }}
                className="absolute bottom-[2px] h-[3px] w-[3px] rounded-full"
              />
            )}

            {/* Live status badges */}
            {!active && tab.id === "TODO" && hasIncompleteTodos && (
              <span
                aria-hidden="true"
                style={{ backgroundColor: primaryColor }}
                className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full"
              />
            )}
            {!active && tab.id === "TIMER" && hasRunningTimer && (
              <span
                aria-hidden="true"
                className="absolute top-1 right-1 h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"
              />
            )}
            {tab.id === "SHELF" && stagedFilesCount > 0 && (
              <span
                aria-hidden="true"
                style={{ backgroundColor: primaryColor }}
                className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 font-mono text-[8px] font-bold text-slate-950"
              >
                {stagedFilesCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
