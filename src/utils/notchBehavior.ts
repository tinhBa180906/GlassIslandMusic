/**
 * Pure state machine helpers for Hardware-Style Docked Notch, Smart Auto-Tuck,
 * Hover Intent delay, and Ghost Click-Through Dodge.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export type NotchStyleMode = "floating" | "docked";

export const GHOST_ALT_HOLD_MS = 160;
export const DOCKED_HOVER_INTENT_MS = 240;
export const FLOATING_HOVER_INTENT_MS = 0;

export interface AutoTuckInput {
  notchStyle: NotchStyleMode;
  smartAutoTuck: boolean;
  islandState: "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
  foregroundMaximized: boolean;
  isHovered: boolean;
  cursorAtTopReveal: boolean;
  hasActiveToast: boolean;
  isGhostDodge: boolean;
}

/**
 * Determines whether the Docked Notch should smoothly tuck into the slim `132x10px`
 * hardware indicator bar so maximized apps (Chrome, VS Code, etc.) have unobstructed top chrome.
 */
export function shouldAutoTuckNotch(input: AutoTuckInput): boolean {
  return (
    input.notchStyle === "docked" &&
    input.smartAutoTuck &&
    input.islandState === "COMPACT" &&
    input.foregroundMaximized &&
    !input.isHovered &&
    !input.cursorAtTopReveal &&
    !input.hasActiveToast &&
    !input.isGhostDodge
  );
}

export interface GhostDodgeInput {
  ghostClickThrough: boolean;
  islandState: "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
  altHeldMs: number;
  leftButtonHeld: boolean;
  pointerDownInsideIsland: boolean;
}

/**
 * Determines whether Ghost Click-Through mode should fade the Island and pass clicks through.
 * - Requires `altHeldMs >= 160` so quick `Alt + Space` taps NEVER flicker ghost mode.
 * - Requires `!pointerDownInsideIsland && islandState === "COMPACT"` so internal clicks/drags
 *   inside the Island NEVER ghost out.
 */
export function shouldActivateGhostDodge(input: GhostDodgeInput): boolean {
  if (!input.ghostClickThrough || input.islandState !== "COMPACT") {
    return false;
  }
  const altActive =
    Number.isFinite(input.altHeldMs) && input.altHeldMs >= GHOST_ALT_HOLD_MS;
  const externalDragActive =
    input.leftButtonHeld && !input.pointerDownInsideIsland;
  return altActive || externalDragActive;
}

/**
 * Returns hover-to-expand delay in milliseconds:
 * - `240ms` for `"docked"` to prevent accidental expansion while sweeping across top browser tabs.
 * - `0ms` (immediate snappy hover) for `"floating"`.
 */
export function computeNotchHoverIntentMs(notchStyle: NotchStyleMode): number {
  return notchStyle === "docked"
    ? DOCKED_HOVER_INTENT_MS
    : FLOATING_HOVER_INTENT_MS;
}
