/**
 * Pure YouTube / YouTube Music GSMTC metadata sanitizer, multi-candidate LRCLIB query builder,
 * and tolerant candidate scorer (`FEAT-3.8.0`).
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export interface SanitizedTrackMetadata {
  cleanTitle: string;
  cleanArtist: string;
  primaryArtist: string;
  cleanAlbum: string;
  splitForward: { track: string; artist: string } | null;
  splitSwapped: { track: string; artist: string } | null;
}

export interface LyricsLookupCandidate {
  kind: "exact" | "search";
  track: string;
  artist: string;
  album?: string;
  durationSec?: number;
  q?: string;
}

export interface LrclibSearchResult {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const GENERIC_BROWSER_ARTISTS = new Set([
  "youtube",
  "youtube music",
  "chrome",
  "google chrome",
  "edge",
  "microsoft edge",
  "brave",
  "firefox",
  "opera",
  "browser",
  "music",
  "unknown",
  "unknown artist",
]);

const CHANNEL_SUFFIX_PATTERNS: readonly RegExp[] = [
  /\s*[-–—]\s*topic$/i,
  /\s+official\s+channel$/i,
  /\s+official\s+music$/i,
  /\s+official$/i,
  /\s+vevo$/i,
  /(?<=\S)vevo$/i,
  /\s+records$/i,
  /\s+entertainment$/i,
  /\s+music$/i,
];

const SITE_SUFFIX_RE = /\s*[-–—|]\s*youtube(?:\s+music)?$/i;

const NOISE_TAG_RE =
  /\b(official|music\s*video|video|mv|m\/v|audio|lyric(?:s)?|visualizer|vietsub|engsub|karaoke|instrumental|live|acoustic|remix|version|remastered|remaster|hd|4k|uhd|hq|full|prod\.?|feat\.?|ft\.?|explicit|clean|topic|vevo|color\s*coded|performance|session|ost|mv\s*lyrics)\b/i;

const PIPE_NOISE_RE =
  /\b(official|mv|m\/v|video|audio|lyric|vietsub|engsub|prod|4k|hd|youtube|music|live|acoustic|visualizer|full|ost|topic|channel|records|entertainment)\b/i;

/**
 * Normalizes Vietnamese & Unicode diacritics (`đ/Đ -> d`, NFD strip combining marks)
 * and strips punctuation for robust token-overlap scoring.
 */
export function normalizeForComparison(input: string): string {
  return input
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripBracketedNoise(title: string): string {
  // Handle (), [], 【】, 「」
  const bracketPairs: readonly [RegExp, boolean][] = [
    [/\(([^()]*)\)/g, false],
    [/\[([^\[\]]*)\]/g, false],
    [/【([^【】]*)】/g, true],
    [/「([^「」]*)」/g, false],
  ];

  let current = title;
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [regex, stripIfShortNoise] of bracketPairs) {
      current = current.replace(regex, (full, inner: string) => {
        const trimmed = inner.trim();
        if (!trimmed) return " ";
        if (NOISE_TAG_RE.test(trimmed)) return " ";
        if (stripIfShortNoise && trimmed.length <= 24) return " ";
        return full;
      });
    }
  }
  return current.replace(/\s+/g, " ").trim();
}

function stripPipeMetadata(title: string): string {
  const pipeIdx = title.indexOf("|");
  if (pipeIdx <= 0) return title;
  const left = title.slice(0, pipeIdx).trim();
  const right = title.slice(pipeIdx + 1).trim();
  if (!left) return title;
  // Take left segment when right contains MV/prod/channel noise or secondary metadata
  if (PIPE_NOISE_RE.test(right) || left.length >= 4) {
    return left;
  }
  return title;
}

export function cleanArtistName(rawArtist: string): string {
  let artist = rawArtist.trim().replace(SITE_SUFFIX_RE, "").trim();
  if (!artist) return "";

  for (const suffixRe of CHANNEL_SUFFIX_PATTERNS) {
    const stripped = artist.replace(suffixRe, "").trim();
    // Never empty out an artist whose entire name was e.g. "Music"
    if (stripped.length >= 2) {
      artist = stripped;
    }
  }
  return artist.replace(/\s+/g, " ").trim();
}

export function extractPrimaryArtist(artist: string): string {
  const cleaned = cleanArtistName(artist);
  if (!cleaned) return "";
  const parts = cleaned.split(
    /\s*(?:,|&|•|×|\bx\b|\bfeat\.?|\bft\.?|\bvà\b|\bwith\b)\s*/i,
  );
  const first = (parts[0] ?? "").trim();
  return first.length >= 2 ? first : cleaned;
}

function isGenericOrChannelArtist(rawArtist: string, left: string, right: string): boolean {
  const normArtist = normalizeForComparison(cleanArtistName(rawArtist));
  if (!normArtist || GENERIC_BROWSER_ARTISTS.has(normArtist)) {
    return true;
  }
  const normLeft = normalizeForComparison(left);
  const normRight = normalizeForComparison(right);
  // If cleaned artist already matches left or right closely, splitting is still useful
  if (
    (normLeft && (normArtist.includes(normLeft) || normLeft.includes(normArtist))) ||
    (normRight && (normArtist.includes(normRight) || normRight.includes(normArtist)))
  ) {
    return true;
  }
  // Otherwise artist is likely an uploader/aggregator channel name
  return true;
}

/**
 * Sanitizes raw Windows GSMTC `(title, artist, album)` from Chrome, Edge, YouTube,
 * YouTube Music PWA, Spotify, SoundCloud, etc.
 */
export function sanitizeYouTubeTrackMetadata(
  rawTitle: string,
  rawArtist: string,
  rawAlbum = "",
): SanitizedTrackMetadata {
  let title = rawTitle.trim().replace(SITE_SUFFIX_RE, "").trim();
  title = stripPipeMetadata(title);
  title = stripBracketedNoise(title);
  // Remove trailing orphan feat./ft. outside brackets
  title = title.replace(/\s+(?:feat\.?|ft\.?)\s+[^-–—]+$/i, "").trim();
  title = title.replace(/\s+/g, " ").trim();

  const cleanedArtistRaw = cleanArtistName(rawArtist);
  const cleanArtist = GENERIC_BROWSER_ARTISTS.has(
    normalizeForComparison(cleanedArtistRaw),
  )
    ? ""
    : cleanedArtistRaw;
  const primaryArtist = extractPrimaryArtist(cleanArtist);
  const cleanAlbum = rawAlbum.trim().replace(SITE_SUFFIX_RE, "").trim();

  let splitForward: { track: string; artist: string } | null = null;
  let splitSwapped: { track: string; artist: string } | null = null;

  const sepMatch = title.match(/^(.+?)\s+(?:[-–—]|:)\s+(.+)$/);
  if (sepMatch) {
    const left = (sepMatch[1] ?? "").trim();
    const right = (sepMatch[2] ?? "").trim();
    if (left.length >= 2 && right.length >= 2 && isGenericOrChannelArtist(rawArtist, left, right)) {
      const leftPrimary = extractPrimaryArtist(left);
      const rightPrimary = extractPrimaryArtist(right);
      splitForward = { track: right, artist: leftPrimary || left };
      splitSwapped = { track: left, artist: rightPrimary || right };
    }
  }

  return {
    cleanTitle: title || rawTitle.trim(),
    cleanArtist,
    primaryArtist,
    cleanAlbum,
    splitForward,
    splitSwapped,
  };
}

/**
 * Produces an ordered, deduplicated list of up to 5 fast LRCLIB lookup stages.
 */
export function buildLyricsLookupCandidates(
  rawTitle: string,
  rawArtist: string,
  rawAlbum = "",
  durationSec = 0,
): LyricsLookupCandidate[] {
  const meta = sanitizeYouTubeTrackMetadata(rawTitle, rawArtist, rawAlbum);
  const safeDuration =
    Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : undefined;
  const out: LyricsLookupCandidate[] = [];
  const seen = new Set<string>();

  const pushUnique = (cand: LyricsLookupCandidate) => {
    if (out.length >= 5) return;
    const key =
      cand.kind === "search"
        ? `q:${normalizeForComparison(cand.q ?? "")}`
        : `e:${normalizeForComparison(cand.track)}|${normalizeForComparison(cand.artist)}`;
    if (!key || key === "q:" || key === "e:|" || seen.has(key)) return;
    seen.add(key);
    out.push(cand);
  };

  // Stage 1: Cleaned full title + full cleaned artist
  if (meta.cleanTitle && meta.cleanArtist) {
    pushUnique({
      kind: "exact",
      track: meta.cleanTitle,
      artist: meta.cleanArtist,
      album: meta.cleanAlbum || undefined,
      durationSec: safeDuration,
    });
  }

  // Stage 2: Cleaned full title + simplified primary artist (e.g. multi-artist YTM)
  if (
    meta.cleanTitle &&
    meta.primaryArtist &&
    normalizeForComparison(meta.primaryArtist) !== normalizeForComparison(meta.cleanArtist)
  ) {
    pushUnique({
      kind: "exact",
      track: meta.cleanTitle,
      artist: meta.primaryArtist,
      durationSec: safeDuration,
    });
  }

  // Stage 3: Split "Artist - Title" (standard YouTube MV format)
  if (meta.splitForward) {
    pushUnique({
      kind: "exact",
      track: meta.splitForward.track,
      artist: meta.splitForward.artist,
      durationSec: safeDuration,
    });
  }

  // Stage 4: Swapped "Title - Artist" (common Vietnamese / Asian YouTube uploads)
  if (meta.splitSwapped) {
    pushUnique({
      kind: "exact",
      track: meta.splitSwapped.track,
      artist: meta.splitSwapped.artist,
      durationSec: safeDuration,
    });
  }

  // Stage 5: Broad free-text search fallback
  const searchTrack = meta.splitForward?.track ?? meta.cleanTitle;
  const searchArtist = meta.primaryArtist || meta.splitForward?.artist || "";
  if (searchTrack && searchArtist) {
    pushUnique({
      kind: "search",
      track: searchTrack,
      artist: searchArtist,
      q: `${searchTrack} ${searchArtist}`.trim(),
      durationSec: safeDuration,
    });
  }
  if (meta.cleanTitle) {
    pushUnique({
      kind: "search",
      track: meta.cleanTitle,
      artist: meta.primaryArtist,
      q: meta.cleanTitle,
      durationSec: safeDuration,
    });
  }

  return out;
}

function tokenOverlapScore(a: string, b: string): number {
  const normA = normalizeForComparison(a);
  const normB = normalizeForComparison(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;
  if (normA.includes(normB) || normB.includes(normA)) return 0.82;

  const tokensA = new Set(normA.split(" ").filter((t) => t.length > 0));
  const tokensB = new Set(normB.split(" ").filter((t) => t.length > 0));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  return (2 * overlap) / (tokensA.size + tokensB.size);
}

/**
 * Scores LRCLIB `/api/search` results with strong preference for synced lyrics,
 * diacritic-normalized token overlap, and tolerant YouTube MV duration matching.
 */
export function pickBestLrclibCandidate(
  results: readonly LrclibSearchResult[],
  targetTrack: string,
  targetArtist: string,
  targetDurationSec = 0,
): LrclibSearchResult | null {
  if (results.length === 0) return null;

  const meta = sanitizeYouTubeTrackMetadata(targetTrack, targetArtist);
  const trackVariants = [
    meta.cleanTitle,
    meta.splitForward?.track ?? "",
    meta.splitSwapped?.track ?? "",
  ].filter((v) => v.length > 0);
  const artistVariants = [
    meta.cleanArtist,
    meta.primaryArtist,
    meta.splitForward?.artist ?? "",
    meta.splitSwapped?.artist ?? "",
  ].filter((v) => v.length > 0);

  let best: LrclibSearchResult | null = null;
  let bestScore = -Infinity;

  for (const item of results) {
    const hasSynced = Boolean(item.syncedLyrics && item.syncedLyrics.trim().length > 0);
    const hasPlain = Boolean(item.plainLyrics && item.plainLyrics.trim().length > 0);
    if (!hasSynced && !hasPlain && !item.instrumental) {
      continue;
    }

    const candTrack = item.trackName ?? "";
    const candArtist = item.artistName ?? "";

    let trackSim = 0;
    for (const tv of trackVariants) {
      trackSim = Math.max(trackSim, tokenOverlapScore(tv, candTrack));
    }

    let artistSim = 0;
    if (artistVariants.length > 0) {
      for (const av of artistVariants) {
        artistSim = Math.max(artistSim, tokenOverlapScore(av, candArtist));
      }
    } else {
      artistSim = 0.5;
    }

    // Reject completely unrelated results
    if (trackSim < 0.35 && artistSim < 0.5) {
      continue;
    }

    let score = trackSim * 55 + artistSim * 35;

    // Strongly prioritize synced lyrics over plain over instrumental
    if (hasSynced) {
      score += 30;
    } else if (hasPlain) {
      score += 14;
    } else if (item.instrumental) {
      score += 4;
    }

    // Tolerant duration scoring (ignores when targetDurationSec <= 0)
    if (
      Number.isFinite(targetDurationSec) &&
      targetDurationSec > 0 &&
      typeof item.duration === "number" &&
      Number.isFinite(item.duration) &&
      item.duration > 0
    ) {
      const delta = Math.abs(item.duration - targetDurationSec);
      if (delta <= 4) {
        score += 16;
      } else if (delta <= 25) {
        // Acceptable for YouTube MVs with intros/outros
        score += 6;
      } else if (delta <= 45) {
        score -= 8;
      } else {
        // Heavily penalize 1-hour loops or 15s shorts
        score -= 45;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return bestScore >= 25 ? best : null;
}
