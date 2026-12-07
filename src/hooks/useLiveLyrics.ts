import { useEffect, useRef, useState } from "react";
import { fetchLyrics } from "../ipc";
import type { LyricsData, PlaybackStatus } from "../types";
import {
  findActiveLyricIndex,
  interpolatePlaybackPositionMs,
} from "../components/panels/lyricsSync";

export interface LiveLyricsState {
  isLoading: boolean;
  hasLyrics: boolean;
  isInstrumental: boolean;
  prevLine: string | null;
  activeLine: string | null;
  activeLineDurationMs: number | null;
  nextLine: string | null;
}

const liveLyricsCache = new Map<string, LyricsData>();

/**
 * Lightweight live synced lyrics hook for Compact Ticker & Wide Horizontal Split-Lyrics views.
 * - Fetches only when `enabled && trackId` is set (zero wasted network calls when disabled).
 * - Updates React state ONLY when the active lyric line index actually changes.
 */
export function useLiveLyrics(
  trackId: string | null,
  positionMs: number,
  durationMs: number,
  status: PlaybackStatus,
  enabled: boolean,
): LiveLyricsState {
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

  useEffect(() => {
    if (!enabled || !trackId) {
      return;
    }

    const cached = liveLyricsCache.get(trackId);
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

    fetchLyrics(trackId)
      .then((data) => {
        if (requestSeqRef.current !== seq) {
          return;
        }
        if (data.source !== "NONE") {
          liveLyricsCache.set(trackId, data);
        }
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
  }, [enabled, trackId]);

  useEffect(() => {
    if (
      !enabled ||
      status !== "PLAYING" ||
      !lyrics?.synced ||
      lyrics.lines.length === 0
    ) {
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
  }, [enabled, lyrics, status]);

  if (!enabled || !trackId) {
    return {
      isLoading: false,
      hasLyrics: false,
      isInstrumental: false,
      prevLine: null,
      activeLine: null,
      activeLineDurationMs: null,
      nextLine: null,
    };
  }

  if (isLoading) {
    return {
      isLoading: true,
      hasLyrics: false,
      isInstrumental: false,
      prevLine: null,
      activeLine: null,
      activeLineDurationMs: null,
      nextLine: null,
    };
  }

  if (!lyrics || lyrics.source === "NONE") {
    return {
      isLoading: false,
      hasLyrics: false,
      isInstrumental: false,
      prevLine: null,
      activeLine: null,
      activeLineDurationMs: null,
      nextLine: null,
    };
  }

  if (lyrics.source === "LRCLIB_INSTRUMENTAL") {
    return {
      isLoading: false,
      hasLyrics: true,
      isInstrumental: true,
      prevLine: null,
      activeLine: "♪ Instrumental ♪",
      activeLineDurationMs: null,
      nextLine: null,
    };
  }

  if (lyrics.lines.length > 0) {
    const idx = lyrics.synced && activeIndex >= 0 ? activeIndex : 0;
    const cur = lyrics.lines[idx];
    const nxt = idx + 1 < lyrics.lines.length ? lyrics.lines[idx + 1] : null;
    const activeLineDurationMs =
      lyrics.synced && cur && nxt && nxt.time_ms > cur.time_ms
        ? nxt.time_ms - cur.time_ms
        : null;
    return {
      isLoading: false,
      hasLyrics: true,
      isInstrumental: false,
      prevLine: idx > 0 ? (lyrics.lines[idx - 1]?.text ?? null) : null,
      activeLine: cur?.text ?? null,
      activeLineDurationMs,
      nextLine: nxt?.text ?? null,
    };
  }

  return {
    isLoading: false,
    hasLyrics: false,
    isInstrumental: false,
    prevLine: null,
    activeLine: null,
    activeLineDurationMs: null,
    nextLine: null,
  };
}
