import { useEffect, useId, useState } from "react";
import { Flag, Pause, Play, RotateCcw } from "lucide-react";
import { useProductivityStore } from "../../store";
import {
  formatStopwatchMmSsCc,
  formatTimerMmSs,
} from "../../utils/timerLogic";

interface TimerPanelProps {
  primaryColor: string;
  secondaryColor: string;
  onInputFocusChange: (focused: boolean) => void;
}

const PRESET_MINUTES = [5, 15, 25, 45] as const;
const RING_RADIUS = 46;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function TimerPanel({
  primaryColor,
  secondaryColor,
  onInputFocusChange,
}: TimerPanelProps) {
  const gradId = useId();
  const timerToolTab = useProductivityStore((s) => s.timerToolTab);
  const setTimerToolTab = useProductivityStore((s) => s.setTimerToolTab);

  // Countdown state
  const timerDurationMs = useProductivityStore((s) => s.timerDurationMs);
  const timerRemainingMs = useProductivityStore((s) => s.timerRemainingMs);
  const timerStatus = useProductivityStore((s) => s.timerStatus);
  const setTimerPreset = useProductivityStore((s) => s.setTimerPreset);
  const setTimerCustom = useProductivityStore((s) => s.setTimerCustom);
  const startTimer = useProductivityStore((s) => s.startTimer);
  const pauseTimer = useProductivityStore((s) => s.pauseTimer);
  const resetTimer = useProductivityStore((s) => s.resetTimer);

  // Stopwatch state
  const stopwatchStatus = useProductivityStore((s) => s.stopwatchStatus);
  const stopwatchElapsedMs = useProductivityStore((s) => s.stopwatchElapsedMs);
  const laps = useProductivityStore((s) => s.laps);
  const startStopwatch = useProductivityStore((s) => s.startStopwatch);
  const pauseStopwatch = useProductivityStore((s) => s.pauseStopwatch);
  const resetStopwatch = useProductivityStore((s) => s.resetStopwatch);
  const recordLap = useProductivityStore((s) => s.recordLap);
  const getLiveStopwatchMs = useProductivityStore((s) => s.getLiveStopwatchMs);

  const [customMin, setCustomMin] = useState("25");
  const [customSec, setCustomSec] = useState("00");
  const [liveStopwatchMs, setLiveStopwatchMs] = useState(() =>
    getLiveStopwatchMs(),
  );

  // High-precision RAF loop ONLY while Stopwatch is actively RUNNING (zero CPU when paused/idle)
  useEffect(() => {
    setLiveStopwatchMs(getLiveStopwatchMs());
    if (stopwatchStatus !== "RUNNING") {
      return;
    }
    let rafId = 0;
    const step = () => {
      setLiveStopwatchMs(getLiveStopwatchMs());
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [stopwatchStatus, stopwatchElapsedMs, getLiveStopwatchMs]);

  const progressFraction =
    timerDurationMs > 0
      ? Math.max(0, Math.min(1, timerRemainingMs / timerDurationMs))
      : 0;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progressFraction);
  const canEditCustom = timerStatus === "IDLE" || timerStatus === "FINISHED";

  const applyCustomDuration = () => {
    const mins = Number.parseInt(customMin, 10) || 0;
    const secs = Number.parseInt(customSec, 10) || 0;
    setTimerCustom(mins, secs);
  };

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Segmented Glass Toggle: Countdown | Stopwatch */}
      <div className="mx-auto inline-flex rounded-full border border-white/12 bg-white/[0.06] p-0.5">
        <button
          type="button"
          onClick={() => setTimerToolTab("COUNTDOWN")}
          className={`cursor-pointer rounded-full px-3 py-0.5 text-[10px] font-semibold transition-colors ${
            timerToolTab === "COUNTDOWN"
              ? "bg-white/20 text-white"
              : "text-white/65 hover:text-white"
          }`}
        >
          Countdown
        </button>
        <button
          type="button"
          onClick={() => setTimerToolTab("STOPWATCH")}
          className={`cursor-pointer rounded-full px-3 py-0.5 text-[10px] font-semibold transition-colors ${
            timerToolTab === "STOPWATCH"
              ? "bg-white/20 text-white"
              : "text-white/65 hover:text-white"
          }`}
        >
          Stopwatch
        </button>
      </div>

      {timerToolTab === "COUNTDOWN" ? (
        <div className="flex w-full flex-1 items-center justify-center gap-7 px-3">
          {/* Circular Progress Ring */}
          <div className="relative flex h-[116px] w-[116px] shrink-0 items-center justify-center">
            <svg
              viewBox="0 0 112 112"
              className="h-full w-full -rotate-90"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={primaryColor} />
                  <stop offset="100%" stopColor={secondaryColor} />
                </linearGradient>
              </defs>
              <circle
                cx="56"
                cy="56"
                r={RING_RADIUS}
                fill="none"
                stroke="rgba(255, 255, 255, 0.12)"
                strokeWidth="6"
              />
              <circle
                cx="56"
                cy="56"
                r={RING_RADIUS}
                fill="none"
                stroke={`url(#${gradId})`}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
                style={{ transition: "stroke-dashoffset 220ms linear" }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-mono text-xl font-semibold tracking-tight tabular-nums text-white">
                {formatTimerMmSs(timerRemainingMs)}
              </span>
              <span className="text-[9px] font-medium tracking-wide uppercase text-white/55">
                {timerStatus === "FINISHED"
                  ? "Done!"
                  : timerStatus === "RUNNING"
                    ? "Focus"
                    : timerStatus === "PAUSED"
                      ? "Paused"
                      : "Ready"}
              </span>
            </div>
          </div>

          {/* Right: Presets + Custom Input + Controls */}
          <div className="flex flex-col items-center justify-center gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESET_MINUTES.map((mins) => {
                const isSelected = timerDurationMs === mins * 60 * 1000;
                return (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => {
                      setTimerPreset(mins);
                      setCustomMin(String(mins));
                      setCustomSec("00");
                    }}
                    className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition-colors ${
                      isSelected
                        ? "bg-white/22 text-white ring-1 ring-white/30"
                        : "bg-white/8 text-white/70 hover:bg-white/14 hover:text-white"
                    }`}
                  >
                    {mins}m
                  </button>
                );
              })}
            </div>

            {canEditCustom && (
              <div className="flex items-center gap-1.5 text-[10px] text-white/70">
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={customMin}
                  aria-label="Custom minutes"
                  onFocus={() => onInputFocusChange(true)}
                  onBlur={() => {
                    onInputFocusChange(false);
                    applyCustomDuration();
                  }}
                  onChange={(e) => setCustomMin(e.target.value)}
                  className="h-6 w-12 rounded-lg border border-white/15 bg-white/8 px-1.5 text-center font-mono text-xs text-white outline-none focus:border-white/35"
                />
                <span>m</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={customSec}
                  aria-label="Custom seconds"
                  onFocus={() => onInputFocusChange(true)}
                  onBlur={() => {
                    onInputFocusChange(false);
                    applyCustomDuration();
                  }}
                  onChange={(e) => setCustomSec(e.target.value)}
                  className="h-6 w-12 rounded-lg border border-white/15 bg-white/8 px-1.5 text-center font-mono text-xs text-white outline-none focus:border-white/35"
                />
                <span>s</span>
                <button
                  type="button"
                  onClick={applyCustomDuration}
                  className="ml-1 cursor-pointer rounded-full bg-white/12 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-white/22"
                >
                  Set
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={timerStatus === "RUNNING" ? pauseTimer : startTimer}
                style={{
                  backgroundColor:
                    timerStatus === "RUNNING" ? "rgba(255,255,255,0.18)" : primaryColor,
                }}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-transform active:scale-95 ${
                  timerStatus === "RUNNING" ? "text-white" : "text-slate-950"
                }`}
              >
                {timerStatus === "RUNNING" ? (
                  <>
                    <Pause className="h-3.5 w-3.5 fill-current" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>{timerStatus === "PAUSED" ? "Resume" : "Start"}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={resetTimer}
                aria-label="Reset countdown timer"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/20 hover:text-white active:scale-90"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Stopwatch View — Symmetrically Centered */
        <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col items-center justify-center gap-2.5 px-2">
          <div className="flex w-full items-center justify-center gap-5">
            <span className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-white">
              {formatStopwatchMmSsCc(liveStopwatchMs)}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={
                  stopwatchStatus === "RUNNING" ? pauseStopwatch : startStopwatch
                }
                style={{
                  backgroundColor:
                    stopwatchStatus === "RUNNING"
                      ? "rgba(255,255,255,0.18)"
                      : primaryColor,
                }}
                className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-[11px] font-semibold transition-transform active:scale-95 ${
                  stopwatchStatus === "RUNNING" ? "text-white" : "text-slate-950"
                }`}
              >
                {stopwatchStatus === "RUNNING" ? (
                  <>
                    <Pause className="h-3 w-3 fill-current" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3 fill-current" />
                    <span>Start</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={stopwatchStatus !== "RUNNING"}
                onClick={recordLap}
                aria-label="Record lap"
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/12 px-2.5 text-[11px] font-medium text-white/90 hover:bg-white/20 disabled:cursor-default disabled:opacity-35"
              >
                <Flag className="h-3 w-3" />
                <span>Lap</span>
              </button>
              <button
                type="button"
                onClick={resetStopwatch}
                aria-label="Reset stopwatch"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/20 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="w-full flex-1 overflow-y-auto rounded-xl border border-white/8 bg-white/[0.03] px-3 py-1.5">
            {laps.length === 0 ? (
              <p className="py-4 text-center text-[10px] text-white/45">
                Start the stopwatch and click Lap to record splits.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {laps.map((lap) => (
                  <li
                    key={lap.id}
                    className="flex items-center justify-between font-mono text-[10px] tabular-nums text-white/85"
                  >
                    <span className="text-white/50">Lap {lap.id}</span>
                    <span className="text-white/75">
                      +{formatStopwatchMmSsCc(lap.lapMs)}
                    </span>
                    <span className="font-semibold text-white">
                      {formatStopwatchMmSsCc(lap.totalMs)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
