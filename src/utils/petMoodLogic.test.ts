import assert from "node:assert/strict";
import test from "node:test";
import {
  computeCursorGazeOffset,
  computePetEyeColors,
  isPetCloseProximity,
  pickNextPetMood,
  shouldEnterIdlePetMode,
} from "./petMoodLogic.ts";

test("shouldEnterIdlePetMode enters immediately when paused without 12s idle wait", () => {
  const base = {
    isPlaying: false,
    islandState: "COMPACT" as const,
    isHovered: false,
    petEnabled: true,
    hasActiveToast: false,
    idleMs: 0,
  };
  assert.equal(shouldEnterIdlePetMode(base), true);
  assert.equal(shouldEnterIdlePetMode({ ...base, idleMs: 250 }), true);
  assert.equal(shouldEnterIdlePetMode({ ...base, isPlaying: true }), false);
  assert.equal(shouldEnterIdlePetMode({ ...base, isHovered: true }), false);
  assert.equal(
    shouldEnterIdlePetMode({ ...base, islandState: "EXPANDED" }),
    false,
  );
  assert.equal(shouldEnterIdlePetMode({ ...base, petEnabled: false }), false);
  assert.equal(
    shouldEnterIdlePetMode({ ...base, hasActiveToast: true }),
    false,
  );
});

test("computeCursorGazeOffset clamps extremes and handles non-finite inputs", () => {
  const center = computeCursorGazeOffset(0, 0);
  assert.equal(center.gx, 0);
  assert.equal(center.gy, 0);
  assert.equal(center.tiltDeg, 0);

  const farRight = computeCursorGazeOffset(2.5, 3.0);
  assert.equal(farRight.gx, 5.4);
  assert.equal(farRight.gy, 2.6);
  assert.equal(farRight.tiltDeg, 3.5);

  const farLeft = computeCursorGazeOffset(-4, -2);
  assert.equal(farLeft.gx, -5.4);
  assert.equal(farLeft.gy, -2.6);
  assert.equal(farLeft.tiltDeg, -3.5);

  const invalid = computeCursorGazeOffset(Number.NaN, Number.POSITIVE_INFINITY);
  assert.equal(invalid.gx, 0);
  assert.equal(invalid.gy, 0);
  assert.equal(invalid.tiltDeg, 0);
});

test("isPetCloseProximity activates only when cursor is active and near the notch", () => {
  assert.equal(isPetCloseProximity(0.12, true), true);
  assert.equal(isPetCloseProximity(0.21, true), true);
  assert.equal(isPetCloseProximity(0.22, true), false);
  assert.equal(isPetCloseProximity(0.5, true), false);
  assert.equal(isPetCloseProximity(0.1, false), false);
  assert.equal(isPetCloseProximity(Number.NaN, true), false);
});

test("computePetEyeColors adapts cleanly to track palette in dark and light themes", () => {
  const darkColors = computePetEyeColors(
    { primary: "#38BDF8", secondary: "#8B5CF6" },
    "dark",
  );
  assert.ok(darkColors.eyeFill.startsWith("#"));
  assert.ok(darkColors.eyeGlow.includes("56, 189, 248"));

  const lightColors = computePetEyeColors(
    { primary: "#38BDF8", secondary: "#8B5CF6" },
    "light",
  );
  assert.ok(darkColors.eyeFill !== lightColors.eyeFill);

  // Graceful fallback when palette is null
  const fallback = computePetEyeColors(null, "dark");
  assert.ok(fallback.eyeFill.startsWith("#"));
});

test("pickNextPetMood rotates active moods and switches to sleepy at >= 45s idle", () => {
  const m1 = pickNextPetMood("look_around", 0, 1);
  assert.equal(m1, "wave");
  const m2 = pickNextPetMood("wave", 5_000, 2);
  assert.equal(m2, "happy");
  const m3 = pickNextPetMood("happy", 25_000, 3);
  assert.equal(m3, "wink");
  const sleepy = pickNextPetMood("wink", 45_000, 4);
  assert.equal(sleepy, "sleepy");
});
