import { useEffect, useRef, type RefObject } from "react";

interface FftVisualizerProps {
  variant: "compact" | "expanded";
  colorHex: string;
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

function sampleCompactBucket(bands: Float32Array, start: number, end: number): number {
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
 * Zero-re-render 60fps FFT spectrum visualizer (`FR-C02`, `NFR-02`).
 * Mutates bar `transform: scaleY(...)` directly via DOM refs inside a single RAF loop.
 */
export function FftVisualizer({
  variant,
  colorHex,
  isPlaying,
  bandsRef,
  hasLiveSignalRef,
}: FftVisualizerProps) {
  const barCount = variant === "compact" ? 5 : 16;
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const smoothedRef = useRef<Float32Array>(new Float32Array(barCount).fill(RESTING_SCALE));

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

        if (hasLive && bands) {
          let energy = 0;
          if (variant === "compact") {
            const bucket = COMPACT_BUCKETS[i];
            energy = bucket ? sampleCompactBucket(bands, bucket[0], bucket[1]) : 0;
          } else {
            energy = bands[i] ?? 0;
          }
          target = RESTING_SCALE + energy * (1 - RESTING_SCALE);
        } else if (isPlaying) {
          // Gentle procedural preview wave while M1 preview is active (before WBS-2.4 playback)
          const phase = nowMs * 0.0065 + i * 0.65;
          const wave = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(phase));
          target = RESTING_SCALE + wave * (1 - RESTING_SCALE);
        }

        const prev = smoothed[i] ?? RESTING_SCALE;
        const alpha = target > prev ? 0.55 : 0.22;
        const next = prev + alpha * (target - prev);
        const clamped = next < RESTING_SCALE + 0.01 && !isPlaying && !hasLive
          ? RESTING_SCALE
          : Math.max(RESTING_SCALE, Math.min(1, next));

        smoothed[i] = clamped;
        if (clamped > RESTING_SCALE + 0.01) {
          anyAboveRest = true;
        }

        const el = barRefs.current[i];
        if (el) {
          el.style.transform = `scaleY(${clamped.toFixed(3)})`;
          el.style.opacity = clamped > RESTING_SCALE + 0.05 ? "0.95" : "0.48";
        }
      }

      // Pause RAF cleanly when paused and settled at resting baseline
      if (isPlaying || hasLive || anyAboveRest) {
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

  return (
    <div
      aria-label={isPlaying ? "Audio visualizer active" : "Audio visualizer paused"}
      className={
        variant === "compact"
          ? "flex h-3.5 shrink-0 items-end gap-[2px] pr-0.5"
          : "flex h-3 shrink-0 items-end gap-[2px]"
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
              : "h-full w-[2px] origin-bottom rounded-full will-change-transform"
          }
          style={{
            backgroundColor: variant === "expanded" ? colorHex : "rgba(255, 255, 255, 0.92)",
            transform: `scaleY(${RESTING_SCALE})`,
            opacity: 0.48,
          }}
        />
      ))}
    </div>
  );
}
