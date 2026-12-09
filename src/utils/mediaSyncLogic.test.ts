import assert from "node:assert/strict";
import test from "node:test";
import {
  DOCK_TABS,
  computeMediaTrackKey,
  computeVinylProgressRingMetrics,
  getSourceAccentColor,
  getTriLineLyricWindow,
  getVisibleDockTabs,
  hasTrackChanged,
  mergeMediaStatePreservingArtwork,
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

test("mergeMediaStatePreservingArtwork preserves valid artwork on same-track partial updates and clears on track change or source close", () => {
  const prev: {
    has_active_session: boolean;
    track_key: string;
    title: string;
    artwork_data_url: string | null;
  } = {
    has_active_session: true,
    track_key: "blinding lights|the weeknd|after hours",
    title: "Blinding Lights",
    artwork_data_url: "data:image/jpeg;base64,VALID_ART",
  };

  // Same active track with null/empty artwork preserves previous valid artwork
  const partialSameTrack = mergeMediaStatePreservingArtwork(prev, {
    has_active_session: true,
    track_key: "blinding lights|the weeknd|after hours",
    title: "Blinding Lights",
    artwork_data_url: null,
  });
  assert.equal(
    partialSameTrack.artwork_data_url,
    "data:image/jpeg;base64,VALID_ART",
  );

  // Source closed (`has_active_session === false`) strictly CLEARS artwork & track metadata
  const sourceClosed = mergeMediaStatePreservingArtwork(prev, {
    has_active_session: false,
    track_key: "",
    title: "",
    artwork_data_url: null,
  });
  assert.equal(sourceClosed.has_active_session, false);
  assert.equal(sourceClosed.title, "");
  assert.equal(sourceClosed.artwork_data_url, null);

  // Even if a closed event carries a same track_key, `has_active_session === false` still clears artwork
  const closedWithStaleKey = mergeMediaStatePreservingArtwork(prev, {
    has_active_session: false,
    track_key: "blinding lights|the weeknd|after hours",
    title: "Blinding Lights",
    artwork_data_url: "data:image/jpeg;base64,STALE_ART",
  });
  assert.equal(closedWithStaleKey.artwork_data_url, null);

  // Same track with fresh artwork replaces cleanly
  const refreshedSameTrack = mergeMediaStatePreservingArtwork(prev, {
    has_active_session: true,
    track_key: "blinding lights|the weeknd|after hours",
    title: "Blinding Lights",
    artwork_data_url: "data:image/png;base64,FRESH_ART",
  });
  assert.equal(
    refreshedSameTrack.artwork_data_url,
    "data:image/png;base64,FRESH_ART",
  );

  // Track change with null artwork clears stale artwork cleanly
  const nextTrackNoArt = mergeMediaStatePreservingArtwork(prev, {
    has_active_session: true,
    track_key: "starboy|the weeknd|starboy",
    title: "Starboy",
    artwork_data_url: null,
  });
  assert.equal(nextTrackNoArt.artwork_data_url, null);

  // Track change with new artwork applies new artwork
  const nextTrackWithArt = mergeMediaStatePreservingArtwork(prev, {
    has_active_session: true,
    track_key: "starboy|the weeknd|starboy",
    title: "Starboy",
    artwork_data_url: "data:image/webp;base64,STARBOY_ART",
  });
  assert.equal(
    nextTrackWithArt.artwork_data_url,
    "data:image/webp;base64,STARBOY_ART",
  );
});

test("computeVinylProgressRingMetrics calculates exact 0%, 50%, 100% arcs and clamps invalid inputs safely", () => {
  const r = 12.5;
  const c = 2 * Math.PI * r;

  const start = computeVinylProgressRingMetrics(0, 200_000, r);
  assert.equal(start.hasDuration, true);
  assert.equal(start.progress, 0);
  assert.ok(Math.abs(start.strokeDashoffset - c) < 1e-6);

  const half = computeVinylProgressRingMetrics(100_000, 200_000, r);
  assert.equal(half.hasDuration, true);
  assert.equal(half.progress, 0.5);
  assert.ok(Math.abs(half.strokeDashoffset - c * 0.5) < 1e-6);

  const end = computeVinylProgressRingMetrics(200_000, 200_000, r);
  assert.equal(end.hasDuration, true);
  assert.equal(end.progress, 1);
  assert.ok(Math.abs(end.strokeDashoffset) < 1e-6);

  // Over-range and negative positions clamp cleanly
  const over = computeVinylProgressRingMetrics(350_000, 200_000, r);
  assert.equal(over.progress, 1);
  assert.ok(Math.abs(over.strokeDashoffset) < 1e-6);

  const negative = computeVinylProgressRingMetrics(-5_000, 200_000, r);
  assert.equal(negative.progress, 0);
  assert.ok(Math.abs(negative.strokeDashoffset - c) < 1e-6);

  // NaN position and zero/negative duration (live streams) never emit NaN
  const nanPos = computeVinylProgressRingMetrics(Number.NaN, 200_000, r);
  assert.equal(nanPos.progress, 0);
  assert.ok(Number.isFinite(nanPos.strokeDashoffset));

  const liveStream = computeVinylProgressRingMetrics(45_000, 0, r);
  assert.equal(liveStream.hasDuration, false);
  assert.equal(liveStream.progress, 0);
  assert.ok(Math.abs(liveStream.strokeDashoffset - c) < 1e-6);
});
