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
import { useUiStore, type IslandPanelTab, type ThemeMode } from "../../store";
import { getVisibleDockTabs, type DockTabId } from "../../utils/mediaSyncLogic";

interface BottomDockBarProps {
  activeTab: IslandPanelTab;
  primaryColor: string;
  themeMode: ThemeMode;
  hasIncompleteTodos: boolean;
  hasRunningTimer: boolean;
  stagedFilesCount: number;
  onSelectTab: (tab: IslandPanelTab) => void;
  onRevealedChange?: (revealed: boolean) => void;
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
 * Non-overlapping expandable Bottom Icon Dock footer drawer (`shrink-0`, strictly below panel content).
 * - Collapsed (`autoHideBottomDock === true`, not hovered): `14px` strip with centered `36×3px` pill.
 * - Revealed (hovered or pinned): smoothly expands downward to `42px` (`190ms cubic-bezier(0.22, 1, 0.36, 1)`)
 *   with `260ms` mouse-leave grace and frosted glass tooltips positioned cleanly above hovered icons.
 */
export function BottomDockBar({
  activeTab,
  primaryColor,
  themeMode,
  hasIncompleteTodos,
  hasRunningTimer,
  stagedFilesCount,
  onSelectTab,
  onRevealedChange,
}: BottomDockBarProps) {
  const autoHideBottomDock = useUiStore((s) => s.autoHideBottomDock);
  const hiddenDockTabs = useUiStore((s) => s.hiddenDockTabs);
  const surfaceStyle = useUiStore((s) => s.surfaceStyle);
  const isPitchBlack = surfaceStyle === "pitch_black";
  const isPureLiquid = surfaceStyle === "liquid";

  const [revealed, setRevealed] = useState(false);
  const [hoveredTabId, setHoveredTabId] = useState<DockTabId | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const onRevealedChangeRef = useRef(onRevealedChange);
  onRevealedChangeRef.current = onRevealedChange;

  const visibleTabs = getVisibleDockTabs(hiddenDockTabs);
  const isOpen = !autoHideBottomDock || revealed;
  const isLight = themeMode === "light";

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  useEffect(() => {
    onRevealedChangeRef.current?.(isOpen);
  }, [isOpen]);

  useEffect(() => {
    return () => {
      clearHideTimer();
      onRevealedChangeRef.current?.(false);
    };
  }, []);

  const handleZoneEnter = () => {
    clearHideTimer();
    setRevealed(true);
  };

  const handleZoneLeave = () => {
    setHoveredTabId(null);
    if (!autoHideBottomDock) {
      return;
    }
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setRevealed(false);
    }, 260);
  };

  return (
    <div
      onPointerEnter={handleZoneEnter}
      onPointerLeave={handleZoneLeave}
      style={{
        height: isOpen ? 42 : 14,
        transition: "height 190ms cubic-bezier(0.22, 1, 0.36, 1)",
      }}
      className={`relative z-20 flex w-full shrink-0 flex-col items-center justify-center ${
        isOpen
          ? isLight || isPitchBlack || isPureLiquid
            ? "overflow-visible bg-transparent px-2.5"
            : "overflow-visible border-t border-white/[0.07] bg-white/[0.025] px-2.5"
          : "overflow-hidden bg-transparent pt-0.5 pb-1.5"
      }`}
    >
      {/* Subtle centered indicator pill strictly below content when tucked */}
      {autoHideBottomDock && (
        <span
          aria-hidden="true"
          style={{
            backgroundColor: isLight
              ? "rgba(15, 23, 42, 0.30)"
              : isPureLiquid
                ? "rgba(255, 255, 255, 0.58)"
                : isPitchBlack
                  ? "rgba(255, 255, 255, 0.45)"
                  : "rgba(255, 255, 255, 0.36)",
            boxShadow:
              isLight || isPureLiquid
                ? undefined
                : isPitchBlack
                  ? `0 0 8px ${primaryColor}88`
                  : `0 0 8px ${primaryColor}40`,
            opacity: isOpen ? 0 : 1,
            transition: "opacity 150ms ease",
          }}
          className="pointer-events-none h-[3px] w-[36px] rounded-full"
        />
      )}

      {/* Expandable icon row fading in smoothly inside the 42px drawer */}
      <nav
        aria-label="Notch dock navigation"
        aria-hidden={!isOpen}
        style={{
          opacity: isOpen ? 1 : 0,
          transform: isOpen ? "translateY(0px)" : "translateY(-4px)",
          transition:
            "opacity 170ms ease, transform 190ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
        className={`absolute inset-0 flex items-center justify-center px-2.5 ${
          isOpen ? "pointer-events-auto" : "pointer-events-none"
        }`}
      >
        <div
          className={`flex items-center justify-center gap-1 ${
            isPureLiquid
              ? isLight
                ? "rounded-full border border-white/65 bg-white/38 px-1.5 py-0.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.82),0_4px_12px_rgba(15,23,42,0.10)]"
                : "rounded-full border border-white/26 bg-white/[0.12] px-1.5 py-0.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.40),0_4px_14px_rgba(0,0,0,0.24)]"
              : isLight
                ? "rounded-full border border-slate-900/[0.10] bg-slate-900/[0.06] px-1.5 py-0.5"
                : isPitchBlack
                  ? "rounded-full border border-white/[0.10] bg-black/25 px-1.5 py-0.5"
                  : ""
          }`}
        >
        {visibleTabs.map((tab) => {
          const active = activeTab === tab.id;
          const isTooltipVisible = hoveredTabId === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-label={tab.title}
              aria-current={active ? "page" : undefined}
              onPointerEnter={() => setHoveredTabId(tab.id)}
              onPointerLeave={() =>
                setHoveredTabId((prev) => (prev === tab.id ? null : prev))
              }
              onFocus={() => setHoveredTabId(tab.id)}
              onBlur={() =>
                setHoveredTabId((prev) => (prev === tab.id ? null : prev))
              }
              onClick={() => {
                clearHideTimer();
                setRevealed(true);
                onSelectTab(tab.id);
              }}
              className={`relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-all duration-150 active:scale-90 ${
                active
                  ? isPureLiquid
                    ? isLight
                      ? "border border-white/80 bg-white/80 text-slate-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_2px_8px_rgba(15,23,42,0.12)]"
                      : "border border-white/38 bg-white/26 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]"
                    : isLight
                      ? "border border-slate-900/10 bg-white/90 text-slate-950 shadow-sm"
                      : "bg-white/[0.18] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
                  : isLight
                    ? "text-slate-600 hover:bg-slate-900/[0.08] hover:text-slate-950"
                    : "text-white/65 hover:bg-white/[0.10] hover:text-white/95"
              }`}
            >
              {isTooltipVisible && (
                <span
                  role="tooltip"
                  className={`pointer-events-none absolute bottom-full left-1/2 z-40 mb-1.5 -translate-x-1/2 rounded-full border px-2 py-0.5 text-[9.5px] font-medium whitespace-nowrap backdrop-blur-md ${
                    isLight
                      ? "border-slate-900/12 bg-white/95 text-slate-900 shadow-lg"
                      : "border-white/15 bg-[#0A0B0F]/92 text-white/95 shadow-md"
                  }`}
                >
                  {tab.label}
                </span>
              )}

              {renderDockIcon(tab.id)}

              {active && (
                <span
                  aria-hidden="true"
                  style={{
                    backgroundColor: isPureLiquid
                      ? isLight
                        ? "#0F172A"
                        : "#FFFFFF"
                      : primaryColor,
                    boxShadow: isPureLiquid
                      ? undefined
                      : `0 0 6px ${primaryColor}`,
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
        </div>
      </nav>
    </div>
  );
}
