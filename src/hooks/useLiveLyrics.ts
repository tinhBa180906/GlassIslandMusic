import { useEffect, useRef, useState } from "react";
import { fetchLyricsByMetadata } from "../ipc";
import type { LyricsData } from "../types";
import { getTriLineLyricWindow } from "../utils/mediaSyncLogic";
import {
  findActiveLyricIndex,
  interpolatePlaybackPositionMs,
} from "../components/panels/lyricsSync";

export interface LiveLyricsState {
  isLoading: boolean;
  hasLyrics: boolean;
  isInstrumental: boolean;
  prev2Line: string | null;
  prevLine: string | null;
  activeLine: string | null;
  activeLineDurationMs: number | null;
  nextLine: string | null;
  next2Line: string | null;
  retry: () => void;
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

/**
 * Lightweight live synced lyrics hook synced directly to universal Windows GSMTC tracks
 * via LRCLIB (`lyrics_fetch_by_metadata`).
 * - Updates React state ONLY when the active lyric line index actually changes.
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
  const [retryNonce, setRetryNonce] = useState(0);

  const retry = () => {
    if (trackKey) {
      liveLyricsCache.delete(trackKey);
    }
    setRetryNonce((n) => n + 1);
  };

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

  useEffect(() => {
    if (!enabled || !trackKey || !title.trim()) {
      requestSeqRef.current += 1;
      setLyrics(null);
      setIsLoading(false);
      setActiveIndex(-1);
      return;
    }

    const cached = liveLyricsCache.get(trackKey);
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
    setIsLoading(true);
    setLyrics(null);
    setActiveIndex(-1);

    fetchLyricsByMetadata({
      trackKey,
      title,
      artist,
      album,
      durationMs,
    })
      .then((data) => {
        if (requestSeqRef.current !== seq) {
          return;
        }
        liveLyricsCache.set(trackKey, data);
        setLyrics(data);
        setActiveIndex(
          data.synced
            ? findActiveLyricIndex(data.lines, anchorRef.current.baseMs)
            : 0,
        );
        setIsLoading(false);
      })
      .catch(() => {
        if (requestSeqRef.current !== seq) {
          return;
        }
        setLyrics(null);
        setIsLoading(false);
      });
  }, [enabled, trackKey, title, artist, album, durationMs, retryNonce]);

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

  if (!enabled || !trackKey) {
    return {
      isLoading: false,
      hasLyrics: false,
      isInstrumental: false,
      prev2Line: null,
      prevLine: null,
      activeLine: null,
      activeLineDurationMs: null,
      nextLine: null,
      next2Line: null,
      retry,
    };
  }

  if (isLoading) {
    return {
      isLoading: true,
      hasLyrics: false,
      isInstrumental: false,
      prev2Line: null,
      prevLine: null,
      activeLine: null,
      activeLineDurationMs: null,
      nextLine: null,
      next2Line: null,
      retry,
    };
  }

  if (!lyrics || lyrics.source === "NONE") {
    return {
      isLoading: false,
      hasLyrics: false,
      isInstrumental: false,
      prev2Line: null,
      prevLine: null,
      activeLine: null,
      activeLineDurationMs: null,
      nextLine: null,
      next2Line: null,
      retry,
    };
  }

  if (lyrics.source === "LRCLIB_INSTRUMENTAL") {
    return {
      isLoading: false,
      hasLyrics: true,
      isInstrumental: true,
      prev2Line: null,
      prevLine: null,
      activeLine: "♪ Instrumental ♪",
      activeLineDurationMs: null,
      nextLine: null,
      next2Line: null,
      retry,
    };
  }

  if (lyrics.lines.length > 0) {
    const idx = lyrics.synced && activeIndex >= 0 ? activeIndex : 0;
    const tri = getTriLineLyricWindow(lyrics.lines, idx);
    const prev2Line = idx - 2 >= 0 ? (lyrics.lines[idx - 2]?.text ?? null) : null;
    const next2Line =
      idx + 2 < lyrics.lines.length
        ? (lyrics.lines[idx + 2]?.text ?? null)
        : null;
    return {
      isLoading: false,
      hasLyrics: true,
      isInstrumental: false,
      prev2Line,
      prevLine: tri.prev,
      activeLine: tri.active,
      activeLineDurationMs: lyrics.synced ? tri.activeDurationMs : null,
      nextLine: tri.next,
      next2Line,
      retry,
    };
  }

  return {
    isLoading: false,
    hasLyrics: false,
    isInstrumental: false,
    prev2Line: null,
    prevLine: null,
    activeLine: null,
    activeLineDurationMs: null,
    nextLine: null,
    next2Line: null,
    retry,
  };
}
