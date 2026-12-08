import { useEffect, useState } from "react";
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
import { formatNetworkRate } from "../../utils/hudLogic";
import { CircularRingGauge } from "../island/CircularRingGauge";

const TELEMETRY_POLL_MS = 1500;

function formatRemainingTime(mins: number | null): string {
  if (mins === null || mins <= 0) return "On Battery";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

/**
 * Full PC Hardware Telemetry & Quick Ring Controls panel (`SYSTEM` tab).
 * Polls `system_get_pc_telemetry()` every `1500ms` strictly while mounted.
 */
export function SystemMonitorPanel() {
  const [data, setData] = useState<PcTelemetry | null>(null);

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      void systemGetPcTelemetry()
        .then((next) => {
          if (!cancelled) {
            setData(next);
          }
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
    <div className="flex h-full flex-col justify-between gap-2 overflow-y-auto pr-0.5">
      {/* Top Row: 3 Animated Circular Ring Cards (CPU, RAM, Battery) */}
      <div className="grid grid-cols-3 gap-2">
        <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2">
          <CircularRingGauge
            percent={cpuPct}
            size={40}
            strokeWidth={3.2}
            color={cpuColor}
            centerLabel={`${cpuPct}%`}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-[10px] font-semibold text-white/90">
              <Cpu className="h-3 w-3 text-sky-300" />
              <span>CPU</span>
            </div>
            <p className="mt-0.5 truncate text-[9.5px] text-white/60">
              {cpuPct >= 80 ? "High load" : cpuPct >= 35 ? "Active" : "Cool"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2">
          <CircularRingGauge
            percent={ramPct}
            size={40}
            strokeWidth={3.2}
            color="#A78BFA"
            centerLabel={`${ramPct}%`}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-[10px] font-semibold text-white/90">
              <MemoryStick className="h-3 w-3 text-violet-300" />
              <span>RAM</span>
            </div>
            <p className="mt-0.5 truncate font-mono text-[9.5px] text-white/65">
              {data ? `${data.ram_used_gb}/${data.ram_total_gb}G` : "—"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2">
          <CircularRingGauge
            percent={batPct}
            size={40}
            strokeWidth={3.2}
            color={batColor}
            centerLabel={data?.battery.has_battery ? `${batPct}%` : "AC"}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-[10px] font-semibold text-white/90">
              {data?.battery.is_charging ? (
                <BatteryCharging className="h-3 w-3 text-emerald-300" />
              ) : (
                <Zap className="h-3 w-3 text-emerald-300" />
              )}
              <span>Power</span>
            </div>
            <p className="mt-0.5 truncate text-[9.5px] text-white/60">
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

      {/* Middle Row: Storage Drives + Live Network Throughput */}
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">
        <div className="flex flex-col gap-1.5 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold text-white/90">
            <HardDrive className="h-3 w-3 text-sky-300" />
            <span>Storage</span>
          </div>
          {data && data.disks.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {data.disks.slice(0, 3).map((d) => (
                <div key={d.letter} className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between text-[9.5px]">
                    <span className="font-mono font-semibold text-white/90">
                      {d.letter}
                    </span>
                    <span className="font-mono text-white/60">
                      {d.free_gb} GB free / {d.total_gb} GB
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/12">
                    <div
                      style={{
                        width: `${d.used_percent}%`,
                        backgroundColor:
                          d.used_percent >= 90 ? "#FB7185" : "#38BDF8",
                      }}
                      className="h-full rounded-full transition-all duration-300"
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[10px] text-white/50">Reading drives...</p>
          )}
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold text-white/90">
              {data?.network.connected ? (
                <Wifi className="h-3 w-3 text-emerald-300" />
              ) : (
                <WifiOff className="h-3 w-3 text-slate-400" />
              )}
              <span>Network</span>
            </div>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-medium text-white/80">
              {data?.network.interface_kind ?? "Checking"}
            </span>
          </div>

          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            <div className="rounded-lg bg-white/[0.04] px-2 py-1.5">
              <div className="flex items-center gap-1 text-[9px] text-white/55">
                <ArrowDown className="h-2.5 w-2.5 text-sky-300" />
                <span>Download</span>
              </div>
              <p className="mt-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-white">
                {formatNetworkRate(data?.network.rx_kbps ?? 0)}
              </p>
            </div>
            <div className="rounded-lg bg-white/[0.04] px-2 py-1.5">
              <div className="flex items-center gap-1 text-[9px] text-white/55">
                <ArrowUp className="h-2.5 w-2.5 text-violet-300" />
                <span>Upload</span>
              </div>
              <p className="mt-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-white">
                {formatNetworkRate(data?.network.tx_kbps ?? 0)}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Interactive Volume & Brightness Quick Rings */}
      <div className="grid grid-cols-2 gap-2">
        <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5">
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
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center justify-between text-[9.5px]">
              <span className="font-medium text-white/85">Volume</span>
              <span className="font-mono text-white/65">
                {data?.muted ? "Muted" : `${volPct}%`}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={volPct}
              aria-label="System Volume"
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              className="island-slider h-1 w-full cursor-pointer accent-white"
            />
          </div>
          <CircularRingGauge
            percent={volPct}
            size={22}
            strokeWidth={2.5}
            color={data?.muted ? "#FB7185" : "#38BDF8"}
          />
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-amber-300">
            <Sun className="h-3 w-3" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center justify-between text-[9.5px]">
              <span className="font-medium text-white/85">Brightness</span>
              <span className="font-mono text-white/65">
                {data?.brightness_supported ? `${brightPct}%` : "N/A"}
              </span>
            </div>
            {data?.brightness_supported ? (
              <input
                type="range"
                min={0}
                max={100}
                value={brightPct}
                aria-label="Screen Brightness"
                onChange={(e) => handleBrightnessChange(Number(e.target.value))}
                className="island-slider h-1 w-full cursor-pointer accent-amber-300"
              />
            ) : (
              <span className="truncate text-[9px] text-white/45">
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
