/**
 * Pure Split Activity Pill geometry, bounds safety, interpolation, and event classification (`FR-A05`).
 *
 * DOM-free TypeScript module verified directly via Node 24 `node --test`.
 */

import type { IslandState, IslandSystemEvent } from "../../types";

export const SPLIT_PILL_DIAMETER = 36;
export const SPLIT_PILL_RADIUS = SPLIT_PILL_DIAMETER / 2;
export const SPLIT_PILL_HOLD_MS = 2000;
export const WINDOW_WIDTH_PX = 560;
export const WINDOW_HEIGHT_PX = 280;
/** Leaves 8px anti-aliasing & specular rim safety margin inside the 560px envelope. */
export const WINDOW_SAFE_RIGHT_EDGE = 552;

export type SplitPillKind =
  | "TRACK_CHANGE"
  | "VOLUME"
  | "MUTE"
  | "LIKE"
  | "UNLIKE"
  | "QUEUE_ADD"
  | "GLASS_ECO"
  | "GLASS_LIQUID"
  | "ERROR"
  | "INFO";

export interface SplitActivityPayload {
  kind: SplitPillKind;
  label?: string;
  accentHex: string;
}

export interface SplitActivityEvent extends SplitActivityPayload {
  id: number;
  createdAt: number;
}

export interface MainPillRect {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
}

export type SplitPillMode = "DETACHED" | "INLINE" | "HIDDEN";

export interface SplitPillTargetGeometry {
  mode: SplitPillMode;
  centerX: number;
  centerY: number;
  radius: number;
  gapPx: number;
}

export interface SplitBlobUniforms {
  active: number;
  centerX: number;
  centerY: number;
  radius: number;
}

/**
 * Computes the safe target geometry for the `36x36` Split Activity Pill across all Island states.
 * Guarantees `centerX + radius <= 552` (zero clipping inside `560x280`), falling back to `INLINE`
 * in `EXTENDED` (`480x260`) and `HIDDEN` in `PEEK` / `HIDDEN`.
 */
export function computeSplitPillGeometry(
  islandState: IslandState,
  pillRect: MainPillRect,
): SplitPillTargetGeometry {
  if (islandState === "PEEK" || islandState === "HIDDEN") {
    return {
      mode: "HIDDEN",
      centerX: pillRect.centerX,
      centerY: pillRect.centerY,
      radius: SPLIT_PILL_RADIUS,
      gapPx: 0,
    };
  }

  if (islandState === "EXTENDED") {
    return {
      mode: "INLINE",
      centerX: pillRect.centerX + pillRect.width * 0.5 - 24,
      centerY: pillRect.centerY - pillRect.height * 0.5 + 22,
      radius: 12,
      gapPx: 0,
    };
  }

  const gapPx = islandState === "COMPACT" ? 10 : 8;
  const mainRightX = pillRect.centerX + pillRect.width * 0.5;
  const rawCenterX = mainRightX + gapPx + SPLIT_PILL_RADIUS;
  const maxCenterX = WINDOW_SAFE_RIGHT_EDGE - SPLIT_PILL_RADIUS;
  const clampedCenterX = Math.max(
    SPLIT_PILL_RADIUS,
    Math.min(maxCenterX, rawCenterX),
  );

  const rawCenterY =
    islandState === "EXPANDED"
      ? pillRect.centerY - pillRect.height * 0.5 + 28
      : pillRect.centerY;
  const clampedCenterY = Math.max(
    SPLIT_PILL_RADIUS,
    Math.min(WINDOW_HEIGHT_PX - SPLIT_PILL_RADIUS, rawCenterY),
  );

  return {
    mode: "DETACHED",
    centerX: clampedCenterX,
    centerY: clampedCenterY,
    radius: SPLIT_PILL_RADIUS,
    gapPx,
  };
}

/**
 * Interpolates the liquid detachment path (`progress` in `[0, 1]`) from tucked inside
 * the main pill's right edge (`mainRightX - radius * 0.5`) out to `targetCenterX`.
 */
export function interpolateSplitBlob(
  mainRightX: number,
  targetCenterX: number,
  targetCenterY: number,
  radius: number,
  progress: number,
): SplitBlobUniforms {
  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  const startX = mainRightX - radius * 0.5;
  const centerX = startX + (targetCenterX - startX) * p;
  return {
    active: p,
    centerX,
    centerY: targetCenterY,
    radius,
  };
}

/**
 * Classifies backend `island:system_event` notifications into typed Split Activity Pill descriptors.
 */
export function classifySystemEventToSplitPill(
  event: IslandSystemEvent,
): SplitActivityPayload | null {
  switch (event.kind) {
    case "SPLIT_PILL_TOAST": {
      if (event.severity === "ERROR") {
        return {
          kind: "ERROR",
          label: event.message,
          accentHex: "#FB7185",
        };
      }
      if (event.severity === "WARN") {
        return {
          kind: "ERROR",
          label: event.message,
          accentHex: "#FBBF24",
        };
      }
      return {
        kind: "INFO",
        label: event.message,
        accentHex: "#38BDF8",
      };
    }
    case "GLASS_MODE_FALLBACK": {
      const isEco = event.severity === "WARN" || event.severity === "ERROR";
      return isEco
        ? {
            kind: "GLASS_ECO",
            label: "Eco",
            accentHex: "#34D399",
          }
        : {
            kind: "GLASS_LIQUID",
            label: "Liquid",
            accentHex: "#38BDF8",
          };
    }
    default:
      return null;
  }
}
