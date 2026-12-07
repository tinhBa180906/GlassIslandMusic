import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic2, Music2, RotateCcw } from "lucide-react";
import { fetchLyrics, normalizeAppError } from "../../ipc";
import { usePlaybackStore } from "../../store";
import type { LyricsData } from "../../types";
import { getProviderTheme } from "../player/SourceBadge";
import {
  findActiveLyricIndex,
  interpolatePlaybackPositionMs,
} from "./lyricsSync";

const sessionLyricsCache = new Map<string, LyricsData>();

export function SyncedLyricsPanel() {
  const snapshot = usePlaybackStore((s) => s.snapshot);
  const control = usePlaybackStore((s) => s.control);

  const track = snapshot.current_track;
  const trackId = track?.track_id ?? null;
  const isPlaying = snapshot.status === "PLAYING";
  const theme = getProviderTheme(track?.provider ?? null);

  const [lyrics, setLyrics] = useState<LyricsData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const requestSeqRef = useRef(0);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const syncedPosRef = useRef<{
    baseMs: number;
    syncedAtMs: number;
    durationMs: number;
  }>({
    baseMs: snapshot.position_ms,
    syncedAtMs: performance.now(),
    durationMs: snapshot.duration_ms,
  });

  // Update interpolation anchor whenever a fresh playback snapshot arrives
  useEffect(() => {
    syncedPosRef.current = {
      baseMs: snapshot.position_ms,
      syncedAtMs: performance.now(),
      durationMs: snapshot.duration_ms,
    };
    if (lyrics?.synced && lyrics.lines.length > 0) {
      const nextIdx = findActiveLyricIndex(lyrics.lines, snapshot.position_ms);
      setActiveIndex((prev) => (prev === nextIdx ? prev : nextIdx));
    }
  }, [snapshot.position_ms, snapshot.duration_ms, lyrics]);

  const loadLyricsForTrack = useCallback(
    (id: string, bypassSessionCache = false) => {
      if (!bypassSessionCache) {
        const cached = sessionLyricsCache.get(id);
        if (cached) {
          setLyrics(cached);
          setErrorMsg(null);
          setIsLoading(false);
          setActiveIndex(
            cached.synced
              ? findActiveLyricIndex(
                  cached.lines,
                  syncedPosRef.current.baseMs,
                )
              : -1,
          );
          return;
        }
      }

      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      setIsLoading(true);
      setErrorMsg(null);

      fetchLyrics(id)
        .then((data) => {
          if (requestSeqRef.current !== seq) {
            return;
          }
          if (data.source !== "NONE") {
            sessionLyricsCache.set(id, data);
          }
          setLyrics(data);
          setActiveIndex(
            data.synced
              ? findActiveLyricIndex(data.lines, syncedPosRef.current.baseMs)
              : -1,
          );
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (requestSeqRef.current !== seq) {
            return;
          }
          setLyrics(null);
          setErrorMsg(normalizeAppError(err).message);
          setIsLoading(false);
        });
    },
    [],
  );

  useEffect(() => {
    if (!trackId) {
      requestSeqRef.current += 1;
      setLyrics(null);
      setErrorMsg(null);
      setIsLoading(false);
      setActiveIndex(-1);
      return;
    }
    loadLyricsForTrack(trackId, false);
  }, [trackId, loadLyricsForTrack]);

  // Lightweight 100ms interpolation interval — updates React state ONLY when activeIndex changes
  useEffect(() => {
    if (!isPlaying || !lyrics?.synced || lyrics.lines.length === 0) {
      return;
    }

    const lines = lyrics.lines;
    const intervalId = window.setInterval(() => {
      const anchor = syncedPosRef.current;
      const projectedMs = interpolatePlaybackPositionMs(
        anchor.baseMs,
        anchor.syncedAtMs,
        performance.now(),
        true,
        anchor.durationMs,
      );
      const nextIdx = findActiveLyricIndex(lines, projectedMs);
      setActiveIndex((prev) => (prev === nextIdx ? prev : nextIdx));
    }, 100);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [isPlaying, lyrics]);

  // Smoothly center the active lyric line (3-line focused Apple Music hierarchy)
  useEffect(() => {
    if (activeIndex < 0) {
      return;
    }
    const el = lineRefs.current[activeIndex];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeIndex]);

  if (!track) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 rounded-xl bg-black/20 px-4 text-center">
        <Mic2 className="h-5 w-5 text-slate-300/70" strokeWidth={1.6} />
        <p className="text-xs font-medium text-white/90">
          Play a track to view synced lyrics
        </p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 rounded-xl bg-black/20 text-xs text-slate-200/85">
        <Loader2 className="h-4 w-4 animate-spin text-sky-300" />
        <span>Fetching lyrics...</span>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 rounded-xl bg-black/20 px-4 text-center">
        <p className="text-xs font-medium text-rose-200">{errorMsg}</p>
        <button
          type="button"
          onClick={() => loadLyricsForTrack(track.track_id, true)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-white/25"
        >
          <RotateCcw className="h-3 w-3" />
          Retry
        </button>
      </div>
    );
  }

  if (lyrics?.source === "LRCLIB_INSTRUMENTAL") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 rounded-xl bg-black/20 px-4 text-center">
        <Music2 className="h-5 w-5 text-sky-300" strokeWidth={1.75} />
        <p className="text-xs font-semibold text-white/95">
          Instrumental track
        </p>
        <p className="text-[10px] text-slate-200/75">
          No vocals detected for {track.title}
        </p>
      </div>
    );
  }

  if (!lyrics || lyrics.lines.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 rounded-xl bg-black/20 px-4 text-center">
        <p className="text-xs font-medium text-white/90">
          No lyrics found for this track
        </p>
        <button
          type="button"
          onClick={() => loadLyricsForTrack(track.track_id, true)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-white/25"
        >
          <RotateCcw className="h-3 w-3" />
          Retry
        </button>
      </div>
    );
  }

  // Plain Lyrics Fallback (non-timestamped)
  if (!lyrics.synced) {
    return (
      <div className="flex h-full flex-col gap-1.5 overflow-hidden">
        <div className="flex items-center justify-between px-1">
          <span className="rounded-full bg-white/12 px-2 py-0.5 text-[9px] font-medium tracking-wide text-slate-200">
            Plain Lyrics
          </span>
          <span className="text-[9px] text-slate-300/70">LRCLIB</span>
        </div>
        <div className="flex flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2 text-center">
          {lyrics.lines.map((line, idx) => (
            <p
              key={`${idx}-${line.text.slice(0, 12)}`}
              className="whitespace-normal break-words text-xs leading-snug text-white/90"
            >
              {line.text}
            </p>
          ))}
        </div>
      </div>
    );
  }

  // Synced LRC View with 3-Line Apple Focus Hierarchy & Click-to-Seek (FR-D04)
  return (
    <div className="flex h-full flex-col overflow-y-auto px-2 py-8">
      <div className="flex flex-col items-center gap-2 text-center">
        {lyrics.lines.map((line, idx) => {
          const isActive = idx === activeIndex;
          const isNear = Math.abs(idx - activeIndex) === 1;
          return (
            <button
              key={`${line.time_ms}-${idx}`}
              ref={(el) => {
                lineRefs.current[idx] = el;
              }}
              type="button"
              onClick={() => void control("SEEK", { positionMs: line.time_ms })}
              style={
                isActive
                  ? { textShadow: `0 0 14px ${theme.dominantColor}B0` }
                  : undefined
              }
              className={`max-w-full cursor-pointer rounded-lg px-2 py-0.5 whitespace-normal break-words leading-snug transition-all duration-200 hover:bg-white/10 ${
                isActive
                  ? "scale-[1.03] text-[13.5px] font-semibold text-white"
                  : isNear
                    ? "text-xs font-medium text-white/55 hover:text-white/85"
                    : "text-[11px] text-white/35 hover:text-white/75"
              }`}
            >
              {line.text}
            </button>
          );
        })}
      </div>
    </div>
  );
}
