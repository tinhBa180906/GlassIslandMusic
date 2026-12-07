import { useEffect, useState } from "react";
import {
  Bluetooth,
  Cat,
  LayoutPanelTop,
  Lock,
  Monitor,
  MonitorOff,
  Moon,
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
  systemLockPc,
  systemOpenSettingsUri,
  systemSleep,
  systemVolumeGet,
  systemVolumeSet,
  systemVolumeToggleMute,
  windowSetDockedMode,
} from "../../ipc";
import { useUiStore } from "../../store";
import type { SystemVolumeState } from "../../types";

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

export function ControlCenterPanel({ primaryColor }: ControlCenterPanelProps) {
  const themeMode = useUiStore((s) => s.themeMode);
  const waveEnabled = useUiStore((s) => s.waveEnabled);
  const petEnabled = useUiStore((s) => s.petEnabled);
  const notchStyle = useUiStore((s) => s.notchStyle);
  const ecoModeActive = useUiStore((s) => s.ecoModeActive);
  const toggleThemeMode = useUiStore((s) => s.toggleThemeMode);
  const toggleWaveEnabled = useUiStore((s) => s.toggleWaveEnabled);
  const togglePetEnabled = useUiStore((s) => s.togglePetEnabled);
  const toggleNotchStyle = useUiStore((s) => s.toggleNotchStyle);
  const setEcoModeActive = useUiStore((s) => s.setEcoModeActive);

  const [vol, setVol] = useState<SystemVolumeState>({
    volume_pct: 50,
    muted: false,
    supported: true,
  });
  const [confirmAction, setConfirmAction] = useState<"DISPLAY_OFF" | "SLEEP" | null>(
    null,
  );

  useEffect(() => {
    void systemVolumeGet()
      .then((state) => setVol(state))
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

  return (
    <div className="flex h-full flex-col justify-between gap-2">
      {/* Master Windows Volume Slider */}
      <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
        <button
          type="button"
          onClick={handleToggleMute}
          aria-label={vol.muted ? "Unmute Windows audio" : "Mute Windows audio"}
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/20"
        >
          {vol.muted || vol.volume_pct === 0 ? (
            <VolumeX className="h-3.5 w-3.5 text-rose-300" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" style={{ color: primaryColor }} />
          )}
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-semibold text-white/90">System Volume</span>
            <span className="font-mono tabular-nums text-white/70">
              {vol.muted ? "Muted" : `${vol.volume_pct}%`}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={vol.muted ? 0 : vol.volume_pct}
            aria-label="Master Windows Volume"
            onChange={(e) => handleVolumeChange(Number(e.target.value))}
            className="island-slider h-1.5 w-full cursor-pointer accent-white"
          />
        </div>
      </div>

      {/* Session & Power Controls (2-step safety confirmation for Display Off & Sleep) */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={() => void systemLockPc()}
          className="flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] text-[10.5px] font-medium text-white/90 hover:bg-white/14"
        >
          <Lock className="h-3.5 w-3.5 text-sky-300" />
          <span>Lock PC</span>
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
          className={`flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border text-[10.5px] font-medium transition-colors ${
            confirmAction === "DISPLAY_OFF"
              ? "border-amber-400/60 bg-amber-500/25 text-amber-100"
              : "border-white/10 bg-white/[0.05] text-white/90 hover:bg-white/14"
          }`}
        >
          <MonitorOff className="h-3.5 w-3.5 text-amber-300" />
          <span>
            {confirmAction === "DISPLAY_OFF" ? "Confirm Off?" : "Display Off"}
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
          className={`flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border text-[10.5px] font-medium transition-colors ${
            confirmAction === "SLEEP"
              ? "border-rose-400/60 bg-rose-500/25 text-rose-100"
              : "border-white/10 bg-white/[0.05] text-white/90 hover:bg-white/14"
          }`}
        >
          <Moon className="h-3.5 w-3.5 text-violet-300" />
          <span>{confirmAction === "SLEEP" ? "Confirm Sleep?" : "Sleep"}</span>
        </button>
      </div>

      {/* Windows Quick Settings Launchers (ms-settings:) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {MS_SETTINGS_SHORTCUTS.map(({ label, uri, icon: Icon }) => (
          <button
            key={uri}
            type="button"
            onClick={() => void systemOpenSettingsUri(uri)}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2.5 text-[10px] font-medium text-white/85 hover:bg-white/15 hover:text-white"
          >
            <Icon className="h-3 w-3" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Island Quick Switches */}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-1.5">
        <button
          type="button"
          onClick={toggleThemeMode}
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2.5 text-[10px] font-medium text-white/90 hover:bg-white/18"
        >
          {themeMode === "dark" ? (
            <Sun className="h-3 w-3" />
          ) : (
            <Moon className="h-3 w-3" />
          )}
          <span>{themeMode === "dark" ? "Light Glass" : "Dark Glass"}</span>
        </button>
        <button
          type="button"
          onClick={toggleWaveEnabled}
          className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10px] font-medium ${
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
          onClick={togglePetEnabled}
          className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10px] font-medium ${
            petEnabled
              ? "bg-white/18 text-white"
              : "bg-white/8 text-white/60 hover:bg-white/14"
          }`}
        >
          <Cat className="h-3 w-3" />
          <span>Pet</span>
        </button>
        <button
          type="button"
          onClick={handleToggleNotchStyle}
          className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10px] font-medium ${
            notchStyle === "docked"
              ? "bg-white/18 text-white"
              : "bg-white/10 text-white/90 hover:bg-white/18"
          }`}
        >
          <LayoutPanelTop className="h-3 w-3" />
          <span>{notchStyle === "docked" ? "Docked" : "Floating"}</span>
        </button>
        <button
          type="button"
          onClick={handleToggleGlass}
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2.5 text-[10px] font-medium text-white/90 hover:bg-white/18"
        >
          <Sparkles className="h-3 w-3" />
          <span>{ecoModeActive ? "Eco" : "Liquid"}</span>
        </button>
        <button
          type="button"
          onClick={() => void openSettings().catch(() => {})}
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2.5 text-[10px] font-medium text-white/90 hover:bg-white/18"
        >
          <Settings className="h-3 w-3" />
          <span>Settings</span>
        </button>
      </div>
    </div>
  );
}
