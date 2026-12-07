/**
 * Pure lyric marquee timing & overflow math.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export interface LyricMarqueeTiming {
  shouldScroll: boolean;
  distancePx: number;
  durationSec: number;
}

const MIN_OVERFLOW_PX = 2;
const DEFAULT_READ_SPEED_PX_PER_SEC = 54;
const MIN_DURATION_SEC = 3.2;
const MAX_DURATION_SEC = 14.0;

/**
 * Computes smooth marquee distance and cycle duration for a lyric line.
 * - Returns `shouldScroll = false` when `overflowPx <= 2` (fits comfortably without scrolling).
 * - Adapts speed cleanly when `lineDurationMs` is known so the full lyric finishes scrolling
 *   before the next synced line arrives, clamped to a comfortable reading pace.
 */
export function computeLyricMarqueeTiming(
  overflowPx: number,
  lineDurationMs?: number | null,
): LyricMarqueeTiming {
  if (!Number.isFinite(overflowPx) || overflowPx <= MIN_OVERFLOW_PX) {
    return { shouldScroll: false, distancePx: 0, durationSec: 0 };
  }

  const distancePx = Math.ceil(overflowPx);
  // Active scrolling takes ~72% of total cycle (14% start hold + 72% glide + 14% end hold)
  const naturalGlideSec = distancePx / DEFAULT_READ_SPEED_PX_PER_SEC;
  let durationSec = naturalGlideSec / 0.72;

  if (
    typeof lineDurationMs === "number" &&
    Number.isFinite(lineDurationMs) &&
    lineDurationMs >= 1500
  ) {
    const targetSec = (lineDurationMs / 1000) * 0.92;
    durationSec = Math.min(durationSec, Math.max(MIN_DURATION_SEC * 0.75, targetSec));
  }

  durationSec = Math.max(MIN_DURATION_SEC, Math.min(MAX_DURATION_SEC, durationSec));
  durationSec = Math.round(durationSec * 100) / 100;

  return {
    shouldScroll: true,
    distancePx,
    durationSec,
  };
}
