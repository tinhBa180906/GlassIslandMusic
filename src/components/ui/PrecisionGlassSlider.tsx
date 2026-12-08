import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { computeAlignedSliderFillWidth } from "../../utils/hudLogic";

interface PrecisionGlassSliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  thumbSizePx?: number;
  trackHeightPx?: number;
  fillBackground: string;
  thumbRingColor?: string;
  ariaLabel: string;
  disabled?: boolean;
  onChange: (nextValue: number) => void;
}

/**
 * Pixel-accurate liquid-glass slider whose colored fill right edge and circular thumb
 * center share the exact `computeAlignedSliderFillWidth(percent, thumbSizePx)` formula.
 * Guarantees dead-center alignment at 0%, 24%, 50%, 75%, and 100% with zero overhang or gap.
 */
export function PrecisionGlassSlider({
  value,
  min = 0,
  max = 100,
  step = 1,
  thumbSizePx = 12,
  trackHeightPx = 5,
  fillBackground,
  thumbRingColor = "rgba(255,255,255,0.65)",
  ariaLabel,
  disabled = false,
  onChange,
}: PrecisionGlassSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const safeSpan = Math.max(1e-6, max - min);
  const clampedValue = Math.max(min, Math.min(max, value));
  const percent = ((clampedValue - min) / safeSpan) * 100;
  const alignedPos = computeAlignedSliderFillWidth(percent, thumbSizePx);

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const usableWidth = Math.max(1, rect.width - thumbSizePx);
    const localX = clientX - rect.left - thumbSizePx * 0.5;
    const ratio = Math.max(0, Math.min(1, localX / usableWidth));
    const raw = min + ratio * (max - min);
    const snapped = Math.round(raw / step) * step;
    const next = Math.max(min, Math.min(max, snapped));
    if (next !== clampedValue) {
      onChange(next);
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    draggingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    updateFromClientX(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || disabled) return;
    updateFromClientX(event.clientX);
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      next = Math.min(max, clampedValue + step * 2);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      next = Math.max(min, clampedValue - step * 2);
    } else if (event.key === "Home") {
      next = min;
    } else if (event.key === "End") {
      next = max;
    }
    if (next !== null) {
      event.preventDefault();
      if (next !== clampedValue) {
        onChange(next);
      }
    }
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={clampedValue}
      aria-disabled={disabled}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      style={{ height: Math.max(thumbSizePx + 4, 16) }}
      className={`box-border relative m-0 flex w-full touch-none items-center p-0 select-none outline-none ${
        disabled ? "cursor-default opacity-45" : "cursor-pointer"
      }`}
    >
      {/* Background Rail */}
      <div
        aria-hidden="true"
        style={{ height: trackHeightPx }}
        className="pointer-events-none relative w-full overflow-hidden rounded-full bg-white/15"
      >
        {/* Colored Fill aligned strictly to the circular thumb center */}
        <div
          style={{
            width: alignedPos,
            background: fillBackground,
          }}
          className="h-full rounded-full"
        />
      </div>

      {/* Circular Slider Thumb centered identically at `alignedPos` */}
      <span
        aria-hidden="true"
        style={{
          left: alignedPos,
          width: thumbSizePx,
          height: thumbSizePx,
          boxShadow: `0 1px 4px rgba(0, 0, 0, 0.45), 0 0 0 1px ${thumbRingColor}`,
        }}
        className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white transition-transform duration-100 active:scale-110"
      />
    </div>
  );
}
