import type { LyricsData } from "../types";
import { invokeCommand } from "./client";

export async function fetchLyrics(trackId: string): Promise<LyricsData> {
  return invokeCommand<LyricsData, { track_id: string }>("lyrics_fetch", {
    track_id: trackId,
  });
}

export interface LyricsMetadataQuery {
  trackKey: string;
  title: string;
  artist: string;
  album?: string;
  durationMs: number;
}

export async function fetchLyricsByMetadata(
  query: LyricsMetadataQuery,
): Promise<LyricsData> {
  return invokeCommand<
    LyricsData,
    {
      track_key: string;
      title: string;
      artist: string;
      album: string | null;
      duration_ms: number;
    }
  >("lyrics_fetch_by_metadata", {
    track_key: query.trackKey,
    title: query.title,
    artist: query.artist,
    album: query.album?.trim() ? query.album.trim() : null,
    duration_ms: Math.max(0, Math.round(query.durationMs)),
  });
}
