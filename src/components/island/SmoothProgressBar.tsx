import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { PlaybackStatus } from "../../types";
import { formatDurationMs } from "./constants";

interface SmoothProgressBarProps {
  positionMs: number;
  durationMs: number;
  status: PlaybackStatus;
  accentColor: string;
  disabled: boolean;
  onSeekMs: (positionMs: number) => void;
}

/**
 * Buttery 60fps interpolated seek & progress bar with zero parent React re-render churn.
 * - Updates fill bar (`scaleX`) and thumb position via direct DOM refs inside `requestAnimationFrame`.
 * - Pauses RAF immediately when paused/stopped/idle to keep CPU/GPU near 0%.
 * - Throttles displayed timestamp text updates to once per displayed second.
 */
export function SmoothProgressBar({
  positionMs,
  durationMs,
  status,
  accentColor,
  disabled,
  onSeekMs,
}: SmoothProgressBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);

  const anchorPosRef = useRef(positionMs);
  const anchorTimeRef = useRef(performance.now());
  const isDraggingRef = useRef(false);
  const dragRatioRef = useRef(0);
  const lastDisplayedSecRef = useRef(-1);

  const [isDragging, setIsDragging] = useState(false);

  const safeDuration = Math.max(durationMs, 0);

  const applyVisualRatio = (ratio: number, displayMs: number) => {
    const clamped = Math.max(0, Math.min(1, ratio));
    if (fillRef.current) {
      fillRef.current.style.transform = `scaleX(${clamped.toFixed(4)})`;
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = `${(clamped * 100).toFixed(2)}%`;
    }
    const sec = Math.floor(Math.max(0, displayMs) / 1000);
    if (sec !== lastDisplayedSecRef.current && elapsedRef.current) {
      lastDisplayedSecRef.current = sec;
      elapsedRef.current.textContent = formatDurationMs(displayMs);
    }
  };

  // Re-anchor interpolation whenever authoritative backend snapshot arrives
  useEffect(() => {
    anchorPosRef.current = Math.min(positionMs, safeDuration);
    anchorTimeRef.current = performance.now();
    if (!isDraggingRef.current) {
      const ratio = safeDuration > 0 ? anchorPosRef.current / safeDuration : 0;
      applyVisualRatio(ratio, anchorPosRef.current);
    }
  }, [positionMs, safeDuration]);

  // Run lightweight 60fps RAF loop ONLY while actively playing
  useEffect(() => {
    if (status !== "PLAYING" || safeDuration <= 0) {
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
        const currentMs = Math.min(safeDuration, anchorPosRef.current + elapsed);
        applyVisualRatio(currentMs / safeDuration, currentMs);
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
  }, [safeDuration, status]);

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
    if (disabled || safeDuration <= 0) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingRef.current = true;
    setIsDragging(true);
    const ratio = ratioFromPointer(e.clientX);
    dragRatioRef.current = ratio;
    applyVisualRatio(ratio, ratio * safeDuration);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current || safeDuration <= 0) {
      return;
    }
    const ratio = ratioFromPointer(e.clientX);
    dragRatioRef.current = ratio;
    applyVisualRatio(ratio, ratio * safeDuration);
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

  const initialRatio =
    safeDuration > 0 ? Math.min(positionMs, safeDuration) / safeDuration : 0;

  return (
    <div className="flex items-center gap-2.5">
      <span
        ref={elapsedRef}
        className="w-8 text-right font-mono text-[10px] tabular-nums text-slate-200/80"
      >
        {formatDurationMs(Math.min(positionMs, safeDuration))}
      </span>

      <div
        ref={trackRef}
        role="slider"
        aria-label="Seek track position"
        aria-valuemin={0}
        aria-valuemax={safeDuration}
        aria-valuenow={Math.round(Math.min(positionMs, safeDuration))}
        aria-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={commitSeek}
        onPointerCancel={commitSeek}
        className={`group relative flex h-4 flex-1 items-center ${
          disabled ? "cursor-default opacity-40" : "cursor-pointer"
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
              background: `linear-gradient(90deg, ${accentColor}d8 0%, #ffffff 100%)`,
            }}
          />
        </div>

        {/* Glowing Thumb Dot */}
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
      </div>

      <span className="w-8 font-mono text-[10px] tabular-nums text-slate-200/80">
        {formatDurationMs(safeDuration)}
      </span>
    </div>
  );
}
