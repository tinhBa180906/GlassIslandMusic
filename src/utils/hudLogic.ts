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
  | "power"
  | "capture"
  | "eyedropper"
  | "shelf"
  | "app_launch";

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
    case "capslock":
      return { durationMs: 1650, priority: 2, compactWidthPx: 204 };
    case "copy":
      return { durationMs: 1900, priority: 2, compactWidthPx: 264 };
    case "capture":
    case "eyedropper":
    case "shelf":
    case "app_launch":
      return { durationMs: 1900, priority: 2, compactWidthPx: 244 };
  }
}
