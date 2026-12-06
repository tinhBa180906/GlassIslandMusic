import type { LyricsData } from "../types";
import { invokeCommand } from "./client";

export async function fetchLyrics(trackId: string): Promise<LyricsData> {
  return invokeCommand<LyricsData, { track_id: string }>("lyrics_fetch", {
    track_id: trackId,
  });
}
