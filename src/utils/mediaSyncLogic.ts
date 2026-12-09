/**
 * Pure universal media sync & Bottom Dock navigation logic.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export type DockTabId =
  | "MUSIC"
  | "LYRICS"
  | "APPS"
  | "SYSTEM"
  | "WEATHER"
  | "TODO"
  | "CALENDAR"
  | "TIMER"
  | "CLIPBOARD"
  | "NOTES"
  | "TEXT_TOOLS"
  | "CAPTURE"
  | "SHELF"
  | "CONTROLS";

export interface DockTabSpec {
  id: DockTabId;
  label: string;
  title: string;
}

/**
 * Ordered Bottom Icon Dock navigation tabs (Search & Queue intentionally removed).
 */
export const DOCK_TABS: readonly DockTabSpec[] = [
  { id: "MUSIC", label: "Music", title: "Now Playing" },
  { id: "LYRICS", label: "Lyrics", title: "Synced Lyrics" },
  { id: "APPS", label: "Apps", title: "Quick Apps (Alt+Space)" },
  { id: "SYSTEM", label: "PC Info", title: "PC System Telemetry" },
  { id: "WEATHER", label: "Weather", title: "Live Weather" },
  { id: "TODO", label: "Todo", title: "Todo List" },
  { id: "CALENDAR", label: "Calendar", title: "Mini Calendar" },
  { id: "TIMER", label: "Timer", title: "Timer & Stopwatch" },
  { id: "CLIPBOARD", label: "Clipboard", title: "Clipboard History" },
  { id: "NOTES", label: "Notes", title: "Quick Notes & Reminders" },
  { id: "TEXT_TOOLS", label: "Text", title: "1-Click Text Tools" },
  { id: "CAPTURE", label: "Capture", title: "Screen Capture & Eyedropper" },
  { id: "SHELF", label: "Shelf", title: "File Shelf" },
  { id: "CONTROLS", label: "Controls", title: "System Control Center" },
];

export interface LyricLineLike {
  time_ms: number;
  text: string;
}

export interface TriLineLyricWindow {
  prev: string | null;
  active: string | null;
  next: string | null;
  activeDurationMs: number | null;
}

/**
 * Extracts the focused 3-line lyric window (dimmed previous, bold active, dimmed next)
 * plus the duration until the next timestamped line.
 */
export function getTriLineLyricWindow(
  lines: readonly LyricLineLike[],
  activeIndex: number,
): TriLineLyricWindow {
  if (lines.length === 0) {
    return { prev: null, active: null, next: null, activeDurationMs: null };
  }
  const safeIdx = Math.max(0, Math.min(lines.length - 1, Math.floor(activeIndex)));
  const cur = lines[safeIdx];
  const prev = safeIdx > 0 ? (lines[safeIdx - 1]?.text ?? null) : null;
  const nxtLine = safeIdx + 1 < lines.length ? lines[safeIdx + 1] : null;
  const activeDurationMs =
    cur && nxtLine && nxtLine.time_ms > cur.time_ms
      ? nxtLine.time_ms - cur.time_ms
      : null;

  return {
    prev,
    active: cur?.text ?? null,
    next: nxtLine?.text ?? null,
    activeDurationMs,
  };
}

/**
 * Computes a normalized canonical track key for caching artwork & triggering LRCLIB fetches.
 */
export function computeMediaTrackKey(
  title: string,
  artist: string,
  album = "",
): string {
  const t = title.trim().toLowerCase();
  const a = artist.trim().toLowerCase();
  const al = album.trim().toLowerCase();
  if (!t && !a) {
    return "";
  }
  return `${t}|${a}|${al}`;
}

export function hasTrackChanged(prevKey: string, nextKey: string): boolean {
  return prevKey.trim() !== nextKey.trim();
}

export interface MediaArtworkStateLike {
  track_key: string;
  artwork_data_url: string | null;
  has_active_session?: boolean;
  title?: string;
}

/**
 * Merges incoming GSMTC media state while preserving valid cached artwork
 * whenever a partial/transient update arrives for the **same** active track without artwork.
 * When `next.has_active_session === false` (source closed) or track changes, strictly
 * clears/replaces artwork cleanly without retaining stale art.
 */
export function mergeMediaStatePreservingArtwork<T extends MediaArtworkStateLike>(
  prev: T,
  next: T,
): T {
  if (next.has_active_session === false) {
    return {
      ...next,
      artwork_data_url: null,
    };
  }
  if (typeof next.title === "string" && next.title.trim() === "") {
    return {
      ...next,
      artwork_data_url: null,
    };
  }

  const prevKey = prev.track_key.trim();
  const nextKey = next.track_key.trim();
  const nextArt = next.artwork_data_url?.trim() ?? "";
  const prevArt = prev.artwork_data_url?.trim() ?? "";

  if (prevKey !== "" && prevKey === nextKey && nextArt === "" && prevArt !== "") {
    return {
      ...next,
      artwork_data_url: prev.artwork_data_url,
    };
  }
  return next;
}

export function getSourceAccentColor(sourceName: string): string {
  const lower = sourceName.trim().toLowerCase();
  if (lower.includes("spotify")) return "#1DB954";
  if (lower.includes("youtube")) return "#FF3B5C";
  if (lower.includes("soundcloud")) return "#FF7700";
  if (lower.includes("apple")) return "#FA243C";
  if (lower.includes("vlc")) return "#FF8800";
  if (lower.includes("browser") || lower.includes("chrome") || lower.includes("edge")) {
    return "#38BDF8";
  }
  return "#A78BFA";
}

/**
 * Filters `DOCK_TABS` by `hiddenTabs`, guaranteeing `"MUSIC"` is always kept visible
 * so the user can never lock themselves out of the primary view.
 */
export function getVisibleDockTabs(
  hiddenTabs: readonly string[],
): readonly DockTabSpec[] {
  if (!hiddenTabs || hiddenTabs.length === 0) {
    return DOCK_TABS;
  }
  const hiddenSet = new Set(hiddenTabs);
  hiddenSet.delete("MUSIC");
  return DOCK_TABS.filter((tab) => !hiddenSet.has(tab.id));
}

export interface VinylProgressRingMetrics {
  hasDuration: boolean;
  progress: number;
  circumference: number;
  strokeDashoffset: number;
}

/**
 * Computes concentric SVG progress ring geometry (`progress`, `circumference`,
 * `strokeDashoffset`) for the Compact mini-vinyl playback ring with safe clamping.
 */
export function computeVinylProgressRingMetrics(
  positionMs: number,
  durationMs: number,
  radius: number,
): VinylProgressRingMetrics {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0;
  const circumference = 2 * Math.PI * safeRadius;
  const hasDuration = Number.isFinite(durationMs) && durationMs > 0;
  if (!hasDuration || !Number.isFinite(positionMs)) {
    return {
      hasDuration,
      progress: 0,
      circumference,
      strokeDashoffset: circumference,
    };
  }
  const progress = Math.max(0, Math.min(1, positionMs / durationMs));
  const strokeDashoffset = circumference * (1 - progress);
  return {
    hasDuration: true,
    progress,
    circumference,
    strokeDashoffset,
  };
}
