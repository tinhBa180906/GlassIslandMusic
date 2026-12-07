import { useEffect, useRef, type RefObject } from "react";

interface FftVisualizerProps {
  variant: "compact" | "expanded";
  colorHex: string;
  secondaryColorHex?: string;
  isPlaying: boolean;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
}

const COMPACT_BUCKETS: ReadonlyArray<readonly [number, number]> = [
  [0, 2],
  [3, 5],
  [6, 8],
  [9, 11],
  [12, 15],
];

const RESTING_SCALE = 0.16;

function sampleCompactBucket(
  bands: Float32Array,
  start: number,
  end: number,
): number {
  let peak = 0;
  for (let i = start; i <= end; i += 1) {
    const val = bands[i] ?? 0;
    if (val > peak) {
      peak = val;
    }
  }
  return peak;
}

/**
 * Zero-re-render 60fps Harmonic Gradient FFT spectrum visualizer (`FR-B05`, `NFR-02`).
 * - Mutates bar `transform: scaleY(...)` directly via DOM refs inside a single RAF loop.
 * - Uses smooth attack (`0.42`) and silky exponential falloff (`0.14`) so bars glide
 *   artistically without jitter or strobing.
 */
export function FftVisualizer({
  variant,
  colorHex,
  secondaryColorHex,
  isPlaying,
  bandsRef,
  hasLiveSignalRef,
}: FftVisualizerProps) {
  const barCount = variant === "compact" ? 5 : 16;
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const smoothedRef = useRef<Float32Array>(
    new Float32Array(barCount).fill(RESTING_SCALE),
  );

  useEffect(() => {
    if (smoothedRef.current.length !== barCount) {
      smoothedRef.current = new Float32Array(barCount).fill(RESTING_SCALE);
    }

    let rafId: number | null = null;
    let running = true;

    const tick = (nowMs: number) => {
      if (!running) {
        return;
      }

      const bands = bandsRef.current;
      const hasLive = Boolean(hasLiveSignalRef.current);
      const smoothed = smoothedRef.current;
      let anyAboveRest = false;

      for (let i = 0; i < barCount; i += 1) {
        let target = RESTING_SCALE;

        if (hasLive && bands && isPlaying) {
          let energy = 0;
          if (variant === "compact") {
            const bucket = COMPACT_BUCKETS[i];
            energy = bucket
              ? sampleCompactBucket(bands, bucket[0], bucket[1])
              : 0;
          } else {
            energy = bands[i] ?? 0;
          }
          // Gentle logarithmic lift so mid/high harmonics stay visually expressive
          const shaped = Math.pow(Math.max(0, Math.min(1, energy)), 0.82);
          target = RESTING_SCALE + shaped * (1 - RESTING_SCALE);
        } else if (isPlaying) {
          const phase = nowMs * 0.0055 + i * 0.62;
          const wave = 0.28 + 0.42 * (0.5 + 0.5 * Math.sin(phase));
          target = RESTING_SCALE + wave * (1 - RESTING_SCALE);
        }

        const prev = smoothed[i] ?? RESTING_SCALE;
        const alpha = target > prev ? 0.42 : 0.14;
        const next = prev + alpha * (target - prev);
        const clamped =
          next < RESTING_SCALE + 0.008 && !isPlaying
            ? RESTING_SCALE
            : Math.max(RESTING_SCALE, Math.min(1, next));

        smoothed[i] = clamped;
        if (clamped > RESTING_SCALE + 0.008) {
          anyAboveRest = true;
        }

        const el = barRefs.current[i];
        if (el) {
          el.style.transform = `scaleY(${clamped.toFixed(3)})`;
          const opacity = 0.42 + ((clamped - RESTING_SCALE) / (1 - RESTING_SCALE)) * 0.56;
          el.style.opacity = opacity.toFixed(2);
        }
      }

      if (isPlaying || anyAboveRest) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      running = false;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [barCount, bandsRef, hasLiveSignalRef, isPlaying, variant]);

  const indices = Array.from({ length: barCount }, (_, idx) => idx);
  const midColor = secondaryColorHex ?? colorHex;
  const barGradient =
    variant === "expanded"
      ? `linear-gradient(to top, ${colorHex}cc 0%, ${midColor} 58%, rgba(255, 255, 255, 0.96) 100%)`
      : `linear-gradient(to top, ${colorHex}d4 0%, ${midColor} 60%, rgba(255, 255, 255, 0.96) 100%)`;

  return (
    <div
      aria-label={isPlaying ? "Audio visualizer active" : "Audio visualizer paused"}
      className={
        variant === "compact"
          ? "flex h-3.5 shrink-0 items-end gap-[2px] pr-0.5"
          : "flex h-3.5 shrink-0 items-end gap-[2.5px]"
      }
    >
      {indices.map((idx) => (
        <span
          key={idx}
          ref={(el) => {
            barRefs.current[idx] = el;
          }}
          className={
            variant === "compact"
              ? "h-full w-[2.5px] origin-bottom rounded-full will-change-transform"
              : "h-full w-[2.5px] origin-bottom rounded-full will-change-transform"
          }
          style={{
            background: barGradient,
            boxShadow:
              variant === "expanded"
                ? `0 0 6px ${colorHex}55`
                : undefined,
            transform: `scaleY(${RESTING_SCALE})`,
            opacity: 0.42,
          }}
        />
      ))}
    </div>
  );
}
