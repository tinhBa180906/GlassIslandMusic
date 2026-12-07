import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { PlaybackStatus } from "../../types";
import { formatDurationMs } from "./constants";

interface SmoothProgressBarProps {
  trackId: string | null;
  positionMs: number;
  durationMs: number;
  status: PlaybackStatus;
  accentColor: string;
  secondaryColor?: string;
  showRemaining?: boolean;
  disabled: boolean;
  onSeekMs: (positionMs: number) => void;
}

/**
 * Buttery 60fps interpolated seek & progress bar with zero parent React re-render churn.
 * - Updates fill bar (`scaleX`) and thumb position via direct DOM refs inside `requestAnimationFrame`.
 * - Still ticks live elapsed time (`0:01`, `0:02`, ...) even if `durationMs === 0` while probing,
 *   showing `--:--` until authoritative duration arrives.
 * - Pauses RAF immediately when paused/stopped/idle to keep CPU/GPU near 0%.
 */
export function SmoothProgressBar({
  trackId,
  positionMs,
  durationMs,
  status,
  accentColor,
  secondaryColor,
  showRemaining = true,
  disabled,
  onSeekMs,
}: SmoothProgressBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
  const remainingRef = useRef<HTMLSpanElement | null>(null);

  const anchorPosRef = useRef(Math.max(0, positionMs));
  const anchorTimeRef = useRef(performance.now());
  const isDraggingRef = useRef(false);
  const dragRatioRef = useRef(0);
  const lastDisplayedSecRef = useRef(-1);

  const [isDragging, setIsDragging] = useState(false);

  const safeDuration = Math.max(durationMs, 0);
  const hasKnownDuration = safeDuration > 0;
  const endColor = secondaryColor ?? "#ffffff";

  const applyVisualState = (displayMs: number) => {
    const safeMs = Math.max(0, displayMs);
    const ratio = hasKnownDuration ? Math.min(1, safeMs / safeDuration) : 0;

    if (fillRef.current) {
      fillRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = `${(ratio * 100).toFixed(2)}%`;
    }
    const sec = Math.floor(safeMs / 1000);
    if (sec !== lastDisplayedSecRef.current) {
      lastDisplayedSecRef.current = sec;
      if (elapsedRef.current) {
        elapsedRef.current.textContent = formatDurationMs(safeMs);
      }
      if (remainingRef.current && hasKnownDuration && showRemaining) {
        const remMs = Math.max(0, safeDuration - safeMs);
        remainingRef.current.textContent = `-${formatDurationMs(remMs)}`;
      }
    }
  };

  // Reset visual anchor cleanly when switching tracks
  useEffect(() => {
    lastDisplayedSecRef.current = -1;
    anchorPosRef.current = Math.max(0, positionMs);
    anchorTimeRef.current = performance.now();
    applyVisualState(anchorPosRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId]);

  // Re-anchor interpolation whenever authoritative backend snapshot arrives
  useEffect(() => {
    const nextPos = hasKnownDuration
      ? Math.min(Math.max(0, positionMs), safeDuration)
      : Math.max(0, positionMs);
    anchorPosRef.current = nextPos;
    anchorTimeRef.current = performance.now();
    if (!isDraggingRef.current) {
      applyVisualState(nextPos);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionMs, safeDuration, hasKnownDuration]);

  // Run lightweight 60fps RAF loop whenever actively playing (even if duration is still 0)
  useEffect(() => {
    if (status !== "PLAYING") {
      return;
    }

    let rafId: number | null = null;
    let active = true;

    const tick = (nowMs: number) => {
      if (!active) {
        return;
      }
      if (!isDraggingRef.current) {
        const elapsed = Math.max(0, nowMs - anchorTimeRef.current);
        const rawMs = anchorPosRef.current + elapsed;
        const currentMs = hasKnownDuration ? Math.min(safeDuration, rawMs) : rawMs;
        applyVisualState(currentMs);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      active = false;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeDuration, hasKnownDuration, status]);

  const ratioFromPointer = (clientX: number): number => {
    const track = trackRef.current;
    if (!track) {
      return 0;
    }
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || !hasKnownDuration) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingRef.current = true;
    setIsDragging(true);
    const ratio = ratioFromPointer(e.clientX);
    dragRatioRef.current = ratio;
    applyVisualState(ratio * safeDuration);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current || !hasKnownDuration) {
      return;
    }
    const ratio = ratioFromPointer(e.clientX);
    dragRatioRef.current = ratio;
    applyVisualState(ratio * safeDuration);
  };

  const commitSeek = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) {
      return;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    isDraggingRef.current = false;
    setIsDragging(false);
    const targetMs = Math.round(dragRatioRef.current * safeDuration);
    anchorPosRef.current = targetMs;
    anchorTimeRef.current = performance.now();
    onSeekMs(targetMs);
  };

  const clampedInitialPos = hasKnownDuration
    ? Math.min(Math.max(0, positionMs), safeDuration)
    : Math.max(0, positionMs);
  const initialRatio = hasKnownDuration ? clampedInitialPos / safeDuration : 0;

  return (
    <div className="flex items-center gap-2.5">
      <span
        ref={elapsedRef}
        className="w-8 text-right font-mono text-[10px] tabular-nums text-slate-200/80"
      >
        {formatDurationMs(clampedInitialPos)}
      </span>

      <div
        ref={trackRef}
        role="slider"
        aria-label="Seek track position"
        aria-valuemin={0}
        aria-valuemax={safeDuration}
        aria-valuenow={Math.round(clampedInitialPos)}
        aria-disabled={disabled || !hasKnownDuration}
        tabIndex={disabled || !hasKnownDuration ? -1 : 0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={commitSeek}
        onPointerCancel={commitSeek}
        className={`group relative flex h-4 flex-1 items-center ${
          disabled || !hasKnownDuration ? "cursor-default opacity-50" : "cursor-pointer"
        }`}
      >
        {/* Base Track (thickens smoothly from 4px to 6px on hover/drag) */}
        <div
          className={`relative w-full overflow-hidden rounded-full bg-white/18 transition-[height] duration-150 ${
            isDragging ? "h-[6px]" : "h-[4px] group-hover:h-[6px]"
          }`}
        >
          <div
            ref={fillRef}
            className="h-full w-full origin-left rounded-full will-change-transform"
            style={{
              transform: `scaleX(${initialRatio.toFixed(4)})`,
              background: `linear-gradient(90deg, ${accentColor}e6 0%, ${endColor} 72%, #ffffff 100%)`,
            }}
          />
        </div>

        {/* Glowing Thumb Dot */}
        {hasKnownDuration && (
          <div
            ref={thumbRef}
            aria-hidden="true"
            className={`pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white transition-opacity duration-150 ${
              isDragging
                ? "scale-110 opacity-100"
                : "opacity-0 group-hover:opacity-100"
            }`}
            style={{
              left: `${(initialRatio * 100).toFixed(2)}%`,
              boxShadow: `0 0 10px ${accentColor}, 0 1px 4px rgba(0, 0, 0, 0.5)`,
            }}
          />
        )}
      </div>

      <span
        ref={remainingRef}
        className="w-9 font-mono text-[10px] tabular-nums text-slate-200/80"
      >
        {hasKnownDuration
          ? showRemaining
            ? `-${formatDurationMs(Math.max(0, safeDuration - clampedInitialPos))}`
            : formatDurationMs(safeDuration)
          : "--:--"}
      </span>
    </div>
  );
}
