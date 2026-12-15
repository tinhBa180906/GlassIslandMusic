import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import {
  Activity,
  BatteryCharging,
  Check,
  CircleDot,
  Clock,
  CloudSun,
  Copy,
  Droplets,
  LayoutPanelTop,
  Monitor,
  Moon,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  StickyNote,
  Sun,
  Terminal,
  X,
} from "lucide-react";
import {
  clipboardWriteText,
  getMonitors,
  liveActivitiesGetState,
  liveActivitiesSetEnabled,
  liveActivitiesUpsert,
  setContextRules,
  setGlassMode,
  setIslandTopEdgeOffset,
  setMonitorRouting,
  windowSetDockedMode,
  type ContextStateEvent,
  type LiveActivitiesStateSnapshot,
} from "../../ipc";
import type { MonitorInfo } from "../../types";
import {
  useSettingsStore,
  useUiStore,
  type NotchStyle,
} from "../../store";
import {
  MAX_IDLE_NOTE_CHARS,
  resolveActiveIdleWidgets,
  type IdleWidgetKind,
} from "../../utils/idleDisplayLogic";
import {
  ACCENT_PRESETS,
  computeNotchSurfaceAppearance,
  resolveEffectiveAccentPalette,
  type AccentPresetId,
  type RimStyle,
  type SurfaceStyle,
} from "../../utils/themeSurfaceLogic";
import { PrecisionGlassSlider } from "../ui/PrecisionGlassSlider";

const SURFACE_MATERIALS: ReadonlyArray<{
  id: SurfaceStyle;
  label: string;
  desc: string;
  swatch: string;
  badge?: string;
}> = [
  {
    id: "pitch_black",
    label: "Pitch Black",
    desc: "Solid obsidian + diagonal album-art color wash",
    swatch: "radial-gradient(circle at 25% 45%, #9F1D2C 0%, #08080A 74%)",
    badge: "Default",
  },
  {
    id: "frosted",
    label: "Frosted Glass",
    desc: "Clean translucent blur (< 1% GPU)",
    swatch: "linear-gradient(135deg, #334155 0%, #0F172A 100%)",
  },
  {
    id: "liquid",
    label: "Liquid Glass",
    desc: "Real-time WebGL2 optical glass refraction",
    swatch: "linear-gradient(135deg, #38BDF8 0%, #8B5CF6 55%, #FF3B5C 100%)",
  },
];

const RIM_STYLES: ReadonlyArray<{ id: RimStyle; label: string }> = [
  { id: "none", label: "None" },
  { id: "subtle", label: "Subtle" },
  { id: "music_glow", label: "Music Glow" },
];

export function AppearanceTab() {
  const settings = useSettingsStore((s) => s.settings);
  const monitors = useSettingsStore((s) => s.monitors);
  const busyAction = useSettingsStore((s) => s.busyAction);
  const dxgiSupported = useSettingsStore((s) => s.dxgiSupported);
  const saveSetting = useSettingsStore((s) => s.saveSetting);
  const refreshMonitors = useSettingsStore((s) => s.refreshMonitors);

  const themeMode = useUiStore((s) => s.themeMode);
  const liquidWaveEnabled = useUiStore((s) => s.liquidWaveEnabled);
  const petEnabled = useUiStore((s) => s.petEnabled);
  const notchStyle = useUiStore((s) => s.notchStyle);
  const autoHideBottomDock = useUiStore((s) => s.autoHideBottomDock);
  const smartAutoTuck = useUiStore((s) => s.smartAutoTuck);
  const ghostClickThrough = useUiStore((s) => s.ghostClickThrough);
  const surfaceStyle = useUiStore((s) => s.surfaceStyle);
  const accentSource = useUiStore((s) => s.accentSource);
  const accentPreset = useUiStore((s) => s.accentPreset);
  const musicGlowIntensity = useUiStore((s) => s.musicGlowIntensity);
  const rimStyle = useUiStore((s) => s.rimStyle);
  const tintCompactWithMusic = useUiStore((s) => s.tintCompactWithMusic);
  const idleWidgets = useUiStore((s) => s.idleWidgets);
  const idleNoteText = useUiStore((s) => s.idleNoteText);
  const idleShowSeconds = useUiStore((s) => s.idleShowSeconds);
  const startupHelloEnabled = useUiStore((s) => s.startupHelloEnabled);
  const topEdgeDragEnabled = useUiStore((s) => s.topEdgeDragEnabled);
  const topEdgeOffsetX = useUiStore((s) => s.topEdgeOffsetX);
  const liveActivitiesEnabled = useUiStore((s) => s.liveActivitiesEnabled);
  const monitorMode = useUiStore((s) => s.monitorMode);
  const selectedMonitorId = useUiStore((s) => s.selectedMonitorId);
  const autoHideOnFullscreen = useUiStore((s) => s.autoHideOnFullscreen);
  const ideAutoPomodoroEnabled = useUiStore((s) => s.ideAutoPomodoroEnabled);
  const ideProcessNames = useUiStore((s) => s.ideProcessNames);
  const lastForegroundExe = useUiStore((s) => s.lastForegroundExe);

  const setThemeMode = useUiStore((s) => s.setThemeMode);
  const setLiquidWaveEnabled = useUiStore((s) => s.setLiquidWaveEnabled);
  const togglePetEnabled = useUiStore((s) => s.togglePetEnabled);
  const setNotchStyle = useUiStore((s) => s.setNotchStyle);
  const setAutoHideBottomDock = useUiStore((s) => s.setAutoHideBottomDock);
  const setSmartAutoTuck = useUiStore((s) => s.setSmartAutoTuck);
  const setGhostClickThrough = useUiStore((s) => s.setGhostClickThrough);
  const setSurfaceStyle = useUiStore((s) => s.setSurfaceStyle);
  const setAccentSource = useUiStore((s) => s.setAccentSource);
  const setAccentPreset = useUiStore((s) => s.setAccentPreset);
  const setMusicGlowIntensity = useUiStore((s) => s.setMusicGlowIntensity);
  const setRimStyle = useUiStore((s) => s.setRimStyle);
  const setTintCompactWithMusic = useUiStore((s) => s.setTintCompactWithMusic);
  const toggleIdleWidget = useUiStore((s) => s.toggleIdleWidget);
  const setIdleNoteText = useUiStore((s) => s.setIdleNoteText);
  const setIdleShowSeconds = useUiStore((s) => s.setIdleShowSeconds);
  const setStartupHelloEnabled = useUiStore((s) => s.setStartupHelloEnabled);
  const triggerStartupHelloReplay = useUiStore(
    (s) => s.triggerStartupHelloReplay,
  );
  const setTopEdgeDragEnabled = useUiStore((s) => s.setTopEdgeDragEnabled);
  const resetTopEdgePosition = useUiStore((s) => s.resetTopEdgePosition);
  const setLiveActivitiesEnabled = useUiStore(
    (s) => s.setLiveActivitiesEnabled,
  );
  const setMonitorMode = useUiStore((s) => s.setMonitorMode);
  const setSelectedMonitorId = useUiStore((s) => s.setSelectedMonitorId);
  const setAutoHideOnFullscreen = useUiStore((s) => s.setAutoHideOnFullscreen);
  const setIdeAutoPomodoroEnabled = useUiStore(
    (s) => s.setIdeAutoPomodoroEnabled,
  );
  const setIdeProcessNames = useUiStore((s) => s.setIdeProcessNames);
  const setLastForegroundExe = useUiStore((s) => s.setLastForegroundExe);

  const [detectedMonitors, setDetectedMonitors] = useState<MonitorInfo[]>([]);
  const [monitorsLoading, setMonitorsLoading] = useState(false);
  const [newIdeInput, setNewIdeInput] = useState("");
  const [apiSnap, setApiSnap] = useState<LiveActivitiesStateSnapshot | null>(
    null,
  );
  const [copiedKey, setCopiedKey] = useState<"endpoint" | "cli" | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);

  const refreshDetectedMonitors = () => {
    setMonitorsLoading(true);
    void getMonitors()
      .then((list) => setDetectedMonitors(list))
      .catch(() => {})
      .finally(() => setMonitorsLoading(false));
  };

  useEffect(() => {
    refreshDetectedMonitors();
    void liveActivitiesGetState()
      .then((snap) => setApiSnap(snap))
      .catch(() => {});

    let unlisten: (() => void) | null = null;
    void listen<ContextStateEvent>("context:state", (evt) => {
      if (evt.payload) {
        setLastForegroundExe(evt.payload.foregroundExe);
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [setLastForegroundExe]);

  const handleMonitorModeChange = (nextMode: "fixed" | "follow_cursor") => {
    setMonitorMode(nextMode);
    void setMonitorRouting(nextMode, selectedMonitorId).catch(() => {});
  };

  const handleSelectMonitor = (id: string) => {
    setSelectedMonitorId(id);
    if (monitorMode === "fixed") {
      void setMonitorRouting("fixed", id).catch(() => {});
    }
  };

  const handleToggleAutoHideFullscreen = (next: boolean) => {
    setAutoHideOnFullscreen(next);
    void setContextRules(next, ideProcessNames).catch(() => {});
  };

  const handleAddIdeProcess = () => {
    const clean = newIdeInput.trim();
    if (!clean) return;
    const next = [...ideProcessNames, clean];
    setIdeProcessNames(next);
    setNewIdeInput("");
    void setContextRules(autoHideOnFullscreen, next).catch(() => {});
  };

  const handleRemoveIdeProcess = (target: string) => {
    const next = ideProcessNames.filter(
      (item) => item.toLowerCase() !== target.toLowerCase(),
    );
    setIdeProcessNames(next);
    void setContextRules(autoHideOnFullscreen, next).catch(() => {});
  };

  const handleToggleLiveApi = (next: boolean) => {
    setLiveActivitiesEnabled(next);
    void liveActivitiesSetEnabled(next)
      .then((snap) => setApiSnap(snap))
      .catch(() => {});
  };

  const handleCopySnippet = (key: "endpoint" | "cli", text: string) => {
    void clipboardWriteText(text)
      .then(() => {
        setCopiedKey(key);
        window.setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? null : prev));
        }, 1400);
      })
      .catch(() => {});
  };

  const handleSendDemoActivity = () => {
    if (demoBusy) return;
    setDemoBusy(true);
    const demoId = "settings-demo-build";
    const steps: ReadonlyArray<{
      delayMs: number;
      progress: number;
      statusText: string;
      state: "active" | "success";
      title: string;
      ttlSeconds: number;
    }> = [
      {
        delayMs: 0,
        progress: 18,
        statusText: "18%",
        state: "active",
        title: "Vite Production Build",
        ttlSeconds: 12,
      },
      {
        delayMs: 1100,
        progress: 54,
        statusText: "54%",
        state: "active",
        title: "Vite Production Build",
        ttlSeconds: 12,
      },
      {
        delayMs: 2200,
        progress: 86,
        statusText: "86%",
        state: "active",
        title: "Bundling Assets...",
        ttlSeconds: 12,
      },
      {
        delayMs: 3300,
        progress: 100,
        statusText: "Done",
        state: "success",
        title: "Build Complete",
        ttlSeconds: 4,
      },
    ];
    for (const step of steps) {
      window.setTimeout(() => {
        void liveActivitiesUpsert({
          id: demoId,
          source: "vscode",
          title: step.title,
          subtitle: "GlassIsland Music v3.8.0",
          statusText: step.statusText,
          progress: step.progress,
          state: step.state,
          icon: "terminal",
          accentColor: step.state === "success" ? "#30D158" : "#38BDF8",
          priority: 80,
          ttlSeconds: step.ttlSeconds,
        }).catch(() => {});
        if (step.state === "success") {
          setDemoBusy(false);
        }
      }, step.delayMs);
    }
  };

  const isDocked = notchStyle === "docked";
  const isPitchBlack = surfaceStyle === "pitch_black";

  const handleSelectSurface = (next: SurfaceStyle) => {
    setSurfaceStyle(next);
    const backendGlass = next === "liquid" ? "LIQUID" : "ECO";
    void setGlassMode(backendGlass).catch(() => {});
    void saveSetting("glass_mode", backendGlass, "UI");
  };

  const handleSelectNotchStyle = (next: NotchStyle) => {
    setNotchStyle(next);
    void windowSetDockedMode(next === "docked").catch(() => {});
  };

  const previewPalette = resolveEffectiveAccentPalette(
    { primary: "#9F1D2C", secondary: "#E11D48" },
    true,
    accentSource,
    accentPreset,
    isPitchBlack,
  );
  const previewSurface = computeNotchSurfaceAppearance(
    {
      surfaceStyle,
      accentSource,
      accentPreset,
      musicGlowIntensity,
      rimStyle,
      tintCompactWithMusic,
    },
    themeMode,
    previewPalette,
  );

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
          Appearance &amp; Theme Studio
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Customize your Dynamic Island material, OLED Pitch Black glow, accent
          colors, and rim lighting live.
        </p>
      </div>

      {/* Live Mini Notch Preview Card */}
      <section className="studio-card overflow-hidden rounded-2xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wide uppercase text-slate-300">
            Live Notch Preview
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-slate-200">
            {themeMode === "light"
              ? isPitchBlack
                ? "Porcelain Light"
                : surfaceStyle === "liquid"
                  ? "Liquid Light"
                  : "Frosted Light"
              : isPitchBlack
                ? "OLED Pitch Black"
                : surfaceStyle === "liquid"
                  ? "WebGL2 Liquid Glass"
                  : "Frosted Dark"}
          </span>
        </div>

        <div
          style={{
            background:
              "radial-gradient(circle at 22% 35%, rgba(56,189,248,0.22) 0%, transparent 55%), radial-gradient(circle at 78% 65%, rgba(139,92,246,0.24) 0%, transparent 55%), linear-gradient(135deg, #131B2E 0%, #0A0F1C 100%)",
          }}
          className={`relative flex h-24 w-full justify-center overflow-hidden rounded-xl border border-white/[0.08] ${
            isDocked ? "items-start pt-0" : "items-center"
          }`}
        >
          <div
            style={{
              backgroundColor: previewSurface.bodyBackground,
              backdropFilter: previewSurface.backdropFilter,
              WebkitBackdropFilter: previewSurface.backdropFilter,
              borderRadius: isDocked ? "0 0 18px 18px" : "20px",
              border: previewSurface.rimStroke
                ? `1px solid ${previewSurface.rimStroke}`
                : "1px solid transparent",
              borderTop: isDocked ? "none" : undefined,
              boxShadow: isPitchBlack
                ? "0 12px 26px -6px rgba(0,0,0,0.8)"
                : "0 10px 24px -6px rgba(0,0,0,0.45)",
            }}
            className="relative flex h-11 w-[264px] items-center justify-between overflow-hidden px-3.5 transition-all duration-300"
          >
            {/* Dynamic Music Ambient Blooms */}
            <div
              aria-hidden="true"
              style={{
                background:
                  previewSurface.secondaryBloomGradient === "none"
                    ? previewSurface.primaryBloomGradient
                    : `${previewSurface.primaryBloomGradient}, ${previewSurface.secondaryBloomGradient}`,
                opacity: previewSurface.glowOpacity > 0 ? 1 : 0,
              }}
              className="pointer-events-none absolute inset-0 transition-all duration-500"
            />
            {previewSurface.bottomAuraLine && (
              <div
                aria-hidden="true"
                style={{ background: previewSurface.bottomAuraLine }}
                className="pointer-events-none absolute inset-x-4 bottom-0 h-[1.5px]"
              />
            )}

            <div className="relative z-10 flex items-center gap-2.5">
              <div
                style={{
                  background: `linear-gradient(135deg, ${previewPalette.primary} 0%, ${previewPalette.secondary} 100%)`,
                  boxShadow: `0 0 12px ${previewPalette.primary}66`,
                }}
                className="flex h-6 w-6 items-center justify-center rounded-full ring-2 ring-black/60"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-black/80" />
              </div>
              <div className="flex flex-col leading-tight">
                <span
                  className={`text-[11px] font-semibold ${
                    previewSurface.effectiveIsDark
                      ? "text-white"
                      : "text-slate-900"
                  }`}
                >
                  Midnight City
                </span>
                <span
                  className={`text-[9.5px] ${
                    previewSurface.effectiveIsDark
                      ? "text-white/65"
                      : "text-slate-600"
                  }`}
                >
                  M83 · Spotify
                </span>
              </div>
            </div>

            <div className="relative z-10 flex items-end gap-[2.5px]">
              {[6, 12, 9, 14, 7].map((h, i) => (
                <span
                  key={i}
                  style={{
                    height: `${h}px`,
                    background: `linear-gradient(180deg, ${previewPalette.primary} 0%, ${previewPalette.secondary} 100%)`,
                  }}
                  className="w-[2.5px] rounded-full"
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Surface Material Selector (Pitch Black / Frosted / Liquid) */}
      <section className="studio-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-300" />
            <h3 className="text-sm font-medium text-white">Surface Material</h3>
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${
              dxgiSupported
                ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
                : "border-amber-400/25 bg-amber-500/10 text-amber-200"
            }`}
          >
            {dxgiSupported ? "DXGI Ready" : "Win10 Fallback"}
          </span>
        </div>

        <div className="mt-3.5 grid grid-cols-3 gap-2.5">
          {SURFACE_MATERIALS.map((mat) => {
            const active = surfaceStyle === mat.id;
            const disabled = !dxgiSupported && mat.id === "liquid";
            return (
              <button
                key={mat.id}
                type="button"
                disabled={disabled}
                onClick={() => handleSelectSurface(mat.id)}
                className={`group flex cursor-pointer flex-col rounded-xl border px-3 py-2.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                  active
                    ? "border-sky-300/50 bg-white/[0.09] text-white shadow-[0_0_24px_-8px_rgba(56,189,248,0.55),inset_0_1px_0_rgba(255,255,255,0.16)]"
                    : "border-white/[0.07] bg-white/[0.02] text-slate-200 hover:border-white/15 hover:bg-white/[0.045]"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      style={{ background: mat.swatch }}
                      className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full ring-1 ring-white/30"
                    >
                      {mat.id === "pitch_black" ? (
                        <CircleDot className="h-2 w-2 text-sky-300" />
                      ) : mat.id === "liquid" ? (
                        <Droplets className="h-2 w-2 text-white" />
                      ) : null}
                    </span>
                    <span className="text-xs font-semibold">{mat.label}</span>
                  </div>
                  {mat.badge && (
                    <span className="rounded-full bg-white/10 px-1.5 py-0.2 font-mono text-[8.5px] font-bold text-sky-200">
                      {mat.badge}
                    </span>
                  )}
                </div>
                <span className="mt-1 text-[10.5px] leading-snug text-slate-400">
                  {mat.desc}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Color & Dynamic Music Glow Studio */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-sky-300" />
              <div>
                <h3 className="text-sm font-medium text-white">
                  Accent Color &amp; Music Glow
                </h3>
                <p className="text-[11px] text-slate-400">
                  Match album art automatically or pick a calibrated signature
                  color.
                </p>
              </div>
            </div>
            <div className="inline-flex rounded-full border border-white/10 bg-black/30 p-0.5">
              <button
                type="button"
                onClick={() => setAccentSource("music")}
                className={`cursor-pointer rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
                  accentSource === "music"
                    ? "bg-white/15 text-white shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                From Music
              </button>
              <button
                type="button"
                onClick={() => setAccentSource("preset")}
                className={`cursor-pointer rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
                  accentSource === "preset"
                    ? "bg-white/15 text-white shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Custom Preset
              </button>
            </div>
          </div>

          {/* 6 Calibrated Preset Swatches */}
          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            {ACCENT_PRESETS.map((preset) => {
              const selected =
                accentSource === "preset" && accentPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setAccentSource("preset");
                    setAccentPreset(preset.id as AccentPresetId);
                  }}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all ${
                    selected
                      ? "border-white/40 bg-white/14 text-white shadow-sm"
                      : "border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-white/20 hover:bg-white/[0.08]"
                  }`}
                >
                  <span
                    style={{
                      background: `linear-gradient(135deg, ${preset.primary} 0%, ${preset.secondary} 100%)`,
                      boxShadow: selected
                        ? `0 0 10px ${preset.primary}99`
                        : undefined,
                    }}
                    className="h-3.5 w-3.5 rounded-full ring-1 ring-white/30"
                  />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Music Glow Intensity Slider */}
        <div className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-white">
                Music Glow Intensity
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Controls the ambient color aura inside Pitch Black and Glass
                surfaces.
              </p>
            </div>
            <span className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 font-mono text-xs font-semibold text-sky-200">
              {musicGlowIntensity}%
            </span>
          </div>
          <div className="mt-3">
            <PrecisionGlassSlider
              value={musicGlowIntensity}
              thumbSizePx={14}
              trackHeightPx={6}
              ariaLabel="Music Glow Intensity"
              fillBackground={`linear-gradient(90deg, ${previewPalette.primary} 0%, ${previewPalette.secondary} 100%)`}
              onChange={setMusicGlowIntensity}
            />
          </div>
        </div>

        {/* Rim Style Selector */}
        <div className="flex items-center justify-between gap-4 p-4">
          <div>
            <p className="text-xs font-medium text-white">
              Notch Border / Rim Style
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Choose matte bezel-less, crisp hairline, or music-tinted luminous
              rim.
            </p>
          </div>
          <div className="inline-flex rounded-full border border-white/10 bg-black/30 p-0.5">
            {RIM_STYLES.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setRimStyle(item.id)}
                className={`cursor-pointer rounded-full px-3 py-1 text-[11px] font-medium transition-all ${
                  rimStyle === item.id
                    ? "bg-white/15 text-white shadow-sm"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <ToggleRow
          title="Tint Compact Bar with Music Color"
          description="Softly tint compact waveform bars, tucked indicator, and pet eyes with the active track palette."
          checked={tintCompactWithMusic}
          onChange={setTintCompactWithMusic}
        />
      </section>

      {/* Theme Tone & Visual Companions */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-center justify-between gap-4 p-4">
          <div>
            <p className="text-xs font-medium text-white">Theme Tone</p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Switch between Obsidian Dark and Luminous Porcelain Light across
              any surface style.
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
              Porcelain Light
            </button>
          </div>
        </div>
        <ToggleRow
          title="Liquid Wave Edge"
          description="Silky dual-layer audio-reactive liquid wave along the bottom edge of the notch while playing."
          checked={liquidWaveEnabled}
          onChange={setLiquidWaveEnabled}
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
        <div className="flex items-center justify-between gap-4 p-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-white">
              Startup &ldquo;hello&rdquo; Greeting
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Play an Apple-style handwritten cursive welcome animation on the
              notch when GlassIsland launches.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={triggerStartupHelloReplay}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-sky-300/40 hover:bg-sky-400/15 hover:text-white active:scale-95"
            >
              <Play className="h-2.5 w-2.5 fill-current" />
              <span>Replay</span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={startupHelloEnabled}
              aria-label='Toggle Startup "hello" Greeting'
              onClick={() => setStartupHelloEnabled(!startupHelloEnabled)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                startupHelloEnabled
                  ? "bg-sky-400"
                  : "border border-white/15 bg-white/10"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                  startupHelloEnabled ? "translate-x-[18px]" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* Idle Notch & Pill Display Studio (`FEAT-3.7.0`) */}
      <section className="studio-card rounded-2xl p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium text-white">
              Idle Notch &amp; Pill Display
            </h3>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              When music and timers are idle: shows selected info widgets below,
              or the Idle Pet if enabled, or collapses into a slim horizontal
              bar when both are off.
            </p>
          </div>
          <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-slate-200">
            {resolveActiveIdleWidgets(idleWidgets, idleNoteText).length > 0
              ? "Custom Info"
              : petEnabled
                ? "Idle Pet"
                : "Slim Bar"}
          </span>
        </div>

        {/* 4 Interactive Widget Toggle Pills */}
        <div className="mt-3.5 grid grid-cols-4 gap-2">
          {(
            [
              { id: "clock", label: "Time", icon: Clock },
              { id: "weather", label: "Weather", icon: CloudSun },
              { id: "note", label: "Quick Note", icon: StickyNote },
              { id: "system", label: "Battery", icon: BatteryCharging },
            ] as ReadonlyArray<{
              id: IdleWidgetKind;
              label: string;
              icon: typeof Clock;
            }>
          ).map((item) => {
            const Icon = item.icon;
            const active = idleWidgets.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggleIdleWidget(item.id)}
                className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition-all ${
                  active
                    ? "border-sky-300/50 bg-sky-400/15 text-white shadow-[0_0_16px_-6px_rgba(56,189,248,0.55)]"
                    : "border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-white/20 hover:bg-white/[0.07]"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Show Seconds toggle when Time widget is active */}
        {idleWidgets.includes("clock") && (
          <div className="mt-3 flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2">
            <span className="text-[11px] font-medium text-slate-200">
              Show live seconds (`HH:MM:SS`)
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={idleShowSeconds}
              onClick={() => setIdleShowSeconds(!idleShowSeconds)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                idleShowSeconds
                  ? "border-sky-300/60 bg-sky-500/80"
                  : "border-white/15 bg-white/10"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                  idleShowSeconds ? "translate-x-4" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>
        )}

        {/* Custom Idle Note input */}
        <div className="mt-3 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[10.5px]">
            <label
              htmlFor="idle-note-input"
              className="font-medium text-slate-300"
            >
              Custom Idle Note
            </label>
            <span className="font-mono text-slate-400">
              {idleNoteText.length}/{MAX_IDLE_NOTE_CHARS}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              id="idle-note-input"
              type="text"
              maxLength={MAX_IDLE_NOTE_CHARS}
              value={idleNoteText}
              onChange={(e) => setIdleNoteText(e.target.value)}
              placeholder="e.g. Focus · Deep Work, Meeting at 15:00..."
              className="w-full rounded-xl border border-white/10 bg-[#0c101c] px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none transition-colors focus:border-sky-400/60"
            />
            {idleNoteText.length > 0 && (
              <button
                type="button"
                onClick={() => setIdleNoteText("")}
                aria-label="Clear custom idle note"
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/12 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Live Miniature Idle Preview */}
        <div className="mt-3.5 flex h-14 w-full justify-center overflow-hidden rounded-xl border border-white/[0.07] bg-[#070B14] pt-0">
          {(() => {
            const activePreview = resolveActiveIdleWidgets(
              idleWidgets,
              idleNoteText,
            );
            const isThin = activePreview.length === 0 && !petEnabled;
            return (
              <div
                className={`flex items-center justify-center transition-all duration-300 ${
                  isDocked ? "self-start" : "self-center"
                }`}
              >
                <div
                  style={{
                    backgroundColor: previewSurface.bodyBackground,
                    borderRadius: isThin
                      ? isDocked
                        ? "0 0 8px 8px"
                        : "9999px"
                      : isDocked
                        ? "0 0 14px 14px"
                        : "9999px",
                    border: "1px solid rgba(255,255,255,0.14)",
                    borderTop: isDocked ? "none" : undefined,
                  }}
                  className={
                    isThin
                      ? "flex h-[8px] w-[124px] items-center justify-center"
                      : "flex h-[28px] items-center gap-2 px-3 text-[10px] font-medium text-white/90"
                  }
                >
                  {isThin ? (
                    <span className="h-[2.5px] w-[36px] rounded-full bg-white/45" />
                  ) : activePreview.length > 0 ? (
                    <>
                      {activePreview.map((kind, i) => (
                        <span
                          key={kind}
                          className="inline-flex items-center gap-1 font-mono tabular-nums"
                        >
                          {i > 0 && <span className="text-white/25">|</span>}
                          {kind === "clock" && (
                            <span>
                              {idleShowSeconds ? "14:35:12" : "14:35"} Thu 10
                            </span>
                          )}
                          {kind === "weather" && <span>⛅ 30°</span>}
                          {kind === "note" && (
                            <span className="max-w-[90px] truncate font-sans">
                              {idleNoteText.trim()}
                            </span>
                          )}
                          {kind === "system" && (
                            <span className="text-emerald-300">⚡ 88%</span>
                          )}
                        </span>
                      ))}
                    </>
                  ) : (
                    <span className="flex items-center gap-2">
                      <span
                        style={{ backgroundColor: previewPalette.primary }}
                        className="h-2 w-1.5 rounded-full"
                      />
                      <span
                        style={{ backgroundColor: previewPalette.primary }}
                        className="h-2 w-1.5 rounded-full"
                      />
                      <span className="text-[9.5px] text-white/60">
                        Idle Pet
                      </span>
                    </span>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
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
                  fill={isPitchBlack ? "#050507" : "#182034"}
                  stroke="rgba(255,255,255,0.18)"
                  strokeWidth="0.9"
                />
                <circle cx="25" cy="9" r="3.5" fill={previewPalette.primary} />
                <rect
                  x="34"
                  y="7.5"
                  width="26"
                  height="3"
                  rx="1.5"
                  fill="rgba(255,255,255,0.7)"
                />
                <circle cx="71" cy="9" r="2.2" fill={previewPalette.secondary} />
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
                  fill={isPitchBlack ? "#050507" : "#182034"}
                  stroke="rgba(255,255,255,0.22)"
                  strokeWidth="1"
                />
                <circle cx="24" cy="11" r="4" fill={previewPalette.primary} />
                <rect
                  x="33"
                  y="9.5"
                  width="26"
                  height="3"
                  rx="1.5"
                  fill="rgba(255,255,255,0.65)"
                />
                <circle cx="71" cy="11" r="2.2" fill={previewPalette.secondary} />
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
          <div className="flex items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-medium text-white">
                  Top-Edge Horizontal Drag
                </p>
                <span className="rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] tabular-nums text-slate-200">
                  {topEdgeOffsetX === 0
                    ? "Centered"
                    : `${topEdgeOffsetX > 0 ? "+" : ""}${topEdgeOffsetX} px`}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Drag GlassIsland left or right along the top screen edge
                (vertically locked to the top bezel).
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              {topEdgeOffsetX !== 0 && (
                <button
                  type="button"
                  onClick={() => {
                    resetTopEdgePosition();
                    void setIslandTopEdgeOffset(0, 280).catch(() => {});
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-sky-300/40 hover:bg-sky-400/15 hover:text-white active:scale-95"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset Center</span>
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={topEdgeDragEnabled}
                aria-label="Toggle Top-Edge Horizontal Drag"
                onClick={() => setTopEdgeDragEnabled(!topEdgeDragEnabled)}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  topEdgeDragEnabled
                    ? "bg-sky-400"
                    : "border border-white/15 bg-white/10"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                    topEdgeDragEnabled ? "translate-x-[18px]" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>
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

      {/* Context Rules & Smart Multi-Monitor (`FEAT-3.9.0`) */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-start justify-between gap-4 p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Monitor className="h-4 w-4 text-sky-300" />
              <h3 className="text-sm font-medium text-white">
                Context Rules &amp; Multi-Monitor
              </h3>
              {lastForegroundExe && (
                <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                  Detected: {lastForegroundExe}
                </span>
              )}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              Route GlassIsland across displays, auto-hide during fullscreen
              games/video, and auto-surface Pomodoro focus in your IDE.
            </p>
          </div>
          <button
            type="button"
            onClick={refreshDetectedMonitors}
            disabled={monitorsLoading}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[10.5px] font-medium text-slate-200 transition-colors hover:bg-white/[0.1] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${monitorsLoading ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
        </div>

        {/* Multi-Monitor Mode & Display Selector */}
        <div className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-white">
                Multi-Monitor Routing
              </p>
              <p className="text-[11px] text-slate-400">
                Pin to a single display or glide smoothly to whichever monitor
                holds your cursor (350ms anti-jitter dwell).
              </p>
            </div>
            <div className="inline-flex rounded-full border border-white/10 bg-black/30 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => handleMonitorModeChange("fixed")}
                className={`cursor-pointer rounded-full px-3 py-1 font-medium transition-colors ${
                  monitorMode === "fixed"
                    ? "bg-white text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                Fixed Display
              </button>
              <button
                type="button"
                onClick={() => handleMonitorModeChange("follow_cursor")}
                className={`cursor-pointer rounded-full px-3 py-1 font-medium transition-colors ${
                  monitorMode === "follow_cursor"
                    ? "bg-white text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                Follow Cursor
              </button>
            </div>
          </div>

          {detectedMonitors.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {detectedMonitors.map((mon) => {
                const isSelected =
                  selectedMonitorId.toLowerCase() ===
                    mon.monitor_id.toLowerCase() ||
                  (selectedMonitorId === "PRIMARY" && mon.is_primary);
                return (
                  <button
                    key={mon.monitor_id}
                    type="button"
                    onClick={() => handleSelectMonitor(mon.monitor_id)}
                    className={`flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors ${
                      isSelected && monitorMode === "fixed"
                        ? "border-sky-400/50 bg-sky-500/15 text-white"
                        : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">{mon.name}</p>
                      <p className="font-mono text-[10px] text-slate-400">
                        {mon.width_px}×{mon.height_px} ·{" "}
                        {Math.round(mon.dpi_scale * 100)}%
                      </p>
                    </div>
                    {isSelected && monitorMode === "fixed" && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Context-Aware Auto Rules */}
        <ToggleRow
          title="Auto-Hide in Fullscreen Games & Video"
          description="Automatically hide the island when a borderless/fullscreen game or video plays on the island's monitor, restoring on Alt+Tab."
          checked={autoHideOnFullscreen}
          onChange={handleToggleAutoHideFullscreen}
        />

        <ToggleRow
          title="Auto-Show Pomodoro in IDE"
          description="Automatically start a 25-minute Focus Pomodoro when switching to a configured IDE (only when no timer is already running; 15s cooldown)."
          checked={ideAutoPomodoroEnabled}
          onChange={setIdeAutoPomodoroEnabled}
        />

        <div className="flex flex-col gap-2.5 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-300">
              Configured IDE Executables
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newIdeInput}
                onChange={(e) => setNewIdeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddIdeProcess();
                  }
                }}
                placeholder="e.g. nvim-qt.exe"
                className="h-7 w-36 rounded-lg border border-white/12 bg-black/30 px-2 font-mono text-[10.5px] text-white placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddIdeProcess}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-white/12 bg-white/10 px-2 text-[10.5px] font-medium text-white hover:bg-white/20"
              >
                <Plus className="h-3 w-3" />
                <span>Add</span>
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ideProcessNames.map((exe) => (
              <span
                key={exe}
                className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 font-mono text-[10px] text-slate-200"
              >
                <span>{exe}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveIdeProcess(exe)}
                  aria-label={`Remove ${exe}`}
                  className="cursor-pointer rounded-full text-slate-400 hover:text-white"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Live Activities Local API (`FEAT-3.8.0`) */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-start justify-between gap-4 p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="h-4 w-4 text-sky-300" />
              <h3 className="text-sm font-medium text-white">
                Live Activities API
              </h3>
              <span
                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                  apiSnap?.running
                    ? "border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                    : "border-white/10 bg-white/[0.05] text-slate-300"
                }`}
              >
                {apiSnap?.running ? "Listening · 127.0.0.1:17845" : "Stopped"}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
              Push real-time build progress, CI jobs, or meeting countdowns to
              the notch over loopback HTTP/WebSocket or CLI.
            </p>
          </div>
        </div>

        <ToggleRow
          title="Local Live Activities API (127.0.0.1:17845)"
          description="Loopback-only HTTP & WebSocket server for CLI scripts, VS Code tasks, and local automations."
          checked={liveActivitiesEnabled}
          onChange={handleToggleLiveApi}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                handleCopySnippet(
                  "endpoint",
                  `${apiSnap?.endpointHttp ?? "http://127.0.0.1:17845"}/v1/activities/upsert  |  ${apiSnap?.endpointWs ?? "ws://127.0.0.1:17845/v1/ws"}`,
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white"
            >
              {copiedKey === "endpoint" ? (
                <Check className="h-3 w-3 text-emerald-300" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>
                {copiedKey === "endpoint" ? "Copied!" : "Copy HTTP/WS Endpoint"}
              </span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleCopySnippet(
                  "cli",
                  `node tools/glassisland-cli/glassisland.mjs run --title "Build" -- npm run build`,
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white"
            >
              {copiedKey === "cli" ? (
                <Check className="h-3 w-3 text-emerald-300" />
              ) : (
                <Terminal className="h-3 w-3" />
              )}
              <span>
                {copiedKey === "cli" ? "Copied!" : "Copy CLI Command"}
              </span>
            </button>
          </div>
          <button
            type="button"
            disabled={demoBusy || !liveActivitiesEnabled}
            onClick={handleSendDemoActivity}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-sky-300/40 bg-sky-400/18 px-3 py-1 text-[11px] font-semibold text-sky-100 transition-colors hover:bg-sky-400/28 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Play className="h-2.5 w-2.5 fill-current" />
            <span>{demoBusy ? "Sending Demo..." : "Send Demo Activity"}</span>
          </button>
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
