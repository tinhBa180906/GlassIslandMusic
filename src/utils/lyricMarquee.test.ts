import assert from "node:assert/strict";
import test from "node:test";
import { computeLyricMarqueeTiming } from "./lyricMarquee.ts";

test("computeLyricMarqueeTiming disables scroll when text fits and clamps duration cleanly", () => {
  assert.deepEqual(computeLyricMarqueeTiming(0), {
    shouldScroll: false,
    distancePx: 0,
    durationSec: 0,
  });
  assert.deepEqual(computeLyricMarqueeTiming(2), {
    shouldScroll: false,
    distancePx: 0,
    durationSec: 0,
  });

  // Short overflow clamps to comfortable minimum duration
  const shortOverflow = computeLyricMarqueeTiming(40);
  assert.equal(shortOverflow.shouldScroll, true);
  assert.equal(shortOverflow.distancePx, 40);
  assert.ok(shortOverflow.durationSec >= 3.2);

  // Long overflow with known 5s line duration finishes before next line
  const synced = computeLyricMarqueeTiming(260, 5000);
  assert.equal(synced.shouldScroll, true);
  assert.equal(synced.distancePx, 260);
  assert.ok(synced.durationSec <= 5.0 && synced.durationSec >= 3.2);

  // Huge overflow caps safely at MAX_DURATION_SEC (14s)
  const huge = computeLyricMarqueeTiming(2000);
  assert.equal(huge.durationSec, 14);
});
