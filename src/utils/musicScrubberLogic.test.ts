import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSineWaveSvgPath,
  computeScrubPreview,
  cycleMusicScrubberStyle,
  formatScrubTimestamp,
  generateTrackWaveformBars,
} from "./musicScrubberLogic.ts";

test("cycleMusicScrubberStyle rotates liquid_wave -> waveform -> minimal -> liquid_wave", () => {
  assert.equal(cycleMusicScrubberStyle("liquid_wave"), "waveform");
  assert.equal(cycleMusicScrubberStyle("waveform"), "minimal");
  assert.equal(cycleMusicScrubberStyle("minimal"), "liquid_wave");
});

test("generateTrackWaveformBars is deterministic, distinct across tracks, and bounded in [0.22, 1.0]", () => {
  const a1 = generateTrackWaveformBars("Midnight City - M83", 48);
  const a2 = generateTrackWaveformBars("Midnight City - M83", 48);
  const b = generateTrackWaveformBars("Starboy - The Weeknd", 48);
  const fallback = generateTrackWaveformBars("   ", 32);

  assert.equal(a1.length, 48);
  assert.deepEqual(a1, a2);
  assert.ok(JSON.stringify(a1) !== JSON.stringify(b));
  assert.equal(fallback.length, 32);

  for (const h of [...a1, ...b, ...fallback]) {
    assert.ok(Number.isFinite(h), "bar height must be finite");
    assert.ok(h >= 0.22 && h <= 1.0, `bar height ${h} out of [0.22, 1.0]`);
  }
});

test("buildSineWaveSvgPath emits flat line at amplitude <= 0.05 and repeating quadratic wave otherwise", () => {
  const flat = buildSineWaveSvgPath(240, 16, 24, 0);
  assert.equal(flat, "M 0 8 L 264 8");

  const flatTiny = buildSineWaveSvgPath(240, 16, 24, 0.04);
  assert.equal(flatTiny, "M 0 8 L 264 8");

  const wave = buildSineWaveSvgPath(240, 16, 24, 3.2);
  assert.ok(wave.startsWith("M 0 8 Q "));
  assert.ok(wave.includes("Q 6 4.8 12 8"));
  assert.ok(wave.includes("Q 18 11.2 24 8"));
});

test("computeScrubPreview handles edge clamping and zero/NaN inputs safely", () => {
  const leftEdge = computeScrubPreview(100, 100, 200, 180);
  assert.equal(leftEdge.ratio, 0);
  assert.equal(leftEdge.targetSecs, 0);
  assert.equal(leftEdge.clampedPercent, 8);

  const mid = computeScrubPreview(200, 100, 200, 180);
  assert.equal(mid.ratio, 0.5);
  assert.equal(mid.targetSecs, 90);
  assert.equal(mid.clampedPercent, 50);

  const rightEdge = computeScrubPreview(350, 100, 200, 180);
  assert.equal(rightEdge.ratio, 1);
  assert.equal(rightEdge.targetSecs, 180);
  assert.equal(rightEdge.clampedPercent, 92);

  const zeroWidth = computeScrubPreview(150, 100, 0, 180);
  assert.equal(zeroWidth.ratio, 0);
  assert.equal(zeroWidth.targetSecs, 0);
  assert.equal(zeroWidth.clampedPercent, 8);

  const zeroDuration = computeScrubPreview(200, 100, 200, 0);
  assert.equal(zeroDuration.ratio, 0.5);
  assert.equal(zeroDuration.targetSecs, 0);
});

test("formatScrubTimestamp formats seconds cleanly for short, standard, and hour-long tracks", () => {
  assert.equal(formatScrubTimestamp(-5), "0:00");
  assert.equal(formatScrubTimestamp(Number.NaN), "0:00");
  assert.equal(formatScrubTimestamp(5), "0:05");
  assert.equal(formatScrubTimestamp(90), "1:30");
  assert.equal(formatScrubTimestamp(3852), "1:04:12");
});
