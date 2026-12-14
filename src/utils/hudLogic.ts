/**
 * Pure math & formatting helpers for Circular Progress Ring OSD,
 * PC Hardware Telemetry, and Action-Tailored Notch Micro-HUDs.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export type NotchHudKind =
  | "volume"
  | "brightness"
  | "copy"
  | "capslock"
  | "numlock"
  | "power"
  | "airplane"
  | "battery_saver"
  | "audio_device"
  | "network"
  | "notification"
  | "capture"
  | "eyedropper"
  | "shelf"
  | "app_launch"
  | "download_done"
  | "mic_mute";

export interface RingStrokeDash {
  circumference: number;
  dashOffset: number;
  clampedPercent: number;
}

/**
 * Computes SVG `stroke-dasharray` (`circumference`) and `stroke-dashoffset` for a circular
 * progress ring (`0..=100%`) with safe clamping for out-of-range or non-finite inputs.
 */
export function computeRingStrokeDash(
  percent: number,
  radius: number,
): RingStrokeDash {
  const safeR = Number.isFinite(radius) && radius > 0 ? radius : 10;
  const clampedPercent = Number.isFinite(percent)
    ? Math.max(0, Math.min(100, percent))
    : 0;
  const circumference = 2 * Math.PI * safeR;
  const dashOffset = circumference * (1 - clampedPercent / 100);
  return {
    circumference,
    dashOffset,
    clampedPercent,
  };
}

/**
 * Formats network throughput (`KB/s` or `MB/s`) cleanly for the PC Telemetry panel.
 */
export function formatNetworkRate(kbps: number): string {
  const safe = Number.isFinite(kbps) && kbps > 0 ? kbps : 0;
  if (safe >= 1024) {
    return `${(safe / 1024).toFixed(1)} MB/s`;
  }
  if (safe >= 100) {
    return `${Math.round(safe)} KB/s`;
  }
  return `${safe.toFixed(1)} KB/s`;
}

/**
 * Collapses whitespace and truncates copied text previews cleanly for the Compact Copy HUD.
 */
export function truncateClipboardPreview(text: string, maxChars = 28): string {
  const compact = text.trim().replace(/\s+/g, " ");
  if (!compact) {
    return "Copied";
  }
  const limit = Math.max(4, Math.floor(maxChars));
  if (compact.length <= limit) {
    return compact;
  }
  return `${compact.slice(0, limit - 1)}…`;
}

export interface HudBehaviorSpec {
  durationMs: number;
  priority: number;
  compactWidthPx: number;
}

/**
 * Returns display duration, priority, and compact pill width for each contextual HUD action kind.
 */
export function getHudBehaviorSpec(kind: NotchHudKind): HudBehaviorSpec {
  switch (kind) {
    case "volume":
    case "brightness":
      return { durationMs: 1900, priority: 3, compactWidthPx: 228 };
    case "power":
      return { durationMs: 2200, priority: 3, compactWidthPx: 236 };
    case "airplane":
      return { durationMs: 2200, priority: 3, compactWidthPx: 226 };
    case "battery_saver":
      return { durationMs: 2100, priority: 2, compactWidthPx: 230 };
    case "capslock":
    case "numlock":
      return { durationMs: 1650, priority: 2, compactWidthPx: 204 };
    case "audio_device":
      return { durationMs: 2300, priority: 3, compactWidthPx: 274 };
    case "network":
      return { durationMs: 2200, priority: 2, compactWidthPx: 248 };
    case "notification":
      return { durationMs: 3800, priority: 3, compactWidthPx: 276 };
    case "copy":
      return { durationMs: 1900, priority: 2, compactWidthPx: 264 };
    case "capture":
    case "eyedropper":
    case "shelf":
    case "app_launch":
      return { durationMs: 1900, priority: 2, compactWidthPx: 244 };
    case "download_done":
      return { durationMs: 3400, priority: 3, compactWidthPx: 278 };
    case "mic_mute":
      return { durationMs: 1850, priority: 3, compactWidthPx: 214 };
  }
}

export interface HudDisplayPreferences {
  osdVolumeBrightnessEnabled: boolean;
  hudActionsEnabled: boolean;
  hudCopyEnabled: boolean;
  hudCapslockEnabled: boolean;
  hudPowerEnabled: boolean;
  hudAirplaneEnabled: boolean;
  hudAudioDeviceEnabled: boolean;
  hudNetworkBatterySaverEnabled: boolean;
  notificationsEnabled: boolean;
  hudCaptureEnabled: boolean;
  hudShelfAppsEnabled: boolean;
}

export const DEFAULT_HUD_PREFS: HudDisplayPreferences = {
  osdVolumeBrightnessEnabled: true,
  hudActionsEnabled: true,
  hudCopyEnabled: true,
  hudCapslockEnabled: true,
  hudPowerEnabled: true,
  hudAirplaneEnabled: true,
  hudAudioDeviceEnabled: true,
  hudNetworkBatterySaverEnabled: true,
  notificationsEnabled: true,
  hudCaptureEnabled: true,
  hudShelfAppsEnabled: true,
};

/**
 * Evaluates whether a given `NotchHudKind` event should display under the user's HUD preferences.
 */
export function shouldDisplayHudEvent(
  kind: NotchHudKind,
  prefs: HudDisplayPreferences,
): boolean {
  if (kind === "volume" || kind === "brightness") {
    return prefs.osdVolumeBrightnessEnabled;
  }
  if (kind === "notification") {
    return prefs.notificationsEnabled;
  }
  if (!prefs.hudActionsEnabled) {
    return false;
  }
  switch (kind) {
    case "copy":
      return prefs.hudCopyEnabled;
    case "capslock":
    case "numlock":
      return prefs.hudCapslockEnabled;
    case "power":
      return prefs.hudPowerEnabled;
    case "airplane":
      return prefs.hudAirplaneEnabled;
    case "audio_device":
    case "mic_mute":
      return prefs.hudAudioDeviceEnabled;
    case "network":
    case "battery_saver":
      return prefs.hudNetworkBatterySaverEnabled;
    case "capture":
    case "eyedropper":
      return prefs.hudCaptureEnabled;
    case "shelf":
    case "app_launch":
    case "download_done":
      return prefs.hudShelfAppsEnabled;
  }
}

/**
 * Returns `true` when an audio output device label indicates headphones/earbuds/headset.
 */
export function isHeadphoneAudioDevice(label: string): boolean {
  const lower = label.toLowerCase();
  return (
    lower.includes("headphone") ||
    lower.includes("earbud") ||
    lower.includes("airpods") ||
    lower.includes("buds") ||
    lower.includes("headset")
  );
}

export interface NotificationFeedItem {
  id: number;
  appName: string;
  title: string;
  body: string;
  timestampMs: number;
}

/**
 * Prepends a Windows notification into the recent feed, deduplicating by `id`
 * and capping the stored list cleanly at `maxItems` (default `30`).
 */
export function prependNotificationItem(
  existing: readonly NotificationFeedItem[],
  incoming: NotificationFeedItem,
  maxItems = 30,
): NotificationFeedItem[] {
  const limit = Math.max(1, Math.floor(maxItems));
  const deduped = existing.filter((item) => item.id !== incoming.id);
  return [incoming, ...deduped].slice(0, limit);
}

/**
 * Computes the exact CSS width expression so a slider's filled bar lands dead-center
 * beneath a circular thumb of `thumbSizePx` across the entire `0..=100%` range.
 * Formula: `calc(P% + (0.5 - P / 100) * thumbSizePx)`.
 */
export function computeAlignedSliderFillWidth(
  percent: number,
  thumbSizePx: number,
): string {
  const clamped = Number.isFinite(percent)
    ? Math.max(0, Math.min(100, percent))
    : 0;
  const safeThumb =
    Number.isFinite(thumbSizePx) && thumbSizePx > 0 ? thumbSizePx : 0;
  const offsetPx = Number(((0.5 - clamped / 100) * safeThumb).toFixed(2));
  if (offsetPx < 0) {
    return `calc(${clamped}% - ${Math.abs(offsetPx)}px)`;
  }
  return `calc(${clamped}% + ${offsetPx}px)`;
}

export interface SparklinePaths {
  linePath: string;
  areaPath: string;
}

/**
 * Normalizes a rolling telemetry series into smooth SVG `<path>` line & filled area strings.
 */
export function buildSparklinePath(
  values: readonly number[],
  width: number,
  height: number,
  minScale = 10,
): SparklinePaths {
  const safeW = Math.max(4, Number.isFinite(width) ? width : 120);
  const safeH = Math.max(4, Number.isFinite(height) ? height : 36);
  if (values.length === 0) {
    const baseline = `M 0 ${safeH} L ${safeW} ${safeH}`;
    return { linePath: baseline, areaPath: `${baseline} Z` };
  }
  const clean = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const peak = Math.max(minScale, ...clean);
  const count = clean.length;
  const padTop = 3;
  const usableH = Math.max(2, safeH - padTop - 1);

  const pts = clean.map((v, idx) => {
    const x = count === 1 ? safeW : (idx / (count - 1)) * safeW;
    const y = padTop + usableH * (1 - v / peak);
    return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
  });

  const linePath = pts
    .map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x} ${y}`)
    .join(" ");
  const lastX = pts[pts.length - 1]?.[0] ?? safeW;
  const firstX = pts[0]?.[0] ?? 0;
  const areaPath = `${linePath} L ${lastX} ${safeH} L ${firstX} ${safeH} Z`;
  return { linePath, areaPath };
}
