import {
  LayoutPanelTop,
  Monitor,
  Moon,
  RefreshCw,
  Sparkles,
  Sun,
} from "lucide-react";
import { windowSetDockedMode } from "../../ipc";
import { useSettingsStore, useUiStore, type NotchStyle } from "../../store";
import type { GlassMode } from "../../types";

const GLASS_MODES: ReadonlyArray<{
  id: GlassMode;
  label: string;
  desc: string;
  swatch: string;
}> = [
  {
    id: "AUTO",
    label: "Auto",
    desc: "Liquid on AC, Eco on Battery",
    swatch: "linear-gradient(135deg, #8B5CF6 0%, #38BDF8 100%)",
  },
  {
    id: "LIQUID",
    label: "Liquid Glass",
    desc: "Real-time DXGI refraction",
    swatch: "linear-gradient(135deg, #38BDF8 0%, #FF3B5C 100%)",
  },
  {
    id: "ECO",
    label: "Eco Glass",
    desc: "Smoked CSS glass (< 1% GPU)",
    swatch: "linear-gradient(135deg, #334155 0%, #0F172A 100%)",
  },
];

export function AppearanceTab() {
  const settings = useSettingsStore((s) => s.settings);
  const monitors = useSettingsStore((s) => s.monitors);
  const busyAction = useSettingsStore((s) => s.busyAction);
  const dxgiSupported = useSettingsStore((s) => s.dxgiSupported);
  const saveSetting = useSettingsStore((s) => s.saveSetting);
  const refreshMonitors = useSettingsStore((s) => s.refreshMonitors);

  const themeMode = useUiStore((s) => s.themeMode);
  const waveEnabled = useUiStore((s) => s.waveEnabled);
  const petEnabled = useUiStore((s) => s.petEnabled);
  const notchStyle = useUiStore((s) => s.notchStyle);
  const autoHideBottomDock = useUiStore((s) => s.autoHideBottomDock);
  const smartAutoTuck = useUiStore((s) => s.smartAutoTuck);
  const ghostClickThrough = useUiStore((s) => s.ghostClickThrough);
  const setThemeMode = useUiStore((s) => s.setThemeMode);
  const toggleWaveEnabled = useUiStore((s) => s.toggleWaveEnabled);
  const togglePetEnabled = useUiStore((s) => s.togglePetEnabled);
  const setNotchStyle = useUiStore((s) => s.setNotchStyle);
  const setAutoHideBottomDock = useUiStore((s) => s.setAutoHideBottomDock);
  const setSmartAutoTuck = useUiStore((s) => s.setSmartAutoTuck);
  const setGhostClickThrough = useUiStore((s) => s.setGhostClickThrough);

  const isDocked = notchStyle === "docked";

  const handleSelectNotchStyle = (next: NotchStyle) => {
    setNotchStyle(next);
    void windowSetDockedMode(next === "docked").catch(() => {});
  };

  const glassMode = (settings["glass_mode"] ?? "AUTO").toUpperCase() as GlassMode;
  const topMarginPx = Number.parseInt(settings["top_margin_px"] ?? "8", 10) || 0;
  const clampedMargin = Math.min(32, Math.max(0, topMarginPx));
  const marginPct = (clampedMargin / 32) * 100;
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
    <div className="flex flex-col gap-5 pb-8">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-white">
          Appearance &amp; Behavior
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Craft your Dynamic Island surface. Every change applies live.
        </p>
      </div>

      {/* Glass Effect Mode */}
      <section className="studio-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-300" />
            <h3 className="text-sm font-medium text-white">Glass Effect Mode</h3>
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${
              dxgiSupported
                ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
                : "border-amber-400/25 bg-amber-500/10 text-amber-200"
            }`}
          >
            {dxgiSupported ? "DXGI Ready" : "Eco Only (Win10 < 19041)"}
          </span>
        </div>

        <div className="mt-3.5 grid grid-cols-3 gap-2.5">
          {GLASS_MODES.map((mode) => {
            const active = glassMode === mode.id;
            const disabled = !dxgiSupported && mode.id !== "ECO";
            return (
              <button
                key={mode.id}
                type="button"
                disabled={disabled}
                onClick={() => void saveSetting("glass_mode", mode.id, "UI")}
                className={`group flex cursor-pointer flex-col rounded-xl border px-3 py-2.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                  active
                    ? "border-violet-300/45 bg-white/[0.08] text-white shadow-[0_0_24px_-8px_rgba(139,92,246,0.55),inset_0_1px_0_rgba(255,255,255,0.16)]"
                    : "border-white/[0.07] bg-white/[0.02] text-slate-200 hover:border-white/15 hover:bg-white/[0.045]"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    style={{ background: mode.swatch }}
                    className="h-3 w-3 shrink-0 rounded-full ring-1 ring-white/25"
                  />
                  <span className="text-xs font-semibold">{mode.label}</span>
                </div>
                <span className="mt-1 text-[10.5px] leading-snug text-slate-400">
                  {mode.desc}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Island Visuals & Theme (v2) */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-center justify-between gap-4 p-4">
          <div>
            <p className="text-xs font-medium text-white">Island Glass Theme</p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Switch between Obsidian Dark and Frosted Light Glass.
            </p>
          </div>
          <div className="inline-flex rounded-full border border-white/10 bg-black/30 p-0.5">
            <button
              type="button"
              onClick={() => setThemeMode("dark")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
                themeMode === "dark"
                  ? "bg-white/15 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Moon className="h-3 w-3" />
              Obsidian
            </button>
            <button
              type="button"
              onClick={() => setThemeMode("light")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
                themeMode === "light"
                  ? "bg-white/15 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Sun className="h-3 w-3" />
              Frosted Light
            </button>
          </div>
        </div>
        <ToggleRow
          title="Organic Liquid Bottom Wave"
          description="Silky dual-layer translucent fluid aura that ripples with music FFT and pointer proximity."
          checked={waveEnabled}
          onChange={toggleWaveEnabled}
        />
        <ToggleRow
          title="Notch Pet Companion"
          description="Minimalist palette-tinted cursor-tracking pet face when paused and mini emblem while playing."
          checked={petEnabled}
          onChange={togglePetEnabled}
        />
        <ToggleRow
          title="Auto-Hide Bottom Dock"
          description="Keep the dock neatly tucked as a subtle indicator pill and glide it up smoothly on bottom hover."
          checked={autoHideBottomDock}
          onChange={setAutoHideBottomDock}
        />
      </section>

      {/* Notch Style: Floating Pill vs Hardware-Style Docked Notch */}
      <section className="studio-card rounded-2xl p-4">
        <div className="flex items-center gap-2">
          <LayoutPanelTop className="h-4 w-4 text-sky-300" />
          <div>
            <h3 className="text-sm font-medium text-white">Notch Style</h3>
            <p className="text-[11px] text-slate-400">
              Choose between a floating glass pill or a top-bezel hardware notch.
            </p>
          </div>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleSelectNotchStyle("docked")}
            className={`group flex cursor-pointer flex-col rounded-xl border p-3 text-left transition-all ${
              isDocked
                ? "border-sky-300/45 bg-white/[0.08] text-white shadow-[0_0_24px_-8px_rgba(56,189,248,0.55),inset_0_1px_0_rgba(255,255,255,0.16)]"
                : "border-white/[0.07] bg-white/[0.02] text-slate-200 hover:border-white/15 hover:bg-white/[0.045]"
            }`}
          >
            <div className="mb-2.5 flex h-12 w-full items-start justify-center rounded-lg border border-white/[0.07] bg-[#070B14]">
              <svg
                width="96"
                height="24"
                viewBox="0 0 96 24"
                aria-hidden="true"
              >
                <path
                  d="M8 0 H88 A6 6 0 0 0 82 6 V10 A8 8 0 0 1 74 18 H22 A8 8 0 0 1 14 10 V6 A6 6 0 0 0 8 0 Z"
                  fill="#182034"
                  stroke="rgba(255,255,255,0.18)"
                  strokeWidth="0.9"
                />
                <circle cx="25" cy="9" r="3.5" fill="#38BDF8" />
                <rect
                  x="34"
                  y="7.5"
                  width="26"
                  height="3"
                  rx="1.5"
                  fill="rgba(255,255,255,0.7)"
                />
                <circle cx="71" cy="9" r="2.2" fill="#8B5CF6" />
              </svg>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold">Docked Notch</span>
              <span className="rounded-full border border-sky-400/30 bg-sky-500/15 px-1.5 py-0.2 text-[9px] font-semibold uppercase tracking-wide text-sky-200">
                Default
              </span>
            </div>
            <span className="mt-0.5 text-[10.5px] leading-snug text-slate-400">
              Flush at 0 px with seamless concave fillets &amp; Win11-matched height.
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectNotchStyle("floating")}
            className={`group flex cursor-pointer flex-col rounded-xl border p-3 text-left transition-all ${
              !isDocked
                ? "border-violet-300/45 bg-white/[0.08] text-white shadow-[0_0_24px_-8px_rgba(139,92,246,0.55),inset_0_1px_0_rgba(255,255,255,0.16)]"
                : "border-white/[0.07] bg-white/[0.02] text-slate-200 hover:border-white/15 hover:bg-white/[0.045]"
            }`}
          >
            <div className="mb-2.5 flex h-12 w-full items-start justify-center rounded-lg border border-white/[0.07] bg-[#070B14] pt-2">
              <svg
                width="96"
                height="24"
                viewBox="0 0 96 24"
                aria-hidden="true"
              >
                <rect
                  x="14"
                  y="3"
                  width="68"
                  height="16"
                  rx="8"
                  fill="#182034"
                  stroke="rgba(255,255,255,0.22)"
                  strokeWidth="1"
                />
                <circle cx="24" cy="11" r="4" fill="#38BDF8" />
                <rect
                  x="33"
                  y="9.5"
                  width="26"
                  height="3"
                  rx="1.5"
                  fill="rgba(255,255,255,0.65)"
                />
                <circle cx="71" cy="11" r="2.2" fill="#8B5CF6" />
              </svg>
            </div>
            <span className="text-xs font-semibold">Floating Pill</span>
            <span className="mt-0.5 text-[10.5px] leading-snug text-slate-400">
              Rounded capsule floating cleanly below the top screen edge.
            </span>
          </button>
        </div>

        <div className="mt-3.5 flex flex-col divide-y divide-white/[0.07] rounded-xl border border-white/[0.06] bg-white/[0.02]">
          {isDocked && (
            <ToggleRow
              title="Smart Auto-Tuck on Maximized Apps"
              description="Tucks into a slim 10 px hardware edge bar above maximized Chrome, VS Code, or apps."
              checked={smartAutoTuck}
              onChange={setSmartAutoTuck}
            />
          )}
          <ToggleRow
            title="Ghost Click-Through (Hold Alt / Drag)"
            description="Fades the Island and passes clicks straight through while holding Alt or dragging windows."
            checked={ghostClickThrough}
            onChange={setGhostClickThrough}
          />
        </div>
      </section>

      {/* Top Margin Bespoke Range Slider */}
      <section
        className={`studio-card rounded-2xl p-4 transition-opacity ${
          isDocked ? "opacity-55" : ""
        }`}
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-medium text-white">Top Screen Margin</h3>
            <p className="text-[11px] text-slate-400">
              {isDocked
                ? "Anchored flush at 0 px in Docked Notch mode"
                : "Vertical breathing space from the top bezel of your selected display."}
            </p>
          </div>
          <span className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 font-mono text-xs font-semibold text-violet-200">
            {isDocked ? "0 px" : `${clampedMargin} px`}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={32}
          disabled={isDocked}
          value={clampedMargin}
          aria-label="Top screen margin in pixels"
          onChange={(e) =>
            void saveSetting("top_margin_px", e.target.value, "UI")
          }
          style={{
            background: `linear-gradient(90deg, #8B5CF6 0%, #38BDF8 ${marginPct}%, rgba(255,255,255,0.12) ${marginPct}%, rgba(255,255,255,0.12) 100%)`,
          }}
          className="studio-range mt-4 w-full cursor-pointer disabled:cursor-not-allowed"
        />
      </section>

      {/* Behavior Toggles */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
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
          description="Resolve SoundCloud Go+ preview tracks to full YouTube Music streams automatically."
          checked={scAutoCrossmatch}
          onChange={(next) =>
            void saveSetting("sc_preview_auto_crossmatch", String(next), "AUDIO")
          }
        />
      </section>

      {/* Multi-Monitor & Per-Monitor DPI Selector */}
      <section className="studio-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Monitor className="h-4 w-4 shrink-0 text-violet-300" />
            <div>
              <h3 className="text-sm font-medium text-white">Target Monitor</h3>
              <p className="text-[11px] text-slate-400">
                Choose which display hosts the Dynamic Island. Falls back to Primary if disconnected.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isRefreshingMonitors}
            onClick={() => void refreshMonitors()}
            aria-label="Refresh connected monitors"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/12 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${isRefreshingMonitors ? "animate-spin" : ""}`}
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
            className="w-full cursor-pointer rounded-xl border border-white/10 bg-[#0c101c] px-3 py-2 text-xs text-white outline-none transition-colors focus:border-violet-400/60"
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
                  className="rounded-full border border-white/[0.07] bg-white/[0.04] px-2.5 py-0.5 text-[10px] text-slate-300"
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
        <p className="mt-0.5 text-[11px] text-slate-400">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        style={
          checked
            ? {
                background: "linear-gradient(135deg, #8B5CF6 0%, #38BDF8 100%)",
                boxShadow: "0 0 14px -2px rgba(139, 92, 246, 0.55)",
              }
            : undefined
        }
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-all duration-200 ${
          checked
            ? "border-white/25"
            : "border-white/10 bg-white/[0.08] hover:bg-white/[0.12]"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.45)] transition-transform duration-200 ${
            checked ? "translate-x-6" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}
