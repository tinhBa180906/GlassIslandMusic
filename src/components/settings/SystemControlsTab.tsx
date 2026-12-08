import { useEffect, useState } from "react";
import {
  Bluetooth,
  Lock,
  Monitor,
  MonitorOff,
  Moon,
  Power,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
} from "lucide-react";
import {
  systemDisplayOff,
  systemGetPcTelemetry,
  systemLockPc,
  systemOpenSettingsUri,
  systemSetBrightness,
  systemSleep,
  systemVolumeSet,
  systemVolumeToggleMute,
} from "../../ipc";
import { useSettingsStore } from "../../store";

const WINDOWS_SHORTCUTS = [
  { label: "Wi-Fi", uri: "ms-settings:network-wifi", icon: Wifi },
  { label: "Bluetooth", uri: "ms-settings:bluetooth", icon: Bluetooth },
  { label: "Sound", uri: "ms-settings:sound", icon: Volume2 },
  { label: "Display", uri: "ms-settings:display", icon: Monitor },
  { label: "Power & Sleep", uri: "ms-settings:powersleep", icon: Power },
] as const;

/**
 * Studio System & Controls Settings Tab:
 * Direct Volume & Brightness sliders, Windows Startup toggle, Quick Windows Settings, and Power actions.
 */
export function SystemControlsTab() {
  const settings = useSettingsStore((s) => s.settings);
  const saveSetting = useSettingsStore((s) => s.saveSetting);

  const autoStart = (settings["auto_start"] ?? "false") === "true";

  const [volumePct, setVolumePct] = useState(50);
  const [muted, setMuted] = useState(false);
  const [brightness, setBrightness] = useState<number | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    "DISPLAY_OFF" | "SLEEP" | null
  >(null);

  useEffect(() => {
    void systemGetPcTelemetry()
      .then((t) => {
        setVolumePct(t.volume_percent);
        setMuted(t.muted);
        setBrightness(t.brightness_supported ? t.brightness_percent : null);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!confirmAction) return;
    const id = window.setTimeout(() => setConfirmAction(null), 3500);
    return () => window.clearTimeout(id);
  }, [confirmAction]);

  const effectiveVol = muted ? 0 : volumePct;

  return (
    <div className="flex flex-col gap-5 pb-8">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-white">
          System &amp; Controls
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Adjust Windows audio, display brightness, startup behavior, and quick
          system actions.
        </p>
      </div>

      {/* Volume & Brightness Studio Sliders */}
      <section className="studio-card flex flex-col gap-4 rounded-2xl p-4">
        <div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void systemVolumeToggleMute()
                    .then((s) => {
                      setVolumePct(s.volume_pct);
                      setMuted(s.muted);
                    })
                    .catch(() => {});
                }}
                aria-label={muted ? "Unmute" : "Mute"}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                {muted || volumePct === 0 ? (
                  <VolumeX className="h-3.5 w-3.5 text-rose-300" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-sky-300" />
                )}
              </button>
              <span className="text-sm font-medium text-white">
                System Volume
              </span>
            </div>
            <span className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 font-mono text-xs font-semibold text-sky-200">
              {muted ? "Muted" : `${volumePct}%`}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={effectiveVol}
            aria-label="System Volume"
            onChange={(e) => {
              const next = Number(e.target.value);
              setVolumePct(next);
              setMuted(false);
              void systemVolumeSet(next).catch(() => {});
            }}
            style={{
              background: `linear-gradient(90deg, #8B5CF6 0%, #38BDF8 ${effectiveVol}%, rgba(255,255,255,0.12) ${effectiveVol}%, rgba(255,255,255,0.12) 100%)`,
            }}
            className="studio-range mt-3 w-full cursor-pointer"
          />
        </div>

        <div className="border-t border-white/[0.07] pt-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-amber-300">
                <Sun className="h-3.5 w-3.5" />
              </div>
              <span className="text-sm font-medium text-white">
                Screen Brightness
              </span>
            </div>
            <span className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-200">
              {brightness !== null ? `${brightness}%` : "Unsupported"}
            </span>
          </div>
          {brightness !== null ? (
            <input
              type="range"
              min={0}
              max={100}
              value={brightness}
              aria-label="Screen Brightness"
              onChange={(e) => {
                const next = Number(e.target.value);
                setBrightness(next);
                void systemSetBrightness(next).catch(() => {});
              }}
              style={{
                background: `linear-gradient(90deg, #F59E0B 0%, #FBBF24 ${brightness}%, rgba(255,255,255,0.12) ${brightness}%, rgba(255,255,255,0.12) 100%)`,
              }}
              className="studio-range mt-3 w-full cursor-pointer"
            />
          ) : (
            <p className="mt-2 text-[11px] text-slate-400">
              External monitor or GPU driver does not expose LCD IOCTL / DDC-CI
              brightness control.
            </p>
          )}
        </div>
      </section>

      {/* Launch at Windows Startup */}
      <section className="studio-card flex items-center justify-between gap-4 rounded-2xl p-4">
        <div>
          <p className="text-xs font-medium text-white">
            Launch at Windows Startup
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Start GlassIsland automatically when signing into Windows.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={autoStart}
          onClick={() =>
            void saveSetting("auto_start", String(!autoStart), "SYS")
          }
          style={
            autoStart
              ? {
                  background:
                    "linear-gradient(135deg, #8B5CF6 0%, #38BDF8 100%)",
                  boxShadow: "0 0 14px -2px rgba(139, 92, 246, 0.55)",
                }
              : undefined
          }
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-all duration-200 ${
            autoStart
              ? "border-white/25"
              : "border-white/10 bg-white/[0.08] hover:bg-white/[0.12]"
          }`}
        >
          <span
            className={`inline-block h-4 w-4 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.45)] transition-transform duration-200 ${
              autoStart ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
      </section>

      {/* Quick Windows System Settings */}
      <section className="studio-card rounded-2xl p-4">
        <h3 className="text-sm font-medium text-white">
          Windows System Settings
        </h3>
        <p className="mt-0.5 text-[11px] text-slate-400">
          Jump straight to native Windows 11 settings pages.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {WINDOWS_SHORTCUTS.map(({ label, uri, icon: Icon }) => (
            <button
              key={uri}
              type="button"
              onClick={() => void systemOpenSettingsUri(uri)}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-white/12 hover:text-white"
            >
              <Icon className="h-3.5 w-3.5 text-sky-300" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Quick Power Actions */}
      <section className="studio-card rounded-2xl p-4">
        <h3 className="text-sm font-medium text-white">Power &amp; Session</h3>
        <div className="mt-3 grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => void systemLockPc()}
            className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] text-xs font-medium text-white hover:bg-sky-500/20"
          >
            <Lock className="h-4 w-4 text-sky-300" />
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
            className={`flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border text-xs font-medium transition-colors ${
              confirmAction === "DISPLAY_OFF"
                ? "border-amber-400/60 bg-amber-500/25 text-amber-100"
                : "border-white/10 bg-white/[0.05] text-white hover:bg-amber-500/18"
            }`}
          >
            <MonitorOff className="h-4 w-4 text-amber-300" />
            <span>
              {confirmAction === "DISPLAY_OFF"
                ? "Confirm Off?"
                : "Display Off"}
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
            className={`flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border text-xs font-medium transition-colors ${
              confirmAction === "SLEEP"
                ? "border-rose-400/60 bg-rose-500/25 text-rose-100"
                : "border-white/10 bg-white/[0.05] text-white hover:bg-violet-500/20"
            }`}
          >
            <Moon className="h-4 w-4 text-violet-300" />
            <span>
              {confirmAction === "SLEEP" ? "Confirm Sleep?" : "Sleep"}
            </span>
          </button>
        </div>
      </section>
    </div>
  );
}
