import { useEffect, useId, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BatteryCharging,
  Cpu,
  HardDrive,
  MemoryStick,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from "lucide-react";
import {
  systemGetPcTelemetry,
  systemSetBrightness,
  systemVolumeSet,
  systemVolumeToggleMute,
  type PcTelemetry,
} from "../../ipc";
import { buildSparklinePath, formatNetworkRate } from "../../utils/hudLogic";
import { CircularRingGauge } from "../island/CircularRingGauge";
import { PrecisionGlassSlider } from "../ui/PrecisionGlassSlider";

const TELEMETRY_POLL_MS = 1500;
const SPARKLINE_POINTS = 20;

function formatRemainingTime(mins: number | null): string {
  if (mins === null || mins <= 0) return "On Battery";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

/**
 * Artistic Liquid-Glass Telemetry Bento (`SYSTEM` tab).
 * Features radial halo metric cards, gradient drive bars, a real-time 20-point
 * SVG network area sparkline, and sculpted Volume + Brightness ring sliders.
 */
export function SystemMonitorPanel() {
  const rxGradId = useId();
  const txGradId = useId();
  const [data, setData] = useState<PcTelemetry | null>(null);
  const [rxHistory, setRxHistory] = useState<number[]>(() =>
    Array.from({ length: SPARKLINE_POINTS }, () => 0),
  );
  const [txHistory, setTxHistory] = useState<number[]>(() =>
    Array.from({ length: SPARKLINE_POINTS }, () => 0),
  );

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      void systemGetPcTelemetry()
        .then((next) => {
          if (cancelled) return;
          setData(next);
          setRxHistory((prev) => [
            ...prev.slice(-(SPARKLINE_POINTS - 1)),
            next.network.rx_kbps,
          ]);
          setTxHistory((prev) => [
            ...prev.slice(-(SPARKLINE_POINTS - 1)),
            next.network.tx_kbps,
          ]);
        })
        .catch(() => {
          // Non-Tauri browser preview
        });
    };
    poll();
    const id = window.setInterval(poll, TELEMETRY_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const cpuPct = Math.round(data?.cpu_percent ?? 0);
  const ramPct = data?.ram_percent ?? 0;
  const batPct = data?.battery.percent ?? 100;
  const volPct = data?.muted ? 0 : (data?.volume_percent ?? 50);
  const brightPct = data?.brightness_percent ?? 0;

  const cpuColor =
    cpuPct >= 88 ? "#FB7185" : cpuPct >= 65 ? "#FBBF24" : "#38BDF8";
  const batColor = data?.battery.is_charging
    ? "#34D399"
    : batPct <= 15
      ? "#FB7185"
      : batPct <= 30
        ? "#FBBF24"
        : "#34D399";

  const rxSpark = buildSparklinePath(rxHistory, 210, 34, 12);
  const txSpark = buildSparklinePath(txHistory, 210, 34, 12);

  const handleVolumeChange = (nextPct: number) => {
    setData((prev) =>
      prev ? { ...prev, volume_percent: nextPct, muted: false } : prev,
    );
    void systemVolumeSet(nextPct).catch(() => {});
  };

  const handleToggleMute = () => {
    void systemVolumeToggleMute()
      .then((vol) => {
        setData((prev) =>
          prev
            ? { ...prev, volume_percent: vol.volume_pct, muted: vol.muted }
            : prev,
        );
      })
      .catch(() => {});
  };

  const handleBrightnessChange = (nextPct: number) => {
    setData((prev) =>
      prev ? { ...prev, brightness_percent: nextPct } : prev,
    );
    void systemSetBrightness(nextPct).catch(() => {});
  };

  return (
    <div className="flex h-full flex-col justify-between gap-2 pb-4">
      {/* Top Row: 3 Luminous Radial-Halo Metric Cards */}
      <div className="grid grid-cols-3 gap-2">
        <div className="relative flex items-center gap-2.5 overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.045] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-colors hover:bg-white/[0.07]">
          <div
            aria-hidden="true"
            style={{
              background: `radial-gradient(circle, ${cpuColor}2e 0%, transparent 70%)`,
            }}
            className="pointer-events-none absolute -top-4 -left-4 h-16 w-16 rounded-full blur-md"
          />
          <CircularRingGauge
            percent={cpuPct}
            size={40}
            strokeWidth={3.2}
            color={cpuColor}
            centerLabel={`${cpuPct}%`}
          />
          <div className="relative min-w-0 flex-1">
            <div className="flex items-center gap-1 text-[10.5px] font-semibold text-white">
              <Cpu className="h-3 w-3 text-sky-300" />
              <span>CPU</span>
            </div>
            <p className="mt-0.5 truncate text-[9.5px] text-white/65">
              {cpuPct >= 80 ? "High load" : cpuPct >= 35 ? "Active" : "Cool"}
            </p>
          </div>
        </div>

        <div className="relative flex items-center gap-2.5 overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.045] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-colors hover:bg-white/[0.07]">
          <div
            aria-hidden="true"
            style={{
              background:
                "radial-gradient(circle, rgba(167,139,250,0.22) 0%, transparent 70%)",
            }}
            className="pointer-events-none absolute -top-4 -left-4 h-16 w-16 rounded-full blur-md"
          />
          <CircularRingGauge
            percent={ramPct}
            size={40}
            strokeWidth={3.2}
            color="#A78BFA"
            centerLabel={`${ramPct}%`}
          />
          <div className="relative min-w-0 flex-1">
            <div className="flex items-center gap-1 text-[10.5px] font-semibold text-white">
              <MemoryStick className="h-3 w-3 text-violet-300" />
              <span>RAM</span>
            </div>
            <p className="mt-0.5 truncate font-mono text-[9.5px] text-white/70">
              {data ? `${data.ram_used_gb}/${data.ram_total_gb}G` : "—"}
            </p>
          </div>
        </div>

        <div className="relative flex items-center gap-2.5 overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.045] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-colors hover:bg-white/[0.07]">
          <div
            aria-hidden="true"
            style={{
              background: `radial-gradient(circle, ${batColor}2b 0%, transparent 70%)`,
            }}
            className="pointer-events-none absolute -top-4 -left-4 h-16 w-16 rounded-full blur-md"
          />
          <CircularRingGauge
            percent={batPct}
            size={40}
            strokeWidth={3.2}
            color={batColor}
            centerLabel={data?.battery.has_battery ? `${batPct}%` : "AC"}
          />
          <div className="relative min-w-0 flex-1">
            <div className="flex items-center gap-1 text-[10.5px] font-semibold text-white">
              {data?.battery.is_charging ? (
                <BatteryCharging className="h-3 w-3 animate-pulse text-emerald-300" />
              ) : (
                <Zap className="h-3 w-3 text-emerald-300" />
              )}
              <span>Power</span>
            </div>
            <p className="mt-0.5 truncate text-[9.5px] text-white/65">
              {!data?.battery.has_battery
                ? "AC Power"
                : data.battery.is_charging
                  ? "Charging"
                  : data.battery.is_plugged_in
                    ? "Plugged In"
                    : formatRemainingTime(data.battery.remaining_minutes)}
            </p>
          </div>
        </div>
      </div>

      {/* Middle Row: Balanced 2-Column Storage + Live Network Area Sparkline */}
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">
        <div className="flex flex-col gap-1.5 overflow-y-auto rounded-2xl border border-white/[0.08] bg-white/[0.045] px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
          <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-white">
            <HardDrive className="h-3 w-3 text-sky-300" />
            <span>Storage</span>
          </div>
          {data && data.disks.length > 0 ? (
            <div className="flex flex-col gap-2">
              {data.disks.slice(0, 3).map((d) => {
                const barGradient =
                  d.used_percent >= 90
                    ? "linear-gradient(90deg, #FB7185 0%, #F43F5E 100%)"
                    : d.used_percent >= 80
                      ? "linear-gradient(90deg, #FBBF24 0%, #F59E0B 100%)"
                      : "linear-gradient(90deg, #38BDF8 0%, #818CF8 100%)";
                return (
                  <div key={d.letter} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[9.5px]">
                      <span className="rounded-md bg-white/10 px-1.5 py-0.2 font-mono font-bold text-white">
                        {d.letter}
                      </span>
                      <span className="font-mono text-white/70">
                        {d.free_gb}G free · {d.total_gb}G
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        style={{
                          width: `${d.used_percent}%`,
                          background: barGradient,
                        }}
                        className="h-full rounded-full transition-all duration-300"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[10px] text-white/50">Scanning drives...</p>
          )}
        </div>

        {/* Network Card with Real-Time 20-Point Area Sparkline */}
        <div className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-white/[0.045] px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-white">
              {data?.network.connected ? (
                <Wifi className="h-3 w-3 text-emerald-300" />
              ) : (
                <WifiOff className="h-3 w-3 text-slate-400" />
              )}
              <span>Network</span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-medium text-white/85">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  data?.network.connected
                    ? "animate-pulse bg-emerald-400"
                    : "bg-slate-400"
                }`}
              />
              {data?.network.interface_kind ?? "Checking"}
            </span>
          </div>

          <svg
            viewBox="0 0 210 34"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="my-1 h-[34px] w-full overflow-visible"
          >
            <defs>
              <linearGradient id={rxGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.02" />
              </linearGradient>
              <linearGradient id={txGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#A78BFA" stopOpacity="0.32" />
                <stop offset="100%" stopColor="#A78BFA" stopOpacity="0.01" />
              </linearGradient>
            </defs>
            <path d={txSpark.areaPath} fill={`url(#${txGradId})`} />
            <path
              d={txSpark.linePath}
              fill="none"
              stroke="#A78BFA"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
            <path d={rxSpark.areaPath} fill={`url(#${rxGradId})`} />
            <path
              d={rxSpark.linePath}
              fill="none"
              stroke="#38BDF8"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>

          <div className="grid grid-cols-2 gap-1.5">
            <div className="flex items-center justify-between rounded-lg bg-white/[0.06] px-2 py-1">
              <ArrowDown className="h-2.5 w-2.5 text-sky-300" />
              <span className="font-mono text-[10px] font-semibold tabular-nums text-white">
                {formatNetworkRate(data?.network.rx_kbps ?? 0)}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-white/[0.06] px-2 py-1">
              <ArrowUp className="h-2.5 w-2.5 text-violet-300" />
              <span className="font-mono text-[10px] font-semibold tabular-nums text-white">
                {formatNetworkRate(data?.network.tx_kbps ?? 0)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Sculpted Pill Sliders + Live Circular Rings */}
      <div className="grid grid-cols-2 gap-2">
        <div className="flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.045] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={data?.muted ? "Unmute" : "Mute"}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            {data?.muted || volPct === 0 ? (
              <VolumeX className="h-3 w-3 text-rose-300" />
            ) : (
              <Volume2 className="h-3 w-3 text-sky-300" />
            )}
          </button>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between text-[9.5px] leading-tight">
              <span className="font-medium text-white/90">Volume</span>
              <span className="font-mono text-white/70">
                {data?.muted ? "Muted" : `${volPct}%`}
              </span>
            </div>
            <PrecisionGlassSlider
              value={volPct}
              thumbSizePx={10}
              trackHeightPx={4}
              ariaLabel="System Volume"
              fillBackground={
                data?.muted
                  ? "rgba(251, 113, 133, 0.75)"
                  : "linear-gradient(90deg, #8B5CF6 0%, #38BDF8 100%)"
              }
              onChange={handleVolumeChange}
            />
          </div>
          <CircularRingGauge
            percent={volPct}
            size={22}
            strokeWidth={2.5}
            color={data?.muted ? "#FB7185" : "#38BDF8"}
          />
        </div>

        <div className="flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.045] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-amber-300">
            <Sun className="h-3 w-3" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between text-[9.5px] leading-tight">
              <span className="font-medium text-white/90">Brightness</span>
              <span className="font-mono text-white/70">
                {data?.brightness_supported ? `${brightPct}%` : "N/A"}
              </span>
            </div>
            {data?.brightness_supported ? (
              <PrecisionGlassSlider
                value={brightPct}
                thumbSizePx={10}
                trackHeightPx={4}
                ariaLabel="Screen Brightness"
                fillBackground="linear-gradient(90deg, #F59E0B 0%, #FBBF24 100%)"
                onChange={handleBrightnessChange}
              />
            ) : (
              <span className="mt-0.5 truncate text-[9px] text-white/45">
                External / Unsupported
              </span>
            )}
          </div>
          <CircularRingGauge
            percent={data?.brightness_supported ? brightPct : 0}
            size={22}
            strokeWidth={2.5}
            color="#FBBF24"
          />
        </div>
      </div>
    </div>
  );
}
