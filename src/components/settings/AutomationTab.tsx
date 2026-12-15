import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import {
  Activity,
  Check,
  Code2,
  Copy,
  Cpu,
  FolderOpen,
  Globe,
  Monitor,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  Terminal,
  X,
} from "lucide-react";
import {
  clipboardWriteText,
  getMonitors,
  liveActivitiesGetState,
  liveActivitiesOpenIntegrationFolder,
  liveActivitiesSetEnabled,
  liveActivitiesSetProbesConfig,
  liveActivitiesUpsert,
  setContextRules,
  setMonitorRouting,
  type ContextStateEvent,
  type LiveActivitiesStateSnapshot,
  type SystemProbesConfig,
} from "../../ipc";
import { useUiStore } from "../../store";
import type { MonitorInfo } from "../../types";

function UnifiedToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-3.5">
      <div className="min-w-0">
        <p className="text-[12.5px] font-medium text-white">{title}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors ${
          checked ? "bg-[#4F6AF5]" : "bg-white/15"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}

/**
 * Dedicated Automation, Multi-Monitor & Local Live Activities API settings tab (`HOTFIX-3.9.1`).
 */
export function AutomationTab() {
  const liveActivitiesEnabled = useUiStore((s) => s.liveActivitiesEnabled);
  const monitorMode = useUiStore((s) => s.monitorMode);
  const selectedMonitorId = useUiStore((s) => s.selectedMonitorId);
  const autoHideOnFullscreen = useUiStore((s) => s.autoHideOnFullscreen);
  const ideAutoPomodoroEnabled = useUiStore((s) => s.ideAutoPomodoroEnabled);
  const ideProcessNames = useUiStore((s) => s.ideProcessNames);
  const lastForegroundExe = useUiStore((s) => s.lastForegroundExe);
  const probeNetworkEnabled = useUiStore((s) => s.probeNetworkEnabled);
  const probeNetworkThresholdMbps = useUiStore(
    (s) => s.probeNetworkThresholdMbps,
  );
  const probeNetworkAlwaysShow = useUiStore((s) => s.probeNetworkAlwaysShow);
  const probeDockerEnabled = useUiStore((s) => s.probeDockerEnabled);
  const probeRenderEnabled = useUiStore((s) => s.probeRenderEnabled);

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
  const setProbeNetworkEnabled = useUiStore((s) => s.setProbeNetworkEnabled);
  const setProbeNetworkThresholdMbps = useUiStore(
    (s) => s.setProbeNetworkThresholdMbps,
  );
  const setProbeNetworkAlwaysShow = useUiStore(
    (s) => s.setProbeNetworkAlwaysShow,
  );
  const setProbeDockerEnabled = useUiStore((s) => s.setProbeDockerEnabled);
  const setProbeRenderEnabled = useUiStore((s) => s.setProbeRenderEnabled);

  const [detectedMonitors, setDetectedMonitors] = useState<MonitorInfo[]>([]);
  const [monitorsLoading, setMonitorsLoading] = useState(false);
  const [newIdeInput, setNewIdeInput] = useState("");
  const [apiSnap, setApiSnap] = useState<LiveActivitiesStateSnapshot | null>(
    null,
  );
  const [copiedKey, setCopiedKey] = useState<
    "endpoint" | "cli" | "vscode" | "chrome" | "edge" | null
  >(null);
  const [folderFeedback, setFolderFeedback] = useState<string | null>(null);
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

    let unlistenContext: (() => void) | null = null;
    let unlistenLive: (() => void) | null = null;
    void listen<ContextStateEvent>("context:state", (evt) => {
      if (evt.payload) {
        setLastForegroundExe(evt.payload.foregroundExe);
      }
    })
      .then((fn) => {
        unlistenContext = fn;
      })
      .catch(() => {});
    void listen<LiveActivitiesStateSnapshot>("live-activities:state", (evt) => {
      if (evt.payload) {
        setApiSnap(evt.payload);
      }
    })
      .then((fn) => {
        unlistenLive = fn;
      })
      .catch(() => {});
    return () => {
      if (unlistenContext) unlistenContext();
      if (unlistenLive) unlistenLive();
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

  const syncProbesToRust = (overrides: Partial<SystemProbesConfig>) => {
    const nextConfig: SystemProbesConfig = {
      networkEnabled: overrides.networkEnabled ?? probeNetworkEnabled,
      networkThresholdMbps:
        overrides.networkThresholdMbps ?? probeNetworkThresholdMbps,
      networkAlwaysShow: overrides.networkAlwaysShow ?? probeNetworkAlwaysShow,
      dockerEnabled: overrides.dockerEnabled ?? probeDockerEnabled,
      renderEnabled: overrides.renderEnabled ?? probeRenderEnabled,
    };
    void liveActivitiesSetProbesConfig(nextConfig).catch(() => {});
  };

  const activeSources = Array.from(
    new Set((apiSnap?.items ?? []).map((item) => item.source).filter(Boolean)),
  );

  const handleCopySnippet = (
    key: "endpoint" | "cli" | "vscode" | "chrome" | "edge",
    text: string,
  ) => {
    void clipboardWriteText(text)
      .then(() => {
        setCopiedKey(key);
        window.setTimeout(
          () => setCopiedKey((prev) => (prev === key ? null : prev)),
          1600,
        );
      })
      .catch(() => {});
  };

  const handleOpenExtensionFolder = (target: "vscode" | "browser") => {
    setFolderFeedback(null);
    void liveActivitiesOpenIntegrationFolder(target)
      .then(() => {
        setFolderFeedback(
          target === "vscode"
            ? "Opened VS Code extension folder in Explorer."
            : "Opened Chrome / Edge extension folder in Explorer.",
        );
        window.setTimeout(() => setFolderFeedback(null), 2600);
      })
      .catch(() => {
        setFolderFeedback(
          `Could not locate integrations/${target}-glassisland folder.`,
        );
        window.setTimeout(() => setFolderFeedback(null), 3200);
      });
  };

  const handleSendDemoActivity = () => {
    if (demoBusy) return;
    setDemoBusy(true);
    void liveActivitiesUpsert({
      id: "demo-build",
      source: "GlassIsland CLI",
      title: "Building Release Bundle",
      subtitle: "tauri build --release",
      statusText: "72%",
      progress: 0.72,
      state: "active",
      icon: "terminal",
      accentColor: "#4F6AF5",
      priority: 10,
      ttlSeconds: 30,
    })
      .catch(() => {})
      .finally(() => setDemoBusy(false));
  };

  return (
    <div className="flex flex-col gap-5 pb-4">
      {/* 1. Smart Multi-Monitor Routing */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-start justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Monitor className="h-4 w-4 text-[#7C93FF]" />
              <h3 className="text-[13px] font-semibold text-white">
                Multi-Monitor Routing
              </h3>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Pin GlassIsland to a single display or glide smoothly to whichever
              monitor holds your cursor (350ms anti-jitter dwell).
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

        <div className="flex flex-col gap-3.5 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[12px] font-medium text-slate-200">
              Routing Mode
            </span>
            <div className="inline-flex rounded-full border border-white/10 bg-black/30 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => handleMonitorModeChange("fixed")}
                className={`cursor-pointer whitespace-nowrap rounded-full px-3 py-1 font-medium transition-colors ${
                  monitorMode === "fixed"
                    ? "bg-[#4F6AF5] text-white shadow-sm"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                Fixed Display
              </button>
              <button
                type="button"
                onClick={() => handleMonitorModeChange("follow_cursor")}
                className={`cursor-pointer whitespace-nowrap rounded-full px-3 py-1 font-medium transition-colors ${
                  monitorMode === "follow_cursor"
                    ? "bg-[#4F6AF5] text-white shadow-sm"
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
                    className={`flex cursor-pointer items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                      isSelected && monitorMode === "fixed"
                        ? "border-[#4F6AF5]/60 bg-[#4F6AF5]/15 text-white"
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
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#7C93FF]" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 2. Context-Aware Rules */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-start justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="h-4 w-4 text-[#7C93FF]" />
              <h3 className="text-[13px] font-semibold text-white">
                Context-Aware Rules
              </h3>
              {lastForegroundExe && (
                <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                  Detected: {lastForegroundExe}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Automatically adapt notch visibility and focus timers to your
              active app.
            </p>
          </div>
        </div>

        <UnifiedToggleRow
          title="Auto-Hide in Fullscreen Games & Video"
          description="Hide the island when a borderless or exclusive fullscreen app runs on the island's monitor, restoring cleanly on Alt+Tab."
          checked={autoHideOnFullscreen}
          onChange={handleToggleAutoHideFullscreen}
        />

        <UnifiedToggleRow
          title="Auto-Show Pomodoro in IDE"
          description="Automatically start a 25-minute Focus Pomodoro when switching into a configured IDE (non-destructive; 15s cooldown)."
          checked={ideAutoPomodoroEnabled}
          onChange={setIdeAutoPomodoroEnabled}
        />

        <div className="flex flex-col gap-2.5 px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-slate-200">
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
                className="h-7 w-36 rounded-lg border border-white/12 bg-black/30 px-2 font-mono text-[10.5px] text-white placeholder:text-slate-500 focus:border-[#4F6AF5] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddIdeProcess}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-white/12 bg-white/10 px-2.5 text-[10.5px] font-medium text-white hover:bg-white/20"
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

      {/* 3. Open Live Activities API */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-start justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Terminal className="h-4 w-4 text-[#7C93FF]" />
              <h3 className="text-[13px] font-semibold text-white">
                Open Live Activities API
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
              <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                {activeSources.length > 0
                  ? `Active: ${activeSources.join(" · ")}`
                  : "Idle · Ready for VS Code & Browser Extensions"}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Push real-time build progress, CI jobs, or script status to the
              notch via loopback HTTP/WebSocket or the CLI helper.
            </p>
          </div>
        </div>

        <UnifiedToggleRow
          title="Local Live Activities Server (127.0.0.1:17845)"
          description="Loopback-only HTTP & WebSocket server for local CLI scripts, VS Code tasks, and build watchers."
          checked={liveActivitiesEnabled}
          onChange={handleToggleLiveApi}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                handleCopySnippet(
                  "endpoint",
                  apiSnap?.endpointHttp ??
                    "http://127.0.0.1:17845/api/v1/activities",
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white"
            >
              {copiedKey === "endpoint" ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>
                {copiedKey === "endpoint" ? "Copied!" : "Copy Endpoint"}
              </span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleCopySnippet(
                  "cli",
                  `node tools/glassisland-cli/index.mjs push --id build --title "Building..." --progress 0.5`,
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white"
            >
              {copiedKey === "cli" ? (
                <Check className="h-3 w-3 text-emerald-400" />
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
            disabled={demoBusy}
            onClick={handleSendDemoActivity}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#4F6AF5] px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#5E77F7] active:scale-95 disabled:opacity-50"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>Send Demo Activity</span>
          </button>
        </div>
      </section>

      {/* 4. Built-In System & Container Monitors (FEAT-4.0.0-P1) */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-start justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#7C93FF]" />
              <h3 className="text-[13px] font-semibold text-white">
                Built-In System &amp; Container Monitors
              </h3>
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Native Rust local probes feeding the notch directly with zero
              subprocess popups or browser overhead.
            </p>
          </div>
        </div>

        <div className="flex flex-col">
          <UnifiedToggleRow
            title="Real-Time Network Speed"
            description="Surfaces live aggregate download & upload speed on the notch during large transfers."
            checked={probeNetworkEnabled}
            onChange={(next) => {
              setProbeNetworkEnabled(next);
              syncProbesToRust({ networkEnabled: next });
            }}
          />
          {probeNetworkEnabled && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-3.5">
              <span className="text-[11px] font-medium text-slate-300">
                Trigger Threshold
              </span>
              <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/10 bg-black/25 p-0.5 text-[10.5px]">
                {[1, 2, 5, 10].map((mbps) => {
                  const selected =
                    !probeNetworkAlwaysShow &&
                    probeNetworkThresholdMbps === mbps;
                  return (
                    <button
                      key={mbps}
                      type="button"
                      onClick={() => {
                        setProbeNetworkAlwaysShow(false);
                        setProbeNetworkThresholdMbps(mbps);
                        syncProbesToRust({
                          networkAlwaysShow: false,
                          networkThresholdMbps: mbps,
                        });
                      }}
                      className={`cursor-pointer whitespace-nowrap rounded-full px-2.5 py-1 font-medium transition-colors ${
                        selected
                          ? "bg-[#4F6AF5] text-white shadow-sm"
                          : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {mbps} MB/s
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setProbeNetworkAlwaysShow(true);
                    syncProbesToRust({ networkAlwaysShow: true });
                  }}
                  className={`cursor-pointer whitespace-nowrap rounded-full px-2.5 py-1 font-medium transition-colors ${
                    probeNetworkAlwaysShow
                      ? "bg-[#4F6AF5] text-white shadow-sm"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  Always
                </button>
              </div>
            </div>
          )}
        </div>

        <UnifiedToggleRow
          title="Docker Containers"
          description="Reads Docker Desktop locally via named pipe — zero terminal popups."
          checked={probeDockerEnabled}
          onChange={(next) => {
            setProbeDockerEnabled(next);
            syncProbesToRust({ dockerEnabled: next });
          }}
        />

        <UnifiedToggleRow
          title="Video Render & Encode Watcher"
          description="Tracks FFmpeg, HandBrake, Blender, Media Encoder & Resolve with live elapsed duration."
          checked={probeRenderEnabled}
          onChange={(next) => {
            setProbeRenderEnabled(next);
            syncProbesToRust({ renderEnabled: next });
          }}
        />
      </section>

      {/* 5. Plug-and-Play Extensions Ecosystem Hub (FEAT-4.0.0-P2) */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-start justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Puzzle className="h-4 w-4 text-[#7C93FF]" />
              <h3 className="text-[13px] font-semibold text-white">
                Plug-and-Play Extensions
              </h3>
              {folderFeedback && (
                <span className="rounded-full border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-200">
                  {folderFeedback}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Zero-dependency companion extensions for VS Code / Cursor and
              Chrome / Edge connecting directly to 127.0.0.1:17845.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2">
          {/* VS Code & Cursor Extension */}
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
            <div>
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-[#7C93FF]" />
                <h4 className="text-xs font-semibold text-white">
                  VS Code &amp; Cursor Extension
                </h4>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                Streams tasks, long terminal &amp; AI agent commands (&gt;=2s),
                workspace compiler errors, and active debug sessions.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  handleCopySnippet(
                    "vscode",
                    "powershell -ExecutionPolicy Bypass -File .\\integrations\\vscode-glassisland\\install.ps1",
                  )
                }
                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#4F6AF5] px-2.5 py-1 text-[10.5px] font-semibold text-white transition-colors hover:bg-[#5E77F7]"
              >
                {copiedKey === "vscode" ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>
                  {copiedKey === "vscode"
                    ? "Copied!"
                    : "Copy 1-Click Install"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenExtensionFolder("vscode")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white"
              >
                <FolderOpen className="h-3 w-3" />
                <span>Open Folder</span>
              </button>
            </div>
          </div>

          {/* Chrome & Edge MV3 Extension */}
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
            <div>
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#7C93FF]" />
                <h4 className="text-xs font-semibold text-white">
                  Chrome &amp; Edge Extension (MV3)
                </h4>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                Tracks large browser downloads with progress bars and live
                Google Meet, Zoom &amp; Teams meeting timers.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  handleCopySnippet("chrome", "chrome://extensions")
                }
                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#4F6AF5] px-2.5 py-1 text-[10.5px] font-semibold text-white transition-colors hover:bg-[#5E77F7]"
              >
                {copiedKey === "chrome" ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>
                  {copiedKey === "chrome" ? "Copied!" : "chrome://extensions"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleCopySnippet("edge", "edge://extensions")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white"
              >
                {copiedKey === "edge" ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>
                  {copiedKey === "edge" ? "Copied!" : "edge://extensions"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenExtensionFolder("browser")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-slate-200 hover:bg-white/[0.12] hover:text-white"
              >
                <FolderOpen className="h-3 w-3" />
                <span>Open Folder</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
