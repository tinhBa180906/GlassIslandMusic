import assert from "node:assert/strict";
import test from "node:test";
import {
  clampLiquidWaveAmplitude,
  computeDailyRangeBar,
  formatShortWeekday,
  wmoCodeToVisual,
} from "./weatherLogic.ts";

test("wmoCodeToVisual maps standard Open-Meteo WMO codes accurately", () => {
  assert.equal(wmoCodeToVisual(0).kind, "CLEAR");
  assert.equal(wmoCodeToVisual(0).emoji, "☀️");
  assert.equal(wmoCodeToVisual(2).kind, "PARTLY_CLOUDY");
  assert.equal(wmoCodeToVisual(3).kind, "CLOUDY");
  assert.equal(wmoCodeToVisual(45).kind, "FOG");
  assert.equal(wmoCodeToVisual(63).kind, "RAIN");
  assert.equal(wmoCodeToVisual(75).kind, "SNOW");
  assert.equal(wmoCodeToVisual(95).kind, "STORM");
  assert.equal(wmoCodeToVisual(999).kind, "CLOUDY");
});

test("computeDailyRangeBar computes normalized left and width percentages", () => {
  const full = computeDailyRangeBar(10, 30, 10, 30);
  assert.equal(full.leftPct, 0);
  assert.equal(full.widthPct, 100);

  const mid = computeDailyRangeBar(15, 25, 10, 30);
  assert.equal(mid.leftPct, 25);
  assert.equal(mid.widthPct, 50);

  // Degenerate zero-span day still gets visible minimum bar width (8%)
  const flat = computeDailyRangeBar(20, 20, 10, 30);
  assert.equal(flat.leftPct, 50);
  assert.equal(flat.widthPct, 8);
});

test("clampLiquidWaveAmplitude enforces safe non-negative bounds", () => {
  assert.equal(clampLiquidWaveAmplitude(-3, 10), 0);
  assert.equal(clampLiquidWaveAmplitude(4.5, 10), 4.5);
  assert.equal(clampLiquidWaveAmplitude(24, 10), 10);
  assert.equal(clampLiquidWaveAmplitude(Number.NaN, 10), 0);
});

test("formatShortWeekday labels index 0 as Today and formats ISO dates", () => {
  assert.equal(formatShortWeekday("2026-12-07", 0), "Today");
  assert.equal(formatShortWeekday("2026-12-08", 1), "Tue");
});
