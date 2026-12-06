import { Monitor, Sparkles } from "lucide-react";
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
  const dxgiSupported = useSettingsStore((s) => s.dxgiSupported);
  const saveSetting = useSettingsStore((s) => s.saveSetting);

  const glassMode = (settings["glass_mode"] ?? "AUTO").toUpperCase() as GlassMode;
  const topMarginPx = Number.parseInt(settings["top_margin_px"] ?? "8", 10) || 0;
  const fullscreenHide = (settings["fullscreen_hide"] ?? "true") === "true";
  const autoStart = (settings["auto_start"] ?? "false") === "true";
  const scAutoCrossmatch =
    (settings["sc_preview_auto_crossmatch"] ?? "false") === "true";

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
              Vertical offset from the top bezel of your primary monitor.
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

      {/* Multi-Monitor Info Card (WBS-4.3) */}
      <section className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <Monitor className="h-5 w-5 shrink-0 text-slate-400" />
        <div>
          <p className="text-xs font-medium text-white">
            Display &amp; Multi-Monitor
          </p>
          <p className="text-[11px] text-slate-300">
            Primary Monitor — Multi-Monitor &amp; Per-Monitor DPI selector
            arrives in WBS-4.3.
          </p>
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
