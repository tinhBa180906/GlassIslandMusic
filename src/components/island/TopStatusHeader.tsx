import { useEffect, useState } from "react";
import {
  Bell,
  ChevronUp,
  Mic,
  MicOff,
  Moon,
  Settings,
  Sun,
  Zap,
} from "lucide-react";
import type { LiveClockSnapshot } from "../../hooks/useLiveClock";
import {
  openSettings,
  systemGetPcTelemetry,
  type BatteryTelemetry,
} from "../../ipc";
import {
  useHudStore,
  usePrivacyStore,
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
  topEdgeDragEnabled?: boolean;
  isDraggingTopEdge?: boolean;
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
  topEdgeDragEnabled = false,
  isDraggingTopEdge = false,
  onToggleThemeMode,
  onTogglePetEnabled,
  onCollapse,
}: TopStatusHeaderProps) {
  const tabMeta = DOCK_TABS.find((t) => t.id === activeTab);
  const pageTitle =
    activeTab === "NOTIFICATIONS" ? "Notifications" : (tabMeta?.label ?? "Music");
  const sourceColor = getSourceAccentColor(sourceName);
  const activeHud = useHudStore((s) => s.activeHud);
  const unreadCount = useHudStore((s) => s.unreadCount);
  const showHeaderBatteryPill = useUiStore((s) => s.showHeaderBatteryPill);
  const privacyIndicatorEnabled = useUiStore((s) => s.privacyIndicatorEnabled);
  const micActive = usePrivacyStore((s) => s.micActive);
  const cameraActive = usePrivacyStore((s) => s.cameraActive);
  const micMuted = usePrivacyStore((s) => s.micMuted);
  const micApps = usePrivacyStore((s) => s.micApps);
  const cameraApps = usePrivacyStore((s) => s.cameraApps);
  const toggleMicMute = usePrivacyStore((s) => s.toggleMicMute);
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

  const isLight = themeMode === "light";
  const batPercent = battery?.percent ?? 100;
  const batFillColor = battery?.is_charging
    ? isLight
      ? "rgba(16, 185, 129, 0.45)"
      : "rgba(134, 239, 172, 0.42)"
    : batPercent <= 15
      ? "rgba(252, 165, 165, 0.55)"
      : batPercent <= 30
        ? "rgba(253, 224, 71, 0.45)"
        : isLight
          ? "rgba(15, 23, 42, 0.38)"
          : "rgba(255, 255, 255, 0.42)";

  const chromePillClass = isLight
    ? "border border-slate-900/[0.09] bg-slate-900/[0.05]"
    : "border border-white/[0.07] bg-white/[0.05]";
  const actionBtnClass = isLight
    ? "text-slate-700 hover:bg-slate-900/[0.08] hover:text-slate-950"
    : "text-white/70 hover:bg-white/15 hover:text-white";

  return (
    <header
      data-top-edge-drag-handle="true"
      className={`flex h-7 shrink-0 items-center justify-between gap-2 px-3.5 pt-1.5 select-none ${
        topEdgeDragEnabled
          ? isDraggingTopEdge
            ? "cursor-grabbing"
            : "cursor-grab"
          : ""
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`truncate text-[11px] font-semibold tracking-tight ${
            isLight ? "text-slate-900" : "text-white/95"
          }`}
        >
          {pageTitle}
        </span>
        {activeTab === "MUSIC" && hasMediaSession && (
          <span
            style={{
              borderColor: `${sourceColor}44`,
              backgroundColor: isLight ? `${sourceColor}18` : `${sourceColor}1c`,
            }}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-medium ${
              isLight ? "text-slate-800" : "text-white/90"
            }`}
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
            className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-mono text-[9.5px] font-medium tabular-nums ${chromePillClass} ${
              isLight ? "text-slate-700/70" : "text-white/60"
            }`}
          >
            <span
              className={`relative flex h-2.5 w-4 items-center rounded-[3px] border p-[1px] ${
                isLight ? "border-slate-700/35" : "border-white/35"
              }`}
            >
              <span
                style={{
                  width: `${Math.max(8, Math.min(100, battery.percent))}%`,
                  backgroundColor: batFillColor,
                }}
                className="h-full rounded-[1.5px] transition-all duration-300"
              />
            </span>
            {battery.is_charging && (
              <Zap
                className={`h-2.5 w-2.5 ${
                  isLight ? "text-emerald-700/70" : "text-emerald-200/65"
                }`}
                strokeWidth={2}
              />
            )}
            <span>{battery.percent}%</span>
          </span>
        )}
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${chromePillClass} ${
            isLight ? "text-slate-700/75" : "text-white/75"
          }`}
        >
          {clock.dateShort} ·{" "}
          <span
            className={`font-mono tabular-nums ${
              isLight ? "text-slate-900/85" : "text-white/90"
            }`}
          >
            {clock.time}
          </span>
        </span>
        <button
          type="button"
          onClick={() => void toggleMicMute()}
          title={
            [
              cameraActive ? `Camera: ${cameraApps.join(", ") || "Active"}` : null,
              micActive ? `Mic: ${micApps.join(", ") || "Active"}` : null,
              micMuted ? "Click to Unmute Mic" : "Click to Mute Mic",
            ]
              .filter(Boolean)
              .join(" · ")
          }
          aria-label={micMuted ? "Unmute Microphone" : "Mute Microphone"}
          className={`inline-flex h-5 cursor-pointer items-center gap-1 rounded-full px-1.5 transition-colors active:scale-90 ${
            micMuted
              ? isLight
                ? "bg-rose-500/15 text-rose-600 hover:bg-rose-500/25"
                : "bg-rose-500/22 text-rose-300 hover:bg-rose-500/32"
              : privacyIndicatorEnabled && (cameraActive || micActive)
                ? isLight
                  ? "bg-slate-900/[0.08] text-slate-800 hover:bg-slate-900/[0.14]"
                  : "bg-white/12 text-white hover:bg-white/20"
                : actionBtnClass
          }`}
        >
          {privacyIndicatorEnabled && cameraActive && (
            <span className="h-1.5 w-1.5 rounded-full bg-[#30D158] shadow-[0_0_5px_rgba(48,209,88,0.85)]" />
          )}
          {privacyIndicatorEnabled && micActive && !micMuted && (
            <span className="h-1.5 w-1.5 rounded-full bg-[#FF9F0A] shadow-[0_0_5px_rgba(255,159,10,0.85)]" />
          )}
          {micMuted ? (
            <MicOff className="h-3 w-3" strokeWidth={2} />
          ) : (
            <Mic className="h-3 w-3" strokeWidth={1.9} />
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            useHudStore.getState().markAllNotificationsRead();
            useUiStore.getState().openPanel("NOTIFICATIONS");
          }}
          title={
            unreadCount > 0
              ? `${unreadCount} unread notification${unreadCount > 1 ? "s" : ""}`
              : "Notifications"
          }
          aria-label="Open Notifications"
          className={`relative flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors active:scale-90 ${
            activeTab === "NOTIFICATIONS" || unreadCount > 0
              ? isLight
                ? "text-sky-600 hover:bg-slate-900/[0.08]"
                : "text-sky-300 hover:bg-white/15"
              : actionBtnClass
          }`}
        >
          <Bell className="h-3 w-3" strokeWidth={1.9} />
          {unreadCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 flex h-3 min-w-[12px] items-center justify-center rounded-full bg-sky-400 px-0.5 font-mono text-[7.5px] font-bold text-slate-950 shadow-[0_0_6px_rgba(56,189,248,0.8)]"
            >
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={onToggleThemeMode}
          title={
            themeMode === "dark"
              ? "Switch to Light Mode"
              : "Switch to Dark Mode"
          }
          aria-label="Toggle Light or Dark Theme"
          className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors active:scale-90 ${actionBtnClass}`}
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
          className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors active:scale-90 ${actionBtnClass}`}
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
          className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors active:scale-90 ${actionBtnClass}`}
        >
          <Settings className="h-3 w-3" strokeWidth={1.85} />
        </button>
      </div>
    </header>
  );
}
