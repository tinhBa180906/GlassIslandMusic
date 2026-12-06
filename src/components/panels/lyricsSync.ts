/**
 * Pure binary-search active-line resolver and local playback position interpolator (`FR-D04`).
 *
 * DOM-free TypeScript module verified directly via Node 24 `node --test`.
 */

import type { SyncedLyricLine } from "../../types";

export const MAX_INTERPOLATION_DRIFT_MS = 400;

/**
 * `O(log N)` binary search returning the index of the latest lyric line with
 * `line.time_ms <= positionMs`, or `-1` if `lines` is empty or `positionMs` precedes line 0.
 */
export function findActiveLyricIndex(
  lines: readonly SyncedLyricLine[],
  positionMs: number,
): number {
  if (lines.length === 0) {
    return -1;
  }
  const first = lines[0];
  if (!first || positionMs < first.time_ms) {
    return -1;
  }

  let lo = 0;
  let hi = lines.length - 1;
  let best = 0;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const candidate = lines[mid];
    if (candidate && candidate.time_ms <= positionMs) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return best;
}

/**
 * Projects live playback position between `250ms` backend ticks so lyric highlighting
 * stays within `<= 50ms` accuracy (beating `<= 300ms` `FR-D04` budget) with zero extra IPC.
 */
export function interpolatePlaybackPositionMs(
  basePositionMs: number,
  syncedAtPerfMs: number,
  nowPerfMs: number,
  isPlaying: boolean,
  durationMs: number,
): number {
  const safeBase = Math.max(0, Number.isFinite(basePositionMs) ? basePositionMs : 0);
  if (!isPlaying) {
    return durationMs > 0 ? Math.min(safeBase, durationMs) : safeBase;
  }

  const rawElapsed = Math.max(0, nowPerfMs - syncedAtPerfMs);
  const cappedElapsed = Math.min(rawElapsed, MAX_INTERPOLATION_DRIFT_MS);
  const projected = safeBase + cappedElapsed;
  return durationMs > 0 ? Math.min(projected, durationMs) : projected;
}
