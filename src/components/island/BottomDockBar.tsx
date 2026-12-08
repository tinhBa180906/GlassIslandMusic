import { useEffect, useRef, useState } from "react";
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
import { useUiStore, type IslandPanelTab } from "../../store";
import { getVisibleDockTabs, type DockTabId } from "../../utils/mediaSyncLogic";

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
 * Nusa-inspired frosted Bottom Icon Dock navigation rail with smooth Auto-Hide hover reveal
 * (`autoHideBottomDock` default `true`, 260ms leave grace period) and Settings-customizable tabs.
 */
export function BottomDockBar({
  activeTab,
  primaryColor,
  hasIncompleteTodos,
  hasRunningTimer,
  stagedFilesCount,
  onSelectTab,
}: BottomDockBarProps) {
  const autoHideBottomDock = useUiStore((s) => s.autoHideBottomDock);
  const hiddenDockTabs = useUiStore((s) => s.hiddenDockTabs);

  const [revealed, setRevealed] = useState(false);
  const hideTimerRef = useRef<number | null>(null);

  const visibleTabs = getVisibleDockTabs(hiddenDockTabs);

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearHideTimer();
  }, []);

  const handleZoneEnter = () => {
    clearHideTimer();
    setRevealed(true);
  };

  const handleZoneLeave = () => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setRevealed(false);
    }, 260);
  };

  const dockButtons = (
    <nav
      aria-label="Notch dock navigation"
      className="flex items-center justify-center gap-1"
    >
      {visibleTabs.map((tab) => {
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

  // Pinned mode: fixed 36px frosted bottom rail
  if (!autoHideBottomDock) {
    return (
      <div className="mt-auto flex h-[36px] shrink-0 items-center justify-center border-t border-white/[0.08] bg-white/[0.025] px-2.5">
        {dockButtons}
      </div>
    );
  }

  // Auto-Hide mode: subtle centered indicator pill + 28px bottom hover trigger revealing floating frosted dock
  return (
    <div
      onPointerEnter={handleZoneEnter}
      onPointerLeave={handleZoneLeave}
      className="pointer-events-auto absolute inset-x-0 bottom-0 z-30 flex h-[28px] items-end justify-center pb-1.5"
    >
      {/* Delicate centered indicator pill when dock is tucked */}
      <span
        aria-hidden="true"
        style={{
          backgroundColor: "rgba(255, 255, 255, 0.45)",
          boxShadow: `0 0 8px ${primaryColor}55`,
          opacity: revealed ? 0 : 0.45,
          transition: "opacity 160ms ease",
        }}
        className="pointer-events-none h-[3px] w-[36px] rounded-full"
      />

      {/* Floating frosted dock overlay gliding smoothly up on hover */}
      <div
        style={{
          transform: revealed ? "translateY(0px)" : "translateY(14px)",
          opacity: revealed ? 1 : 0,
          transition:
            "transform 190ms cubic-bezier(0.22, 1, 0.36, 1), opacity 170ms ease",
        }}
        className={`absolute bottom-1.5 flex items-center justify-center rounded-full border border-white/15 bg-slate-950/88 px-2.5 py-1 shadow-[0_8px_24px_rgba(0,0,0,0.55)] backdrop-blur-xl ${
          revealed ? "pointer-events-auto" : "pointer-events-none"
        }`}
      >
        {dockButtons}
      </div>
    </div>
  );
}
