import { Monitor, RefreshCw, Sparkles } from "lucide-react";
import { useSettingsStore } from "../../store";
import type { GlassMode } from "../../types";

const GLASS_MODES: ReadonlyArray<{
  id: GlassMode;
  label: string;
  desc: string;
}> = [
  { id: "AUTO", label: "Auto", desc: "Liquid on AC, Eco on Battery Saver" },
  { id: "LIQUID", label: "Liquid Glass", desc: "Real-time DXGI refraction" },
  { id: "ECO", label: "Eco Glass", desc: "CSS smoked glass (< 1% GPU)" },
];

export function AppearanceTab() {
  const settings = useSettingsStore((s) => s.settings);
  const monitors = useSettingsStore((s) => s.monitors);
  const busyAction = useSettingsStore((s) => s.busyAction);
  const dxgiSupported = useSettingsStore((s) => s.dxgiSupported);
  const saveSetting = useSettingsStore((s) => s.saveSetting);
  const refreshMonitors = useSettingsStore((s) => s.refreshMonitors);

  const glassMode = (settings["glass_mode"] ?? "AUTO").toUpperCase() as GlassMode;
  const topMarginPx = Number.parseInt(settings["top_margin_px"] ?? "8", 10) || 0;
  const targetMonitorId = settings["target_monitor_id"] ?? "PRIMARY";
  const fullscreenHide = (settings["fullscreen_hide"] ?? "true") === "true";
  const autoStart = (settings["auto_start"] ?? "false") === "true";
  const scAutoCrossmatch =
    (settings["sc_preview_auto_crossmatch"] ?? "false") === "true";
  const isRefreshingMonitors = busyAction === "monitors:refresh";
  const isTargetMonitorMissing =
    targetMonitorId !== "PRIMARY" &&
    monitors.length > 0 &&
    !monitors.some((m) => m.monitor_id === targetMonitorId);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-base font-semibold text-white">
          Appearance &amp; Behavior
        </h2>
        <p className="mt-0.5 text-xs text-slate-300">
          Changes apply live to the Dynamic Island without restarting.
        </p>
      </div>

      {/* Glass Effect Mode */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-300" />
            <h3 className="text-sm font-medium text-white">Glass Effect Mode</h3>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              dxgiSupported
                ? "bg-emerald-500/20 text-emerald-200"
                : "bg-amber-500/20 text-amber-200"
            }`}
          >
            {dxgiSupported
              ? "DXGI Supported"
              : "Locked to Eco (Win10 < 19041)"}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          {GLASS_MODES.map((mode) => {
            const active = glassMode === mode.id;
            const disabled = !dxgiSupported && mode.id !== "ECO";
            return (
              <button
                key={mode.id}
                type="button"
                disabled={disabled}
                onClick={() => void saveSetting("glass_mode", mode.id, "UI")}
                className={`flex cursor-pointer flex-col rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  active
                    ? "border-sky-400 bg-sky-500/15 text-white"
                    : "border-slate-800 bg-slate-950/70 text-slate-200 hover:border-slate-700"
                }`}
              >
                <span className="text-xs font-semibold">{mode.label}</span>
                <span className="mt-0.5 text-[10px] text-slate-300">
                  {mode.desc}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Top Margin Slider */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-medium text-white">Top Screen Margin</h3>
            <p className="text-[11px] text-slate-300">
              Vertical offset from the top bezel of your selected monitor.
            </p>
          </div>
          <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs font-semibold text-sky-300">
            {topMarginPx} px
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={32}
          value={Math.min(32, Math.max(0, topMarginPx))}
          aria-label="Top screen margin in pixels"
          onChange={(e) =>
            void saveSetting("top_margin_px", e.target.value, "UI")
          }
          className="mt-3 h-1.5 w-full cursor-pointer accent-sky-400"
        />
      </section>

      {/* Behavior Toggles */}
      <section className="flex flex-col divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/75">
        <ToggleRow
          title="Smart Fullscreen Auto-Hide"
          description="Automatically hide the Island when games, videos, or presentations enter fullscreen."
          checked={fullscreenHide}
          onChange={(next) =>
            void saveSetting("fullscreen_hide", String(next), "UI")
          }
        />
        <ToggleRow
          title="Start with Windows"
          description="Launch GlassIsland Music silently to the System Tray when signing into Windows."
          checked={autoStart}
          onChange={(next) =>
            void saveSetting("auto_start", String(next), "SYS")
          }
        />
        <ToggleRow
          title="Auto Cross-Match SoundCloud 30s Previews"
          description="Resolve SoundCloud Go+ preview tracks to full YouTube Music streams automatically (ASM-06)."
          checked={scAutoCrossmatch}
          onChange={(next) =>
            void saveSetting("sc_preview_auto_crossmatch", String(next), "AUDIO")
          }
        />
      </section>

      {/* Multi-Monitor & Per-Monitor DPI Selector (WBS-4.3) */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 shrink-0 text-sky-300" />
            <div>
              <h3 className="text-sm font-medium text-white">Target Monitor</h3>
              <p className="text-[11px] text-slate-300">
                Choose which display hosts the Dynamic Island. Automatically falls
                back to Primary if disconnected.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isRefreshingMonitors}
            onClick={() => void refreshMonitors()}
            aria-label="Refresh connected monitors"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-slate-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshingMonitors ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          <select
            aria-label="Target Monitor"
            value={targetMonitorId}
            onChange={(e) =>
              void saveSetting("target_monitor_id", e.target.value, "SYS")
            }
            className="w-full cursor-pointer rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white outline-none transition-colors focus:border-sky-400"
          >
            <option value="PRIMARY">Primary Monitor (Auto)</option>
            {monitors.map((monitor) => (
              <option key={monitor.monitor_id} value={monitor.monitor_id}>
                {monitor.name} — {monitor.width_px}×{monitor.height_px} (
                {Math.round(monitor.dpi_scale * 100)}% DPI)
                {monitor.is_primary ? " [Primary]" : ""}
              </option>
            ))}
            {isTargetMonitorMissing ? (
              <option value={targetMonitorId}>
                {targetMonitorId} (Disconnected — using Primary)
              </option>
            ) : null}
          </select>

          {monitors.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {monitors.map((monitor) => (
                <span
                  key={monitor.monitor_id}
                  className="rounded-md bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-300"
                >
                  {monitor.name}: {monitor.width_px}×{monitor.height_px} @{" "}
                  {Math.round(monitor.dpi_scale * 100)}%
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

interface ToggleRowProps {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

function ToggleRow({ title, description, checked, onChange }: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 p-4">
      <div>
        <p className="text-xs font-medium text-white">{title}</p>
        <p className="mt-0.5 text-[11px] text-slate-300">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
          checked ? "bg-sky-500" : "bg-slate-700"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-6" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}
