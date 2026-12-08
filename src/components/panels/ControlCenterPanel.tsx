import { useEffect, useState } from "react";
import {
  Bluetooth,
  LayoutPanelTop,
  Lock,
  Monitor,
  MonitorOff,
  Moon,
  PanelBottom,
  Power,
  Settings,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  Waves,
  Wifi,
} from "lucide-react";
import {
  openSettings,
  setGlassMode,
  systemDisplayOff,
  systemGetPcTelemetry,
  systemLockPc,
  systemOpenSettingsUri,
  systemSetBrightness,
  systemSleep,
  systemVolumeSet,
  systemVolumeToggleMute,
  windowSetDockedMode,
} from "../../ipc";
import { useUiStore } from "../../store";
import type { SystemVolumeState } from "../../types";
import { MiniPetEmblem } from "../island/MiniPetEmblem";

interface ControlCenterPanelProps {
  primaryColor: string;
}

const MS_SETTINGS_SHORTCUTS = [
  { label: "Wi-Fi", uri: "ms-settings:network-wifi", icon: Wifi },
  { label: "Bluetooth", uri: "ms-settings:bluetooth", icon: Bluetooth },
  { label: "Sound", uri: "ms-settings:sound", icon: Volume2 },
  { label: "Display", uri: "ms-settings:display", icon: Monitor },
  { label: "Power", uri: "ms-settings:powersleep", icon: Power },
] as const;

/**
 * macOS-grade sculpted Liquid-Glass Bento Control Center:
 * - Top Tier: Dual sculpted rounded sliders (Volume + Brightness)
 * - Middle Tier: 2 balanced Bento groups (Power Tiles + Quick Windows Settings)
 * - Bottom Strip: Signature Visual Toggles (Theme, Docked, Liquid/Eco, Pet, Wave, Auto-Hide Dock, Settings)
 */
export function ControlCenterPanel({ primaryColor }: ControlCenterPanelProps) {
  const themeMode = useUiStore((s) => s.themeMode);
  const waveEnabled = useUiStore((s) => s.waveEnabled);
  const petEnabled = useUiStore((s) => s.petEnabled);
  const notchStyle = useUiStore((s) => s.notchStyle);
  const autoHideBottomDock = useUiStore((s) => s.autoHideBottomDock);
  const ecoModeActive = useUiStore((s) => s.ecoModeActive);
  const toggleThemeMode = useUiStore((s) => s.toggleThemeMode);
  const toggleWaveEnabled = useUiStore((s) => s.toggleWaveEnabled);
  const togglePetEnabled = useUiStore((s) => s.togglePetEnabled);
  const toggleNotchStyle = useUiStore((s) => s.toggleNotchStyle);
  const toggleAutoHideBottomDock = useUiStore(
    (s) => s.toggleAutoHideBottomDock,
  );
  const setEcoModeActive = useUiStore((s) => s.setEcoModeActive);

  const [vol, setVol] = useState<SystemVolumeState>({
    volume_pct: 50,
    muted: false,
    supported: true,
  });
  const [brightness, setBrightness] = useState<number | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    "DISPLAY_OFF" | "SLEEP" | null
  >(null);

  useEffect(() => {
    void systemGetPcTelemetry()
      .then((t) => {
        setVol({
          volume_pct: t.volume_percent,
          muted: t.muted,
          supported: true,
        });
        setBrightness(t.brightness_supported ? t.brightness_percent : null);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!confirmAction) return;
    const id = window.setTimeout(() => setConfirmAction(null), 3500);
    return () => window.clearTimeout(id);
  }, [confirmAction]);

  const handleVolumeChange = (nextPct: number) => {
    setVol((prev) => ({ ...prev, volume_pct: nextPct, muted: false }));
    void systemVolumeSet(nextPct)
      .then((state) => setVol(state))
      .catch(() => {});
  };

  const handleToggleMute = () => {
    void systemVolumeToggleMute()
      .then((state) => setVol(state))
      .catch(() => {});
  };

  const handleBrightnessChange = (nextPct: number) => {
    setBrightness(nextPct);
    void systemSetBrightness(nextPct).catch(() => {});
  };

  const handleToggleGlass = () => {
    const nextEco = !ecoModeActive;
    setEcoModeActive(nextEco);
    void setGlassMode(nextEco ? "ECO" : "AUTO").catch(() => {});
  };

  const handleToggleNotchStyle = () => {
    const nextDocked = notchStyle !== "docked";
    toggleNotchStyle();
    void windowSetDockedMode(nextDocked).catch(() => {});
  };

  const displayVol = vol.muted ? 0 : vol.volume_pct;

  return (
    <div className="flex h-full flex-col justify-between gap-2 pb-4">
      {/* Top Tier: Dual Sculpted macOS-Style Pill Sliders */}
      <div className="grid grid-cols-2 gap-2">
        <div className="relative flex h-11 items-center gap-2 overflow-hidden rounded-2xl border border-white/[0.1] bg-white/[0.05] px-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]">
          <div
            aria-hidden="true"
            style={{
              width: `${displayVol}%`,
              background: vol.muted
                ? "rgba(251, 113, 133, 0.2)"
                : `linear-gradient(90deg, ${primaryColor}38 0%, rgba(56,189,248,0.42) 100%)`,
            }}
            className="pointer-events-none absolute inset-y-0 left-0 transition-all duration-100"
          />
          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={vol.muted ? "Unmute" : "Mute"}
            className="relative z-10 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            {vol.muted || vol.volume_pct === 0 ? (
              <VolumeX className="h-3.5 w-3.5 text-rose-300" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-sky-200" />
            )}
          </button>
          <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-semibold text-white">Volume</span>
              <span className="font-mono tabular-nums text-white/85">
                {vol.muted ? "Muted" : `${vol.volume_pct}%`}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={displayVol}
              aria-label="Master Windows Volume"
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              className="island-slider h-1 w-full cursor-pointer accent-white"
            />
          </div>
        </div>

        <div className="relative flex h-11 items-center gap-2 overflow-hidden rounded-2xl border border-white/[0.1] bg-white/[0.05] px-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]">
          <div
            aria-hidden="true"
            style={{
              width: `${brightness ?? 0}%`,
              background:
                "linear-gradient(90deg, rgba(251,191,36,0.22) 0%, rgba(251,191,36,0.42) 100%)",
            }}
            className="pointer-events-none absolute inset-y-0 left-0 transition-all duration-100"
          />
          <div className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15 text-amber-300">
            <Sun className="h-3.5 w-3.5" />
          </div>
          <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-semibold text-white">Brightness</span>
              <span className="font-mono tabular-nums text-white/85">
                {brightness !== null ? `${brightness}%` : "N/A"}
              </span>
            </div>
            {brightness !== null ? (
              <input
                type="range"
                min={0}
                max={100}
                value={brightness}
                aria-label="Display Brightness"
                onChange={(e) => handleBrightnessChange(Number(e.target.value))}
                className="island-slider h-1 w-full cursor-pointer accent-amber-300"
              />
            ) : (
              <span className="truncate text-[9.5px] text-white/50">
                External monitor / unsupported
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Middle Tier: 2 Balanced Bento Groups (Power Tiles + Quick Connectivity) */}
      <div className="grid flex-1 grid-cols-2 gap-2">
        <div className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
          <span className="px-1 text-[9.5px] font-semibold tracking-wide uppercase text-white/55">
            Power &amp; Session
          </span>
          <div className="mt-1.5 grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => void systemLockPc()}
              className="flex h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-white/10 bg-white/[0.05] text-[10px] font-medium text-white/90 transition-all hover:bg-sky-500/20 active:scale-95"
            >
              <Lock className="h-3.5 w-3.5 text-sky-300" />
              <span>Lock</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirmAction === "DISPLAY_OFF") {
                  setConfirmAction(null);
                  void systemDisplayOff();
                } else {
                  setConfirmAction("DISPLAY_OFF");
                }
              }}
              className={`flex h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border text-[10px] font-medium transition-all active:scale-95 ${
                confirmAction === "DISPLAY_OFF"
                  ? "border-amber-400/60 bg-amber-500/25 text-amber-100"
                  : "border-white/10 bg-white/[0.05] text-white/90 hover:bg-amber-500/18"
              }`}
            >
              <MonitorOff className="h-3.5 w-3.5 text-amber-300" />
              <span>
                {confirmAction === "DISPLAY_OFF" ? "Confirm?" : "Screen"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirmAction === "SLEEP") {
                  setConfirmAction(null);
                  void systemSleep();
                } else {
                  setConfirmAction("SLEEP");
                }
              }}
              className={`flex h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border text-[10px] font-medium transition-all active:scale-95 ${
                confirmAction === "SLEEP"
                  ? "border-rose-400/60 bg-rose-500/25 text-rose-100"
                  : "border-white/10 bg-white/[0.05] text-white/90 hover:bg-violet-500/20"
              }`}
            >
              <Moon className="h-3.5 w-3.5 text-violet-300" />
              <span>{confirmAction === "SLEEP" ? "Confirm?" : "Sleep"}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
          <span className="px-1 text-[9.5px] font-semibold tracking-wide uppercase text-white/55">
            Windows Settings
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {MS_SETTINGS_SHORTCUTS.map(({ label, uri, icon: Icon }) => (
              <button
                key={uri}
                type="button"
                onClick={() => void systemOpenSettingsUri(uri)}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-2.5 text-[10px] font-medium text-white/90 transition-all hover:-translate-y-0.5 hover:bg-white/16 hover:text-white active:scale-95"
              >
                <Icon className="h-3 w-3 text-sky-200" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Strip: Signature Visual Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-1 rounded-2xl border border-white/[0.07] bg-white/[0.03] px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={toggleThemeMode}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2 text-[9.5px] font-medium text-white/90 hover:bg-white/18"
          >
            {themeMode === "dark" ? (
              <Sun className="h-3 w-3" />
            ) : (
              <Moon className="h-3 w-3" />
            )}
            <span>{themeMode === "dark" ? "Light" : "Dark"}</span>
          </button>
          <button
            type="button"
            onClick={handleToggleNotchStyle}
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium ${
              notchStyle === "docked"
                ? "bg-white/18 text-white"
                : "bg-white/8 text-white/70 hover:bg-white/15"
            }`}
          >
            <LayoutPanelTop className="h-3 w-3" />
            <span>{notchStyle === "docked" ? "Docked" : "Float"}</span>
          </button>
          <button
            type="button"
            onClick={handleToggleGlass}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2 text-[9.5px] font-medium text-white/90 hover:bg-white/18"
          >
            <Sparkles className="h-3 w-3" />
            <span>{ecoModeActive ? "Eco" : "Liquid"}</span>
          </button>
          <button
            type="button"
            onClick={togglePetEnabled}
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium ${
              petEnabled
                ? "bg-white/18 text-white"
                : "bg-white/8 text-white/60 hover:bg-white/14"
            }`}
          >
            <MiniPetEmblem themeMode={themeMode} active={petEnabled} />
            <span>Pet</span>
          </button>
          <button
            type="button"
            onClick={toggleWaveEnabled}
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium ${
              waveEnabled
                ? "bg-white/18 text-white"
                : "bg-white/8 text-white/60 hover:bg-white/14"
            }`}
          >
            <Waves className="h-3 w-3" />
            <span>Wave</span>
          </button>
          <button
            type="button"
            onClick={toggleAutoHideBottomDock}
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium ${
              autoHideBottomDock
                ? "bg-white/18 text-white"
                : "bg-white/8 text-white/60 hover:bg-white/14"
            }`}
          >
            <PanelBottom className="h-3 w-3" />
            <span>Auto-Dock</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void openSettings().catch(() => {})}
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/12 px-2.5 text-[9.5px] font-medium text-white hover:bg-white/22"
        >
          <Settings className="h-3 w-3" />
          <span>Settings</span>
        </button>
      </div>
    </div>
  );
}
