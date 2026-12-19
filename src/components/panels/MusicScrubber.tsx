import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { AudioLines, Minus, Waves } from "lucide-react";
import type { ThemeMode } from "../../store";
import type { SurfaceStyle } from "../../utils/themeSurfaceLogic";
import {
  MUSIC_SCRUBBER_STYLE_LABELS,
  buildSineWaveSvgPath,
  computeScrubPreview,
  formatScrubTimestamp,
  generateTrackWaveformBars,
  type MusicScrubberStyle,
} from "../../utils/musicScrubberLogic";

interface MusicScrubberProps {
  trackId: string | null;
  trackSeed: string;
  positionMs: number;
  durationMs: number;
  isPlaying: boolean;
  style: MusicScrubberStyle;
  onCycleStyle: () => void;
  themeMode: ThemeMode;
  surfaceStyle: SurfaceStyle;
  accentColor: string;
  secondaryColor?: string;
  disabled: boolean;
  onSeekMs: (positionMs: number) => void;
}

const WAVE_VIEW_WIDTH = 280;
const WAVE_VIEW_HEIGHT = 16;
const WAVE_LENGTH = 24;

/**
 * Tactile multi-style music progress scrubber (`FEAT-4.1.0`):
 * - `liquid_wave`: GPU-only repeating SVG sine wave inside `<clipPath>` (calms flat when paused).
 * - `waveform`: 48 deterministic acoustic bars seeded from `title + artist`.
 * - `minimal`: Sleek precision bar with luminous head bead.
 * - Floating `MM:SS` hover/drag scrub preview pill + 1-click style cycler.
 * - Zero React state churn during 60fps playback (updates DOM/SVG refs directly in RAF).
 */
export function MusicScrubber({
  trackId,
  trackSeed,
  positionMs,
  durationMs,
  isPlaying,
  style,
  onCycleStyle,
  themeMode,
  surfaceStyle,
  accentColor,
  secondaryColor,
  disabled,
  onSeekMs,
}: MusicScrubberProps) {
  const uid = useId().replace(/:/g, "");
  const clipId = `scrubber-clip-${uid}`;
  const gradId = `scrubber-grad-${uid}`;

  const trackRef = useRef<HTMLDivElement | null>(null);
  const clipRectRef = useRef<SVGRectElement | null>(null);
  const waveFillOverlayRef = useRef<HTMLDivElement | null>(null);
  const minimalFillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
  const remainingRef = useRef<HTMLSpanElement | null>(null);

  const anchorPosRef = useRef(Math.max(0, positionMs));
  const anchorTimeRef = useRef(performance.now());
  const isDraggingRef = useRef(false);
  const dragRatioRef = useRef(0);
  const liveRatioRef = useRef(0);
  const lastDisplayedSecRef = useRef(-1);

  const [isDragging, setIsDragging] = useState(false);
  const [hoverPreview, setHoverPreview] = useState<{
    ratio: number;
    clampedPercent: number;
    label: string;
  } | null>(null);

  const isLight = themeMode === "light";
  const isPureLiquid = surfaceStyle === "liquid" && !isLight;
  const safeDurationMs = Math.max(durationMs, 0);
  const safeDurationSecs = safeDurationMs / 1000;
  const hasKnownDuration = safeDurationMs > 0;

  const waveformBars = useMemo(
    () => generateTrackWaveformBars(trackSeed, 48),
    [trackSeed],
  );

  const wavePath = useMemo(
    () =>
      buildSineWaveSvgPath(
        WAVE_VIEW_WIDTH,
        WAVE_VIEW_HEIGHT,
        WAVE_LENGTH,
        isPlaying ? 3.2 : 0,
      ),
    [isPlaying],
  );

  // Color tokens preserving colorless Pure Apple Liquid Glass & Porcelain Light parity
  const strokeStart = isLight
    ? "#1E293B"
    : isPureLiquid
      ? "rgba(255, 255, 255, 0.96)"
      : accentColor;
  const strokeEnd = isLight
    ? "#4F6AF5"
    : isPureLiquid
      ? "rgba(226, 232, 240, 0.85)"
      : (secondaryColor ?? "#FFFFFF");

  const applyVisualState = (displayMs: number) => {
    const safeMs = Math.max(0, displayMs);
    const ratio = hasKnownDuration ? Math.min(1, safeMs / safeDurationMs) : 0;
    liveRatioRef.current = ratio;
    const pct = ratio * 100;

    if (clipRectRef.current) {
      clipRectRef.current.setAttribute(
        "width",
        (ratio * WAVE_VIEW_WIDTH).toFixed(2),
      );
    }
    if (waveFillOverlayRef.current) {
      waveFillOverlayRef.current.style.clipPath = `inset(0 ${(100 - pct).toFixed(2)}% 0 0)`;
    }
    if (minimalFillRef.current) {
      minimalFillRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = `${pct.toFixed(2)}%`;
    }

    const sec = Math.floor(safeMs / 1000);
    if (sec !== lastDisplayedSecRef.current) {
      lastDisplayedSecRef.current = sec;
      if (elapsedRef.current) {
        elapsedRef.current.textContent = formatScrubTimestamp(safeMs / 1000);
      }
      if (remainingRef.current && hasKnownDuration) {
        const remSecs = Math.max(0, (safeDurationMs - safeMs) / 1000);
        remainingRef.current.textContent = `-${formatScrubTimestamp(remSecs)}`;
      }
    }
  };

  // Reset cleanly on track switch or style switch so newly mounted refs sync immediately
  useEffect(() => {
    lastDisplayedSecRef.current = -1;
    anchorPosRef.current = Math.max(0, positionMs);
    anchorTimeRef.current = performance.now();
    applyVisualState(anchorPosRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId, style]);

  // Re-anchor interpolation whenever authoritative GSMTC snapshot arrives
  useEffect(() => {
    const nextPos = hasKnownDuration
      ? Math.min(Math.max(0, positionMs), safeDurationMs)
      : Math.max(0, positionMs);
    anchorPosRef.current = nextPos;
    anchorTimeRef.current = performance.now();
    if (!isDraggingRef.current) {
      applyVisualState(nextPos);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionMs, safeDurationMs, hasKnownDuration]);

  // Lightweight 60fps RAF loop ONLY while actively playing
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    let rafId: number | null = null;
    let active = true;

    const tick = (nowMs: number) => {
      if (!active) return;
      if (!isDraggingRef.current) {
        const elapsed = Math.max(0, nowMs - anchorTimeRef.current);
        const rawMs = anchorPosRef.current + elapsed;
        const currentMs = hasKnownDuration
          ? Math.min(safeDurationMs, rawMs)
          : rawMs;
        applyVisualState(currentMs);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      active = false;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, safeDurationMs, hasKnownDuration, style]);

  const computeFromPointer = (clientX: number) => {
    const track = trackRef.current;
    if (!track) {
      return computeScrubPreview(0, 0, 0, safeDurationSecs);
    }
    const rect = track.getBoundingClientRect();
    return computeScrubPreview(clientX, rect.left, rect.width, safeDurationSecs);
  };

  const handlePointerEnterOrMove = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || !hasKnownDuration) return;
    const preview = computeFromPointer(e.clientX);
    setHoverPreview({
      ratio: preview.ratio,
      clampedPercent: preview.clampedPercent,
      label: formatScrubTimestamp(preview.targetSecs),
    });
    if (isDraggingRef.current) {
      dragRatioRef.current = preview.ratio;
      applyVisualState(preview.ratio * safeDurationMs);
    }
  };

  const handlePointerLeave = () => {
    if (!isDraggingRef.current) {
      setHoverPreview(null);
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || !hasKnownDuration) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingRef.current = true;
    setIsDragging(true);
    const preview = computeFromPointer(e.clientX);
    dragRatioRef.current = preview.ratio;
    setHoverPreview({
      ratio: preview.ratio,
      clampedPercent: preview.clampedPercent,
      label: formatScrubTimestamp(preview.targetSecs),
    });
    applyVisualState(preview.ratio * safeDurationMs);
  };

  const commitSeek = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    isDraggingRef.current = false;
    setIsDragging(false);
    setHoverPreview(null);
    const targetMs = Math.round(dragRatioRef.current * safeDurationMs);
    anchorPosRef.current = targetMs;
    anchorTimeRef.current = performance.now();
    onSeekMs(targetMs);
  };

  const clampedInitialMs = hasKnownDuration
    ? Math.min(Math.max(0, positionMs), safeDurationMs)
    : Math.max(0, positionMs);
  const initialRatio = hasKnownDuration ? clampedInitialMs / safeDurationMs : 0;
  const initialPct = initialRatio * 100;

  const hoverLeftPct =
    hoverPreview !== null
      ? Math.min(liveRatioRef.current, hoverPreview.ratio) * 100
      : 0;
  const hoverWidthPct =
    hoverPreview !== null
      ? Math.abs(hoverPreview.ratio - liveRatioRef.current) * 100
      : 0;

  const styleIcon =
    style === "liquid_wave" ? (
      <Waves className="h-2.5 w-2.5" strokeWidth={2} />
    ) : style === "waveform" ? (
      <AudioLines className="h-2.5 w-2.5" strokeWidth={2} />
    ) : (
      <Minus className="h-2.5 w-2.5" strokeWidth={2.2} />
    );

  return (
    <div className="flex flex-col gap-1">
      {/* Interactive Scrub Track */}
      <div
        ref={trackRef}
        role="slider"
        aria-label="Track progress"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDurationSecs)}
        aria-valuenow={Math.round(clampedInitialMs / 1000)}
        onPointerEnter={handlePointerEnterOrMove}
        onPointerMove={handlePointerEnterOrMove}
        onPointerLeave={handlePointerLeave}
        onPointerDown={handlePointerDown}
        onPointerUp={commitSeek}
        onPointerCancel={commitSeek}
        className={`group relative flex h-[22px] w-full items-center select-none ${
          disabled || !hasKnownDuration
            ? "cursor-default opacity-60"
            : "cursor-pointer"
        }`}
      >
        {/* Floating Hover / Drag Scrub Preview Tooltip */}
        {hoverPreview && !disabled && hasKnownDuration && (
          <div
            aria-hidden="true"
            style={{ left: `${hoverPreview.clampedPercent.toFixed(1)}%` }}
            className={`pointer-events-none absolute -top-6 z-30 -translate-x-1/2 rounded-full border px-2 py-0.5 font-mono text-[9.5px] font-semibold tabular-nums shadow-md backdrop-blur-md ${
              isLight
                ? "border-slate-900/12 bg-white/95 text-slate-900"
                : "border-white/18 bg-slate-950/90 text-white"
            }`}
          >
            {hoverPreview.label}
          </div>
        )}

        {/* Style 1: Liquid Wave (Default) */}
        {style === "liquid_wave" && (
          <div className="relative flex h-4 w-full items-center">
            {/* Unplayed recessed hairline track */}
            <div
              className={`h-[2.5px] w-full rounded-full ${
                isLight ? "bg-slate-900/14" : "bg-white/16"
              }`}
            />

            {/* Hover scrub preview segment */}
            {hoverPreview && hoverWidthPct > 0.3 && (
              <div
                aria-hidden="true"
                style={{
                  left: `${hoverLeftPct.toFixed(2)}%`,
                  width: `${hoverWidthPct.toFixed(2)}%`,
                }}
                className={`pointer-events-none absolute h-[2.5px] rounded-full ${
                  isLight ? "bg-slate-900/25" : "bg-white/30"
                }`}
              />
            )}

            {/* Played animated SVG sine wave inside clipPath */}
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${WAVE_VIEW_WIDTH} ${WAVE_VIEW_HEIGHT}`}
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden"
            >
              <defs>
                <clipPath id={clipId}>
                  <rect
                    ref={clipRectRef}
                    x="0"
                    y="0"
                    width={(initialRatio * WAVE_VIEW_WIDTH).toFixed(2)}
                    height={WAVE_VIEW_HEIGHT}
                  />
                </clipPath>
                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={strokeStart} />
                  <stop offset="100%" stopColor={strokeEnd} />
                </linearGradient>
              </defs>
              <g clipPath={`url(#${clipId})`}>
                <path
                  d={wavePath}
                  fill="none"
                  stroke={`url(#${gradId})`}
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  className={isPlaying ? "music-wave-flow-run" : undefined}
                />
              </g>
            </svg>

            {/* Luminous vertical crystal capsule thumb */}
            <div
              ref={thumbRef}
              style={{
                left: `${initialPct.toFixed(2)}%`,
                boxShadow: isLight
                  ? "0 0 8px rgba(79, 106, 245, 0.45)"
                  : "0 0 10px rgba(255, 255, 255, 0.72)",
              }}
              className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[height,width,opacity] duration-150 ${
                isLight ? "bg-slate-900" : "bg-white"
              } ${
                isDragging
                  ? "h-[16px] w-[3.5px] opacity-100"
                  : "h-[13px] w-[3px] opacity-95 group-hover:h-[15px] group-hover:w-[3.5px]"
              }`}
            />
          </div>
        )}

        {/* Style 2: Studio Acoustic Waveform (48 deterministic bars) */}
        {style === "waveform" && (
          <div className="relative flex h-[18px] w-full items-center">
            {/* Unplayed base bars */}
            <div className="flex h-full w-full items-center justify-between gap-[1.5px]">
              {waveformBars.map((h, idx) => {
                const barRatio = idx / (waveformBars.length - 1 || 1);
                const inHoverRange =
                  hoverPreview !== null &&
                  barRatio >=
                    Math.min(liveRatioRef.current, hoverPreview.ratio) &&
                  barRatio <=
                    Math.max(liveRatioRef.current, hoverPreview.ratio);
                return (
                  <span
                    key={idx}
                    style={{ height: `${Math.round(h * 100)}%` }}
                    className={`w-[2.5px] rounded-full transition-colors duration-100 ${
                      inHoverRange
                        ? isLight
                          ? "bg-slate-900/38"
                          : "bg-white/42"
                        : isLight
                          ? "bg-slate-900/16"
                          : "bg-white/18"
                    }`}
                  />
                );
              })}
            </div>

            {/* Played illuminated bars clipped smoothly via RAF ref */}
            <div
              ref={waveFillOverlayRef}
              aria-hidden="true"
              style={{
                clipPath: `inset(0 ${(100 - initialPct).toFixed(2)}% 0 0)`,
              }}
              className="pointer-events-none absolute inset-0 flex items-center justify-between gap-[1.5px]"
            >
              {waveformBars.map((h, idx) => (
                <span
                  key={idx}
                  style={{
                    height: `${Math.round(h * 100)}%`,
                    background: `linear-gradient(180deg, ${strokeEnd} 0%, ${strokeStart} 100%)`,
                  }}
                  className="w-[2.5px] rounded-full"
                />
              ))}
            </div>

            {/* Subtle playhead needle */}
            <div
              ref={thumbRef}
              style={{ left: `${initialPct.toFixed(2)}%` }}
              className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[height,opacity] duration-150 ${
                isLight ? "bg-slate-900" : "bg-white"
              } ${
                isDragging
                  ? "h-[18px] w-[2.5px] opacity-100"
                  : "h-[14px] w-[2px] opacity-0 group-hover:opacity-95"
              }`}
            />
          </div>
        )}

        {/* Style 3: Minimal Classic Precision Bar */}
        {style === "minimal" && (
          <div className="relative flex h-4 w-full items-center">
            <div
              className={`relative h-[4px] w-full overflow-hidden rounded-full ${
                isLight ? "bg-slate-900/14" : "bg-white/16"
              }`}
            >
              {hoverPreview && hoverWidthPct > 0.3 && (
                <div
                  aria-hidden="true"
                  style={{
                    left: `${hoverLeftPct.toFixed(2)}%`,
                    width: `${hoverWidthPct.toFixed(2)}%`,
                  }}
                  className={`pointer-events-none absolute inset-y-0 rounded-full ${
                    isLight ? "bg-slate-900/22" : "bg-white/28"
                  }`}
                />
              )}
              <div
                ref={minimalFillRef}
                style={{
                  transform: `scaleX(${initialRatio.toFixed(4)})`,
                  background: `linear-gradient(90deg, ${strokeStart} 0%, ${strokeEnd} 100%)`,
                }}
                className="h-full w-full origin-left rounded-full will-change-transform"
              />
            </div>
            <div
              ref={thumbRef}
              style={{
                left: `${initialPct.toFixed(2)}%`,
                boxShadow: isLight
                  ? "0 0 8px rgba(79, 106, 245, 0.45)"
                  : "0 0 10px rgba(255, 255, 255, 0.8)",
              }}
              className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[height,width,opacity] duration-150 ${
                isLight ? "bg-slate-900" : "bg-white"
              } ${
                isDragging
                  ? "h-3 w-3 opacity-100"
                  : "h-2.5 w-2.5 opacity-90 group-hover:h-3 group-hover:w-3"
              }`}
            />
          </div>
        )}
      </div>

      {/* Timestamps + Right-Anchored Scrubber Style Micro-Pill */}
      <div className="flex items-center justify-between gap-2">
        <span
          ref={elapsedRef}
          className={`font-mono text-[9.5px] font-medium tabular-nums ${
            isLight ? "text-slate-600" : "text-white/55"
          }`}
        >
          {formatScrubTimestamp(clampedInitialMs / 1000)}
        </span>

        <div className="flex items-center gap-1.5">
          <span
            ref={remainingRef}
            className={`font-mono text-[9.5px] font-medium tabular-nums ${
              isLight ? "text-slate-600" : "text-white/55"
            }`}
          >
            {hasKnownDuration
              ? `-${formatScrubTimestamp(Math.max(0, safeDurationMs - clampedInitialMs) / 1000)}`
              : "--:--"}
          </span>

          <button
            type="button"
            onClick={onCycleStyle}
            title={`Scrubber: ${MUSIC_SCRUBBER_STYLE_LABELS[style]} (Click to switch)`}
            aria-label={`Scrubber style: ${MUSIC_SCRUBBER_STYLE_LABELS[style]}. Click to switch.`}
            className={`inline-flex cursor-pointer items-center justify-center rounded-md px-1.5 py-0.5 transition-colors ${
              isLight
                ? "bg-slate-900/[0.06] text-slate-600 hover:bg-slate-900/[0.12] hover:text-slate-950"
                : "bg-white/[0.06] text-white/55 hover:bg-white/[0.12] hover:text-white"
            }`}
          >
            {styleIcon}
          </button>
        </div>
      </div>
    </div>
  );
}
