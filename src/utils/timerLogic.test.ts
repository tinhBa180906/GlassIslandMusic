import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMonthCalendarGrid,
  computeElapsedMs,
  computeRemainingMs,
  formatIsoDateLocal,
  formatStopwatchMmSs,
  formatStopwatchMmSsCc,
  formatTimerMmSs,
} from "./timerLogic.ts";

test("computeRemainingMs and computeElapsedMs calculate drift-free timestamps", () => {
  assert.equal(computeRemainingMs(10_000, 2_500), 7_500);
  assert.equal(computeRemainingMs(10_000, 10_000), 0);
  assert.equal(computeRemainingMs(10_000, 12_500), 0);

  assert.equal(computeElapsedMs(5_000, null, 20_000), 5_000);
  assert.equal(computeElapsedMs(5_000, 15_000, 18_250), 8_250);
  assert.equal(computeElapsedMs(0, 20_000, 19_000), 0);
});

test("formatTimerMmSs and formatStopwatchMmSsCc format durations accurately", () => {
  assert.equal(formatTimerMmSs(0), "00:00");
  assert.equal(formatTimerMmSs(1), "00:01");
  assert.equal(formatTimerMmSs(60_000), "01:00");
  assert.equal(formatTimerMmSs(25 * 60 * 1000), "25:00");
  assert.equal(formatTimerMmSs(25 * 60 * 1000 - 1500), "24:59");

  assert.equal(formatStopwatchMmSsCc(0), "00:00.00");
  assert.equal(formatStopwatchMmSsCc(12_340), "00:12.34");
  assert.equal(formatStopwatchMmSsCc(72_459), "01:12.45");
  assert.equal(formatStopwatchMmSs(72_459), "01:12");
});

test("buildMonthCalendarGrid aligns Monday-first weeks and handles leap years", () => {
  // Feb 2024 (leap year, 29 days; Feb 1, 2024 was Thursday -> 3 leading days: Mon 29, Tue 30, Wed 31)
  const feb2024 = buildMonthCalendarGrid(2024, 1, "2024-02-29");
  assert.equal(feb2024.length, 42);
  assert.equal(feb2024[0]?.isoDate, "2024-01-29");
  assert.equal(feb2024[0]?.inCurrentMonth, false);
  assert.equal(feb2024[3]?.isoDate, "2024-02-01");
  assert.equal(feb2024[3]?.inCurrentMonth, true);
  assert.equal(feb2024[31]?.isoDate, "2024-02-29");
  assert.equal(feb2024[31]?.inCurrentMonth, true);
  assert.equal(feb2024[31]?.isToday, true);
  assert.equal(feb2024[32]?.isoDate, "2024-03-01");
  assert.equal(feb2024[32]?.inCurrentMonth, false);

  // Feb 2026 (non-leap year, 28 days; Feb 1, 2026 was Sunday -> 6 leading days)
  const feb2026 = buildMonthCalendarGrid(2026, 1, "2026-02-14");
  assert.equal(feb2026.length, 42);
  assert.equal(feb2026[6]?.isoDate, "2026-02-01");
  assert.equal(feb2026[33]?.isoDate, "2026-02-28");
  assert.equal(feb2026[34]?.isoDate, "2026-03-01");

  // Year boundary: Jan 2026 leading days come from Dec 2025
  const jan2026 = buildMonthCalendarGrid(2026, 0, formatIsoDateLocal(2026, 0, 1));
  assert.equal(jan2026[0]?.isoDate, "2025-12-29");
  assert.equal(jan2026[3]?.isoDate, "2026-01-01");
  assert.equal(jan2026[3]?.isToday, true);
});
