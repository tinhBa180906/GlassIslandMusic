import { useEffect, useState } from "react";
import { ChevronUp, Moon, Settings, Sun, Zap } from "lucide-react";
import type { LiveClockSnapshot } from "../../hooks/useLiveClock";
import {
  openSettings,
  systemGetPcTelemetry,
  type BatteryTelemetry,
} from "../../ipc";
import {
  useHudStore,
  useUiStore,
  type IslandPanelTab,
  type ThemeMode,
} from "../../store";
import { DOCK_TABS, getSourceAccentColor } from "../../utils/mediaSyncLogic";
import { MiniPetEmblem } from "./MiniPetEmblem";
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
  const activeHud = useHudStore((s) => s.activeHud);
  const showHeaderBatteryPill = useUiStore((s) => s.showHeaderBatteryPill);
  const [battery, setBattery] = useState<BatteryTelemetry | null>(null);

  useEffect(() => {
    let cancelled = false;
    const pollBattery = () => {
      void systemGetPcTelemetry()
        .then((res) => {
          if (!cancelled) {
            setBattery(res.battery);
          }
        })
        .catch(() => {});
    };
    pollBattery();
    const id = window.setInterval(pollBattery, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  // Immediate refresh when OS charger plug/unplug HUD fires
  useEffect(() => {
    if (activeHud?.kind !== "power") return;
    setBattery((prev) => ({
      has_battery: true,
      percent: activeHud.value ?? prev?.percent ?? 100,
      is_charging: Boolean(activeHud.active),
      is_plugged_in: Boolean(activeHud.active),
      remaining_minutes: prev?.remaining_minutes ?? null,
    }));
  }, [activeHud]);

  const batFillColor = battery?.is_charging
    ? "#34D399"
    : (battery?.percent ?? 100) <= 18
      ? "#FB7185"
      : (battery?.percent ?? 100) <= 35
        ? "#FBBF24"
        : "#34D399";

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
        {showHeaderBatteryPill && battery?.has_battery && (
          <span
            title={
              battery.is_charging
                ? `Charging (${battery.percent}%)`
                : `Battery ${battery.percent}%`
            }
            className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tabular-nums text-white/85"
          >
            <span className="relative flex h-2.5 w-4 items-center rounded-[3px] border border-white/40 p-[1px]">
              <span
                style={{
                  width: `${Math.max(8, Math.min(100, battery.percent))}%`,
                  backgroundColor: batFillColor,
                }}
                className="h-full rounded-[1.5px]"
              />
            </span>
            {battery.is_charging && (
              <Zap className="h-2.5 w-2.5 fill-emerald-300 text-emerald-300" />
            )}
            <span>{battery.percent}%</span>
          </span>
        )}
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
          className="flex h-5 cursor-pointer items-center justify-center rounded-full px-0.5 transition-transform hover:scale-105 active:scale-90"
        >
          <MiniPetEmblem
            themeMode={themeMode}
            active={petEnabled}
          />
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
