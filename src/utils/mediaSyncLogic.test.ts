import assert from "node:assert/strict";
import test from "node:test";
import {
  DOCK_TABS,
  computeMediaTrackKey,
  getSourceAccentColor,
  getTriLineLyricWindow,
  getVisibleDockTabs,
  hasTrackChanged,
} from "./mediaSyncLogic.ts";

test("getTriLineLyricWindow slices previous, active, next lines and duration cleanly", () => {
  const lines = [
    { time_ms: 1000, text: "First line" },
    { time_ms: 4500, text: "Second line" },
    { time_ms: 9000, text: "Third line" },
  ];

  const first = getTriLineLyricWindow(lines, 0);
  assert.equal(first.prev, null);
  assert.equal(first.active, "First line");
  assert.equal(first.next, "Second line");
  assert.equal(first.activeDurationMs, 3500);

  const mid = getTriLineLyricWindow(lines, 1);
  assert.equal(mid.prev, "First line");
  assert.equal(mid.active, "Second line");
  assert.equal(mid.next, "Third line");
  assert.equal(mid.activeDurationMs, 4500);

  const last = getTriLineLyricWindow(lines, 2);
  assert.equal(last.prev, "Second line");
  assert.equal(last.active, "Third line");
  assert.equal(last.next, null);
  assert.equal(last.activeDurationMs, null);

  const empty = getTriLineLyricWindow([], 0);
  assert.equal(empty.active, null);
});

test("computeMediaTrackKey and hasTrackChanged detect track switches cleanly", () => {
  const k1 = computeMediaTrackKey("Blinding Lights", "The Weeknd", "After Hours");
  const k2 = computeMediaTrackKey("  blinding lights ", "the weeknd", "after hours");
  const k3 = computeMediaTrackKey("Starboy", "The Weeknd", "Starboy");

  assert.equal(k1, k2);
  assert.equal(hasTrackChanged(k1, k2), false);
  assert.equal(hasTrackChanged(k1, k3), true);
  assert.equal(computeMediaTrackKey("", ""), "");
});

test("DOCK_TABS excludes removed SEARCH and QUEUE tabs and keeps expected order", () => {
  const ids = DOCK_TABS.map((t) => t.id as string);
  assert.equal(ids.includes("SEARCH"), false);
  assert.equal(ids.includes("QUEUE"), false);
  assert.equal(ids[0], "MUSIC");
  assert.equal(ids[1], "LYRICS");
  assert.equal(ids[2], "APPS");
  assert.equal(ids[3], "SYSTEM");
  assert.equal(ids[ids.length - 1], "CONTROLS");
  assert.equal(DOCK_TABS.length, 14);
  assert.equal(getSourceAccentColor("Spotify"), "#1DB954");
  assert.equal(getSourceAccentColor("YouTube Music"), "#FF3B5C");
});

test("getVisibleDockTabs filters hidden tabs while keeping MUSIC locked visible", () => {
  const visible = getVisibleDockTabs(["MUSIC", "WEATHER", "SHELF"]);
  const ids = visible.map((t) => t.id);
  assert.equal(ids.includes("MUSIC"), true);
  assert.equal(ids.includes("WEATHER"), false);
  assert.equal(ids.includes("SHELF"), false);
  assert.equal(visible.length, DOCK_TABS.length - 2);
});
