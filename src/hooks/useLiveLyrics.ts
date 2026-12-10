import { useEffect, useRef, useState } from "react";
import { fetchLyricsByMetadata } from "../ipc";
import type { LyricsData, SyncedLyricLine } from "../types";
import {
  buildLyricsLookupCandidates,
  normalizeForComparison,
  pickBestLrclibCandidate,
  type LrclibSearchResult,
} from "../utils/lyricsQueryLogic";
import { getTriLineLyricWindow } from "../utils/mediaSyncLogic";
import {
  findActiveLyricIndex,
  interpolatePlaybackPositionMs,
} from "../components/panels/lyricsSync";

export interface LiveLyricsState {
  isLoading: boolean;
  hasLyrics: boolean;
  isSynced: boolean;
  isInstrumental: boolean;
  prev2Line: string | null;
  prevLine: string | null;
  activeLine: string | null;
  activeLineDurationMs: number | null;
  nextLine: string | null;
  next2Line: string | null;
  plainLines: string[];
}

export interface LiveLyricsInput {
  trackKey: string;
  title: string;
  artist: string;
  album: string;
  positionMs: number;
  durationMs: number;
  isPlaying: boolean;
  enabled: boolean;
}

const liveLyricsCache = new Map<string, LyricsData>();

const EMPTY_LYRICS_STATE: LiveLyricsState = {
  isLoading: false,
  hasLyrics: false,
  isSynced: false,
  isInstrumental: false,
  prev2Line: null,
  prevLine: null,
  activeLine: null,
  activeLineDurationMs: null,
  nextLine: null,
  next2Line: null,
  plainLines: [],
};

function parseLrcLinesClient(raw: string): SyncedLyricLine[] {
  const lines: SyncedLyricLine[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const tagRe = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const timestamps: number[] = [];
    let lastEnd = 0;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(trimmed)) !== null) {
      const mins = Number(m[1] ?? 0);
      const secs = Number(m[2] ?? 0);
      const fracStr = m[3] ?? "";
      const ms =
        fracStr.length === 1
          ? Number(fracStr) * 100
          : fracStr.length === 2
            ? Number(fracStr) * 10
            : fracStr.length >= 3
              ? Number(fracStr.slice(0, 3))
              : 0;
      if (secs < 60) {
        timestamps.push(mins * 60_000 + secs * 1000 + ms);
      }
      lastEnd = m.index + m[0].length;
    }
    const text = trimmed.slice(lastEnd).trim();
    if (!text || timestamps.length === 0) continue;
    for (const time_ms of timestamps) {
      lines.push({ time_ms, text });
    }
  }
  lines.sort((a, b) => a.time_ms - b.time_ms);
  return lines;
}

function searchResultToLyricsData(
  trackKey: string,
  result: LrclibSearchResult,
): LyricsData {
  const syncedRaw = result.syncedLyrics?.trim() ?? "";
  if (syncedRaw) {
    const parsed = parseLrcLinesClient(syncedRaw);
    if (parsed.length > 0) {
      return {
        track_id: trackKey,
        synced: true,
        lines: parsed,
        source: "LRCLIB",
      };
    }
  }
  if (result.instrumental) {
    return {
      track_id: trackKey,
      synced: false,
      lines: [],
      source: "LRCLIB_INSTRUMENTAL",
    };
  }
  const plainRaw = result.plainLyrics?.trim() ?? "";
  if (plainRaw) {
    const plainLines: SyncedLyricLine[] = plainRaw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .map((text) => ({ time_ms: 0, text }));
    if (plainLines.length > 0) {
      return {
        track_id: trackKey,
        synced: false,
        lines: plainLines,
        source: "LRCLIB",
      };
    }
  }
  return { track_id: trackKey, synced: false, lines: [], source: "NONE" };
}

async function queryLrclibSearchDirect(
  q: string,
  signal: AbortSignal,
): Promise<LrclibSearchResult[]> {
  const url = `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`;
  const resp = await fetch(url, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) return [];
  const data: unknown = await resp.json();
  return Array.isArray(data) ? (data as LrclibSearchResult[]) : [];
}

/**
 * Lightweight live synced/plain lyrics hook synced directly to universal Windows GSMTC tracks
 * with YouTube / YouTube Music multi-candidate sanitization & tolerant duration scoring (`FEAT-3.8.0`).
 */
export function useLiveLyrics({
  trackKey,
  title,
  artist,
  album,
  positionMs,
  durationMs,
  isPlaying,
  enabled,
}: LiveLyricsInput): LiveLyricsState {
  const [lyrics, setLyrics] = useState<LyricsData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const requestSeqRef = useRef(0);
  const anchorRef = useRef({
    baseMs: positionMs,
    syncedAtMs: performance.now(),
    durationMs,
  });

  useEffect(() => {
    anchorRef.current = {
      baseMs: positionMs,
      syncedAtMs: performance.now(),
      durationMs,
    };
    if (lyrics?.synced && lyrics.lines.length > 0) {
      const idx = findActiveLyricIndex(lyrics.lines, positionMs);
      setActiveIndex((prev) => (prev === idx ? prev : idx));
    }
  }, [positionMs, durationMs, lyrics]);

  const cacheKey = `${normalizeForComparison(title)}|${normalizeForComparison(artist)}`;

  useEffect(() => {
    if (!enabled || !title.trim()) {
      requestSeqRef.current += 1;
      setLyrics(null);
      setIsLoading(false);
      setActiveIndex(-1);
      return;
    }

    const effectiveTrackKey = trackKey || cacheKey;
    const cached = liveLyricsCache.get(cacheKey);
    if (cached) {
      setLyrics(cached);
      setIsLoading(false);
      setActiveIndex(
        cached.synced
          ? findActiveLyricIndex(cached.lines, anchorRef.current.baseMs)
          : 0,
      );
      return;
    }

    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    const controller = new AbortController();
    setIsLoading(true);
    setLyrics(null);
    setActiveIndex(-1);

    const runCascade = async (): Promise<LyricsData> => {
      const durationSec = durationMs > 0 ? durationMs / 1000 : 0;
      const candidates = buildLyricsLookupCandidates(
        title,
        artist,
        album,
        durationSec,
      );

      let bestPlainFallback: LyricsData | null = null;

      // Stage 1..4: Try exact/cleaned candidates via Rust LRCLIB IPC (fast, cached, CORS-free)
      for (const cand of candidates) {
        if (controller.signal.aborted) {
          return { track_id: effectiveTrackKey, synced: false, lines: [], source: "NONE" };
        }
        if (cand.kind === "exact") {
          try {
            const data = await fetchLyricsByMetadata({
              trackKey: effectiveTrackKey,
              title: cand.track,
              artist: cand.artist,
              album: cand.album ?? "",
              durationMs,
            });
            if (data.source !== "NONE") {
              if (data.synced || data.source === "LRCLIB_INSTRUMENTAL") {
                return data;
              }
              if (!bestPlainFallback && data.lines.length > 0) {
                bestPlainFallback = data;
              }
            }
          } catch {
            // Continue cascade
          }
        }
      }

      // Stage 5: Broad LRCLIB `/api/search?q=...` scored with tolerant YouTube MV matcher
      for (const cand of candidates) {
        if (controller.signal.aborted) break;
        if (cand.kind === "search" && cand.q) {
          try {
            const results = await queryLrclibSearchDirect(cand.q, controller.signal);
            const picked = pickBestLrclibCandidate(
              results,
              title,
              artist,
              durationSec,
            );
            if (picked) {
              const converted = searchResultToLyricsData(effectiveTrackKey, picked);
              if (converted.source !== "NONE") {
                if (converted.synced || converted.source === "LRCLIB_INSTRUMENTAL") {
                  return converted;
                }
                if (!bestPlainFallback && converted.lines.length > 0) {
                  bestPlainFallback = converted;
                }
              }
            }
          } catch {
            // Ignore aborted or transient network errors
          }
        }
      }

      return (
        bestPlainFallback ?? {
          track_id: effectiveTrackKey,
          synced: false,
          lines: [],
          source: "NONE",
        }
      );
    };

    void runCascade()
      .then((data) => {
        if (requestSeqRef.current !== seq || controller.signal.aborted) {
          return;
        }
        liveLyricsCache.set(cacheKey, data);
        setLyrics(data);
        setActiveIndex(
          data.synced
            ? findActiveLyricIndex(data.lines, anchorRef.current.baseMs)
            : 0,
        );
        setIsLoading(false);
      })
      .catch(() => {
        if (requestSeqRef.current !== seq || controller.signal.aborted) {
          return;
        }
        setLyrics(null);
        setIsLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [enabled, trackKey, cacheKey, title, artist, album, durationMs]);

  useEffect(() => {
    if (!enabled || !isPlaying || !lyrics?.synced || lyrics.lines.length === 0) {
      return;
    }

    const lines = lyrics.lines;
    const intervalId = window.setInterval(() => {
      const anchor = anchorRef.current;
      const projected = interpolatePlaybackPositionMs(
        anchor.baseMs,
        anchor.syncedAtMs,
        performance.now(),
        true,
        anchor.durationMs,
      );
      const nextIdx = findActiveLyricIndex(lines, projected);
      setActiveIndex((prev) => (prev === nextIdx ? prev : nextIdx));
    }, 100);

    return () => window.clearInterval(intervalId);
  }, [enabled, lyrics, isPlaying]);

  if (!enabled || !title.trim()) {
    return EMPTY_LYRICS_STATE;
  }

  if (isLoading) {
    return { ...EMPTY_LYRICS_STATE, isLoading: true };
  }

  if (!lyrics || lyrics.source === "NONE") {
    return EMPTY_LYRICS_STATE;
  }

  if (lyrics.source === "LRCLIB_INSTRUMENTAL") {
    return {
      ...EMPTY_LYRICS_STATE,
      hasLyrics: true,
      isInstrumental: true,
      activeLine: "♪ Instrumental ♪",
    };
  }

  if (lyrics.lines.length > 0) {
    if (!lyrics.synced) {
      return {
        ...EMPTY_LYRICS_STATE,
        hasLyrics: true,
        isSynced: false,
        activeLine: lyrics.lines[0]?.text ?? null,
        plainLines: lyrics.lines.map((l) => l.text),
      };
    }

    const idx = activeIndex >= 0 ? activeIndex : 0;
    const tri = getTriLineLyricWindow(lyrics.lines, idx);
    const prev2Line = idx - 2 >= 0 ? (lyrics.lines[idx - 2]?.text ?? null) : null;
    const next2Line =
      idx + 2 < lyrics.lines.length
        ? (lyrics.lines[idx + 2]?.text ?? null)
        : null;
    return {
      isLoading: false,
      hasLyrics: true,
      isSynced: true,
      isInstrumental: false,
      prev2Line,
      prevLine: tri.prev,
      activeLine: tri.active,
      activeLineDurationMs: tri.activeDurationMs,
      nextLine: tri.next,
      next2Line,
      plainLines: lyrics.lines.map((l) => l.text),
    };
  }

  return EMPTY_LYRICS_STATE;
}
