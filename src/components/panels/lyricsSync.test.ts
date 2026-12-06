import assert from "node:assert/strict";
import test from "node:test";
import {
  findActiveLyricIndex,
  interpolatePlaybackPositionMs,
  MAX_INTERPOLATION_DRIFT_MS,
} from "./lyricsSync.ts";

const SAMPLE_LINES = [
  { time_ms: 5_000, text: "First line" },
  { time_ms: 12_500, text: "Second line" },
  { time_ms: 20_000, text: "Third line" },
] as const;

test("findActiveLyricIndex binary search handles boundaries, mid-lines, and empty arrays", () => {
  assert.equal(findActiveLyricIndex([], 10_000), -1);
  assert.equal(findActiveLyricIndex(SAMPLE_LINES, 0), -1);
  assert.equal(findActiveLyricIndex(SAMPLE_LINES, 4_999), -1);
  assert.equal(findActiveLyricIndex(SAMPLE_LINES, 5_000), 0);
  assert.equal(findActiveLyricIndex(SAMPLE_LINES, 12_499), 0);
  assert.equal(findActiveLyricIndex(SAMPLE_LINES, 12_500), 1);
  assert.equal(findActiveLyricIndex(SAMPLE_LINES, 19_999), 1);
  assert.equal(findActiveLyricIndex(SAMPLE_LINES, 20_000), 2);
  assert.equal(findActiveLyricIndex(SAMPLE_LINES, 99_000), 2);
});

test("interpolatePlaybackPositionMs projects smoothly when playing and holds steady when paused", () => {
  // Playing: advances smoothly by elapsed ms
  assert.equal(
    interpolatePlaybackPositionMs(10_000, 1_000, 1_150, true, 180_000),
    10_150,
  );
  // Caps drift at MAX_INTERPOLATION_DRIFT_MS (400ms)
  assert.equal(
    interpolatePlaybackPositionMs(10_000, 1_000, 5_000, true, 180_000),
    10_000 + MAX_INTERPOLATION_DRIFT_MS,
  );
  // Clamps at durationMs
  assert.equal(
    interpolatePlaybackPositionMs(179_900, 1_000, 1_300, true, 180_000),
    180_000,
  );
  // Paused: holds exact basePositionMs
  assert.equal(
    interpolatePlaybackPositionMs(10_000, 1_000, 1_250, false, 180_000),
    10_000,
  );
});
