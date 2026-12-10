import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLyricsLookupCandidates,
  pickBestLrclibCandidate,
  sanitizeYouTubeTrackMetadata,
  type LrclibSearchResult,
} from "./lyricsQueryLogic.ts";

test("sanitizeYouTubeTrackMetadata cleans YouTube MV noise and splits Artist - Title cleanly", () => {
  const meta = sanitizeYouTubeTrackMetadata(
    "Sơn Tùng M-TP - Chúng Ta Của Tương Lai (Official Music Video) [4K]",
    "Sơn Tùng M-TP Official",
  );
  assert.equal(meta.cleanTitle, "Sơn Tùng M-TP - Chúng Ta Của Tương Lai");
  assert.equal(meta.cleanArtist, "Sơn Tùng M-TP");
  assert.deepEqual(meta.splitForward, {
    track: "Chúng Ta Của Tương Lai",
    artist: "Sơn Tùng M-TP",
  });
});

test("buildLyricsLookupCandidates handles Vietnamese reversed Song - Artist YouTube uploads", () => {
  const candidates = buildLyricsLookupCandidates(
    "U Mê - Rapital, RPT Duke, RPT JasonDilla (Official MV) [Lyrics]",
    "YouTube",
    "",
    215,
  );
  // Should include both forward and swapped split candidates with primary artist extracted
  assert.ok(
    candidates.some(
      (c) =>
        c.kind === "exact" &&
        c.track === "U Mê" &&
        c.artist === "Rapital",
    ),
  );
  assert.ok(candidates.length <= 5);
});

test("sanitizeYouTubeTrackMetadata strips YouTube Music '- Topic' suffix and extracts primary artist", () => {
  const topic = sanitizeYouTubeTrackMetadata("Midnight City", "M83 - Topic");
  assert.equal(topic.cleanTitle, "Midnight City");
  assert.equal(topic.cleanArtist, "M83");
  assert.equal(topic.primaryArtist, "M83");

  const multi = sanitizeYouTubeTrackMetadata(
    "Chạy Ngay Đi | Official MV",
    "Rapital, RPT Duke, RPT JasonDilla, RPT Orijinn",
  );
  assert.equal(multi.cleanTitle, "Chạy Ngay Đi");
  assert.equal(multi.primaryArtist, "Rapital");

  const cands = buildLyricsLookupCandidates(
    "Chạy Ngay Đi | Official MV",
    "Rapital, RPT Duke, RPT JasonDilla",
    "",
    0,
  );
  assert.ok(
    cands.some((c) => c.kind === "exact" && c.artist === "Rapital"),
  );
});

test("pickBestLrclibCandidate applies tolerant YouTube MV duration scoring and prioritizes synced lyrics", () => {
  const results: LrclibSearchResult[] = [
    {
      id: 1,
      trackName: "Chúng Ta Của Tương Lai",
      artistName: "Sơn Tùng M-TP",
      duration: 249, // 18s shorter than YouTube MV (267s)
      syncedLyrics: "[00:12.00] Liệu mai sau phai phôi pha không",
      plainLyrics: "Liệu mai sau phai phôi pha không",
    },
    {
      id: 2,
      trackName: "Chúng Ta Của Tương Lai (1 Hour Loop)",
      artistName: "Sơn Tùng M-TP",
      duration: 3600,
      plainLyrics: "Liệu mai sau...",
    },
    {
      id: 3,
      trackName: "Chúng Ta Của Tương Lai",
      artistName: "Sơn Tùng M-TP",
      duration: 266,
      plainLyrics: "Unsynced plain lyrics only",
    },
  ];

  // Even though MV is 18s longer (267s vs 249s), synced studio track #1 wins over unsynced #3 and 1-hour loop #2
  const winner = pickBestLrclibCandidate(
    results,
    "Sơn Tùng M-TP - Chúng Ta Của Tương Lai (Official Music Video)",
    "Sơn Tùng M-TP Official",
    267,
  );
  assert.equal(winner?.id, 1);

  // When targetDurationSec is 0 (missing from browser GSMTC), duration is ignored cleanly
  const noDurWinner = pickBestLrclibCandidate(
    results,
    "Chúng Ta Của Tương Lai",
    "Sơn Tùng M-TP",
    0,
  );
  assert.equal(noDurWinner?.id, 1);
});
