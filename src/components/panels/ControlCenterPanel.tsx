import { useEffect, useState } from "react";
import {
  Bluetooth,
  CircleDot,
  Droplets,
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
import { PrecisionGlassSlider } from "../ui/PrecisionGlassSlider";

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
  const surfaceStyle = useUiStore((s) => s.surfaceStyle);
  const toggleThemeMode = useUiStore((s) => s.toggleThemeMode);
  const toggleWaveEnabled = useUiStore((s) => s.toggleWaveEnabled);
  const togglePetEnabled = useUiStore((s) => s.togglePetEnabled);
  const toggleNotchStyle = useUiStore((s) => s.toggleNotchStyle);
  const toggleAutoHideBottomDock = useUiStore(
    (s) => s.toggleAutoHideBottomDock,
  );
  const setEcoModeActive = useUiStore((s) => s.setEcoModeActive);
  const cycleSurfaceStyle = useUiStore((s) => s.cycleSurfaceStyle);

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

  const handleCycleSurface = () => {
    const next =
      surfaceStyle === "pitch_black"
        ? "frosted"
        : surfaceStyle === "frosted"
          ? "liquid"
          : "pitch_black";
    cycleSurfaceStyle();
    setEcoModeActive(next !== "liquid");
    void setGlassMode(next === "liquid" ? "LIQUID" : "ECO").catch(() => {});
  };

  const surfaceLabel =
    surfaceStyle === "pitch_black"
      ? "Pitch Black"
      : surfaceStyle === "frosted"
        ? "Frosted"
        : "Liquid";

  const handleToggleNotchStyle = () => {
    const nextDocked = notchStyle !== "docked";
    toggleNotchStyle();
    void windowSetDockedMode(nextDocked).catch(() => {});
  };

  const displayVol = vol.muted ? 0 : vol.volume_pct;
  const isLight = themeMode === "light";
  const sliderCardCls = isLight
    ? "border-slate-900/[0.09] bg-slate-900/[0.045] shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]"
    : "border-white/[0.1] bg-white/[0.05] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]";
  const groupCardCls = isLight
    ? "border-slate-900/[0.09] bg-slate-900/[0.04] shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]"
    : "border-white/[0.08] bg-white/[0.04] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]";
  const pillActiveCls = isLight
    ? "bg-slate-900 text-white shadow-sm"
    : "bg-white/18 text-white";
  const pillIdleCls = isLight
    ? "bg-slate-900/[0.07] text-slate-700 hover:bg-slate-900/[0.13] hover:text-slate-950"
    : "bg-white/8 text-white/65 hover:bg-white/15 hover:text-white";

  return (
    <div className="flex h-full flex-col justify-between gap-2 pb-4">
      {/* Top Tier: Dual Precision-Aligned Glass Sliders (Volume + Brightness) */}
      <div className="grid grid-cols-2 gap-2">
        <div
          className={`relative flex h-11 items-center gap-2 rounded-2xl border px-2.5 ${sliderCardCls}`}
        >
          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={vol.muted ? "Unmute" : "Mute"}
            className={`relative z-10 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${
              isLight
                ? "bg-slate-900/[0.08] text-slate-800 hover:bg-slate-900/[0.14]"
                : "bg-white/15 text-white hover:bg-white/25"
            }`}
          >
            {vol.muted || vol.volume_pct === 0 ? (
              <VolumeX
                className={`h-3.5 w-3.5 ${
                  isLight ? "text-rose-600" : "text-rose-300"
                }`}
              />
            ) : (
              <Volume2
                className={`h-3.5 w-3.5 ${
                  isLight ? "text-sky-600" : "text-sky-200"
                }`}
              />
            )}
          </button>
          <div className="relative z-10 flex min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between text-[10px] leading-tight">
              <span
                className={`font-semibold ${
                  isLight ? "text-slate-900" : "text-white"
                }`}
              >
                Volume
              </span>
              <span
                className={`font-mono tabular-nums ${
                  isLight ? "text-slate-700" : "text-white/85"
                }`}
              >
                {vol.muted ? "Muted" : `${vol.volume_pct}%`}
              </span>
            </div>
            <PrecisionGlassSlider
              value={displayVol}
              thumbSizePx={11}
              trackHeightPx={4}
              ariaLabel="Master Windows Volume"
              fillBackground={
                vol.muted
                  ? "rgba(251, 113, 133, 0.75)"
                  : `linear-gradient(90deg, ${primaryColor} 0%, #38BDF8 100%)`
              }
              onChange={handleVolumeChange}
            />
          </div>
        </div>

        <div
          className={`relative flex h-11 items-center gap-2 rounded-2xl border px-2.5 ${sliderCardCls}`}
        >
          <div
            className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
              isLight
                ? "bg-amber-500/15 text-amber-600"
                : "bg-white/15 text-amber-300"
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
          </div>
          <div className="relative z-10 flex min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between text-[10px] leading-tight">
              <span
                className={`font-semibold ${
                  isLight ? "text-slate-900" : "text-white"
                }`}
              >
                Brightness
              </span>
              <span
                className={`font-mono tabular-nums ${
                  isLight ? "text-slate-700" : "text-white/85"
                }`}
              >
                {brightness !== null ? `${brightness}%` : "N/A"}
              </span>
            </div>
            {brightness !== null ? (
              <PrecisionGlassSlider
                value={brightness}
                thumbSizePx={11}
                trackHeightPx={4}
                ariaLabel="Display Brightness"
                fillBackground="linear-gradient(90deg, #F59E0B 0%, #FBBF24 100%)"
                onChange={handleBrightnessChange}
              />
            ) : (
              <span
                className={`mt-0.5 truncate text-[9.5px] ${
                  isLight ? "text-slate-500" : "text-white/50"
                }`}
              >
                External monitor / unsupported
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Middle Tier: 2 Balanced Bento Groups (Power Tiles + Quick Connectivity) */}
      <div className="grid flex-1 grid-cols-2 gap-2">
        <div
          className={`flex flex-col justify-between rounded-2xl border p-2 ${groupCardCls}`}
        >
          <span
            className={`px-1 text-[9.5px] font-semibold tracking-wide uppercase ${
              isLight ? "text-slate-600" : "text-white/55"
            }`}
          >
            Power &amp; Session
          </span>
          <div className="mt-1.5 grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => void systemLockPc()}
              className={`flex h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border text-[10px] font-medium transition-all active:scale-95 ${
                isLight
                  ? "border-slate-900/[0.09] bg-white/75 text-slate-800 hover:bg-sky-500/15"
                  : "border-white/10 bg-white/[0.05] text-white/90 hover:bg-sky-500/20"
              }`}
            >
              <Lock
                className={`h-3.5 w-3.5 ${
                  isLight ? "text-sky-600" : "text-sky-300"
                }`}
              />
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
                  ? isLight
                    ? "border-amber-500/50 bg-amber-500/20 text-amber-900"
                    : "border-amber-400/60 bg-amber-500/25 text-amber-100"
                  : isLight
                    ? "border-slate-900/[0.09] bg-white/75 text-slate-800 hover:bg-amber-500/15"
                    : "border-white/10 bg-white/[0.05] text-white/90 hover:bg-amber-500/18"
              }`}
            >
              <MonitorOff
                className={`h-3.5 w-3.5 ${
                  isLight ? "text-amber-600" : "text-amber-300"
                }`}
              />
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
                  ? isLight
                    ? "border-rose-500/50 bg-rose-500/20 text-rose-900"
                    : "border-rose-400/60 bg-rose-500/25 text-rose-100"
                  : isLight
                    ? "border-slate-900/[0.09] bg-white/75 text-slate-800 hover:bg-violet-500/15"
                    : "border-white/10 bg-white/[0.05] text-white/90 hover:bg-violet-500/20"
              }`}
            >
              <Moon
                className={`h-3.5 w-3.5 ${
                  isLight ? "text-violet-600" : "text-violet-300"
                }`}
              />
              <span>{confirmAction === "SLEEP" ? "Confirm?" : "Sleep"}</span>
            </button>
          </div>
        </div>

        <div
          className={`flex flex-col justify-between rounded-2xl border p-2 ${groupCardCls}`}
        >
          <span
            className={`px-1 text-[9.5px] font-semibold tracking-wide uppercase ${
              isLight ? "text-slate-600" : "text-white/55"
            }`}
          >
            Windows Settings
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {MS_SETTINGS_SHORTCUTS.map(({ label, uri, icon: Icon }) => (
              <button
                key={uri}
                type="button"
                onClick={() => void systemOpenSettingsUri(uri)}
                className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[10px] font-medium transition-all hover:-translate-y-0.5 active:scale-95 ${
                  isLight
                    ? "border-slate-900/[0.09] bg-white/75 text-slate-800 hover:bg-white hover:text-slate-950"
                    : "border-white/10 bg-white/[0.06] text-white/90 hover:bg-white/16 hover:text-white"
                }`}
              >
                <Icon
                  className={`h-3 w-3 ${
                    isLight ? "text-sky-600" : "text-sky-200"
                  }`}
                />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Strip: Signature Visual Toggles */}
      <div
        className={`flex flex-wrap items-center justify-between gap-1 rounded-2xl border px-2 py-1.5 ${
          isLight
            ? "border-slate-900/[0.08] bg-slate-900/[0.04]"
            : "border-white/[0.07] bg-white/[0.03]"
        }`}
      >
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={toggleThemeMode}
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium transition-colors ${pillIdleCls}`}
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
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium transition-colors ${
              notchStyle === "docked" ? pillActiveCls : pillIdleCls
            }`}
          >
            <LayoutPanelTop className="h-3 w-3" />
            <span>{notchStyle === "docked" ? "Docked" : "Float"}</span>
          </button>
          <button
            type="button"
            onClick={handleCycleSurface}
            title="Switch Surface: Pitch Black · Frosted · Liquid"
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium transition-colors ${
              surfaceStyle === "pitch_black"
                ? isLight
                  ? "border border-slate-900/15 bg-white text-slate-900 shadow-sm"
                  : "border border-white/20 bg-black/80 text-white shadow-[0_0_10px_-2px_rgba(255,255,255,0.25)]"
                : pillIdleCls
            }`}
          >
            {surfaceStyle === "pitch_black" ? (
              <CircleDot
                className={`h-3 w-3 ${isLight ? "text-sky-600" : "text-sky-300"}`}
              />
            ) : surfaceStyle === "liquid" ? (
              <Droplets
                className={`h-3 w-3 ${isLight ? "text-sky-600" : "text-sky-300"}`}
              />
            ) : (
              <Sparkles
                className={`h-3 w-3 ${
                  isLight ? "text-violet-600" : "text-violet-300"
                }`}
              />
            )}
            <span>{surfaceLabel}</span>
          </button>
          <button
            type="button"
            onClick={togglePetEnabled}
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium transition-colors ${
              petEnabled ? pillActiveCls : pillIdleCls
            }`}
          >
            <MiniPetEmblem themeMode={themeMode} active={petEnabled} />
            <span>Pet</span>
          </button>
          <button
            type="button"
            onClick={toggleWaveEnabled}
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium transition-colors ${
              waveEnabled ? pillActiveCls : pillIdleCls
            }`}
          >
            <Waves className="h-3 w-3" />
            <span>Wave</span>
          </button>
          <button
            type="button"
            onClick={toggleAutoHideBottomDock}
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium transition-colors ${
              autoHideBottomDock ? pillActiveCls : pillIdleCls
            }`}
          >
            <PanelBottom className="h-3 w-3" />
            <span>Auto-Dock</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void openSettings().catch(() => {})}
          className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[9.5px] font-medium transition-colors ${pillIdleCls}`}
        >
          <Settings className="h-3 w-3" />
          <span>Settings</span>
        </button>
      </div>
    </div>
  );
}
