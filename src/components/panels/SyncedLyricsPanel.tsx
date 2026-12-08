import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic2, Music2, RotateCcw } from "lucide-react";
import { fetchLyricsByMetadata, normalizeAppError } from "../../ipc";
import { useMediaStore } from "../../store";
import type { LyricsData } from "../../types";
import { getSourceAccentColor } from "../../utils/mediaSyncLogic";
import {
  findActiveLyricIndex,
  interpolatePlaybackPositionMs,
} from "./lyricsSync";

const sessionLyricsCache = new Map<string, LyricsData>();

export function SyncedLyricsPanel() {
  const media = useMediaStore((s) => s.media);
  const seek = useMediaStore((s) => s.seek);

  const trackKey = media.track_key;
  const isPlaying = media.is_playing;
  const accentColor = getSourceAccentColor(media.source_name);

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
    baseMs: media.position_ms,
    syncedAtMs: performance.now(),
    durationMs: media.duration_ms,
  });

  useEffect(() => {
    syncedPosRef.current = {
      baseMs: media.position_ms,
      syncedAtMs: performance.now(),
      durationMs: media.duration_ms,
    };
    if (lyrics?.synced && lyrics.lines.length > 0) {
      const nextIdx = findActiveLyricIndex(lyrics.lines, media.position_ms);
      setActiveIndex((prev) => (prev === nextIdx ? prev : nextIdx));
    }
  }, [media.position_ms, media.duration_ms, lyrics]);

  const loadLyricsForTrack = useCallback(
    (
      key: string,
      title: string,
      artist: string,
      album: string,
      durationMs: number,
      bypassSessionCache = false,
    ) => {
      if (!bypassSessionCache) {
        const cached = sessionLyricsCache.get(key);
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

      fetchLyricsByMetadata({
        trackKey: key,
        title,
        artist,
        album,
        durationMs,
      })
        .then((data) => {
          if (requestSeqRef.current !== seq) {
            return;
          }
          if (data.source !== "NONE") {
            sessionLyricsCache.set(key, data);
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
    if (!trackKey || !media.title.trim()) {
      requestSeqRef.current += 1;
      setLyrics(null);
      setErrorMsg(null);
      setIsLoading(false);
      setActiveIndex(-1);
      return;
    }
    loadLyricsForTrack(
      trackKey,
      media.title,
      media.artist,
      media.album,
      media.duration_ms,
      false,
    );
  }, [
    trackKey,
    media.title,
    media.artist,
    media.album,
    media.duration_ms,
    loadLyricsForTrack,
  ]);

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

  useEffect(() => {
    if (activeIndex < 0) {
      return;
    }
    const el = lineRefs.current[activeIndex];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeIndex]);

  if (!media.has_session || !media.title.trim()) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 rounded-xl bg-black/20 px-4 text-center">
        <Mic2 className="h-5 w-5 text-slate-300/70" strokeWidth={1.6} />
        <p className="text-xs font-medium text-white/90">
          Play music in Spotify, YouTube Music, or any app to view live lyrics
        </p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 rounded-xl bg-black/20 text-xs text-slate-200/85">
        <Loader2 className="h-4 w-4 animate-spin text-sky-300" />
        <span>Fetching synced lyrics...</span>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 rounded-xl bg-black/20 px-4 text-center">
        <p className="text-xs font-medium text-rose-200">{errorMsg}</p>
        <button
          type="button"
          onClick={() =>
            loadLyricsForTrack(
              trackKey,
              media.title,
              media.artist,
              media.album,
              media.duration_ms,
              true,
            )
          }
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
          No vocals detected for {media.title}
        </p>
      </div>
    );
  }

  if (!lyrics || lyrics.lines.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 rounded-xl bg-black/20 px-4 text-center">
        <p className="text-xs font-medium text-white/90">
          No lyrics found for {media.title}
        </p>
        <button
          type="button"
          onClick={() =>
            loadLyricsForTrack(
              trackKey,
              media.title,
              media.artist,
              media.album,
              media.duration_ms,
              true,
            )
          }
          className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-white/25"
        >
          <RotateCcw className="h-3 w-3" />
          Retry
        </button>
      </div>
    );
  }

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

  return (
    <div className="flex h-full flex-col overflow-y-auto px-2 py-6">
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
              onClick={() => void seek(line.time_ms)}
              style={
                isActive
                  ? { textShadow: `0 0 14px ${accentColor}B0` }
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
