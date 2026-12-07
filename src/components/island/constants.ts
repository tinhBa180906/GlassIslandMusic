import type { VisibleIslandState } from "../../store";

export const ISLAND_SPRING = {
  type: "spring" as const,
  stiffness: 380,
  damping: 28,
  mass: 0.9,
};

export interface StateDimension {
  width: number;
  height: number;
  borderRadius: number;
}

export const ISLAND_DIMENSIONS: Record<VisibleIslandState, StateDimension> = {
  PEEK: { width: 80, height: 4, borderRadius: 999 },
  COMPACT: { width: 220, height: 36, borderRadius: 18 },
  EXPANDED: { width: 420, height: 180, borderRadius: 28 },
  EXTENDED: { width: 500, height: 296, borderRadius: 30 },
};

export const PEEK_WAKE_HOVER_MS = 200;
export const AUTO_COLLAPSE_MS = 1500;
export const IDLE_PEEK_MS = 10_000;

export function formatDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
