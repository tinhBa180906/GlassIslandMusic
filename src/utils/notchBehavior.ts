/**
 * Pure state machine helpers for Hardware-Style Docked Notch, Smart Auto-Tuck,
 * Hover Intent delay, and Ghost Click-Through Dodge.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export type NotchStyleMode = "floating" | "docked";

export const DEFAULT_NOTCH_STYLE: NotchStyleMode = "docked";
export const DOCKED_FILLET_RADIUS_PX = 12;
export const UNIFIED_PANEL_WIDTH_PX = 544;
export const UNIFIED_PANEL_HEIGHT_COLLAPSED_PX = 306;
export const UNIFIED_PANEL_HEIGHT_DOCK_OPEN_PX = 334;
export const GHOST_ALT_HOLD_MS = 160;
export const GHOST_DRAG_HOLD_MS = 180;
export const DOCKED_HOVER_INTENT_MS = 240;
export const FLOATING_HOVER_INTENT_MS = 0;
export const TAB_SWITCH_BLUR_GUARD_MS = 450;

/**
 * Pure guard deciding whether a `window.blur` event should collapse an open notch to `COMPACT`
 * (`HOTFIX-3.6.2`). Returns `false` during an active tab switch grace window, while the cursor is
 * still inside the notch bounds, or while the Eyedropper is active; returns `true` when the user
 * genuinely clicks an external window outside the notch.
 */
export function shouldCollapseOnWindowBlur(
  nowMs: number,
  tabSwitchGuardUntilMs: number,
  isCursorInsideNotch: boolean,
  eyedropperActive: boolean,
): boolean {
  if (eyedropperActive) {
    return false;
  }
  if (
    Number.isFinite(tabSwitchGuardUntilMs) &&
    Number.isFinite(nowMs) &&
    nowMs < tabSwitchGuardUntilMs
  ) {
    return false;
  }
  if (isCursorInsideNotch) {
    return false;
  }
  return true;
}

export interface UnifiedPanelDimensions {
  width: number;
  height: number;
  borderRadius: number;
}

/**
 * Single source of truth for expanded Music (`EXPANDED`) and utility tabs (`EXTENDED`)
 * dimensions so switching between Music and any other tab triggers zero shell resize jump,
 * while preserving `16px+` vertical bleed room for `liquid_edge` inside the `600x360` HWND.
 */
export function getUnifiedPanelDimensions(
  isDockDrawerOpen: boolean,
  isDocked: boolean,
): UnifiedPanelDimensions {
  return {
    width: UNIFIED_PANEL_WIDTH_PX,
    height: isDockDrawerOpen
      ? UNIFIED_PANEL_HEIGHT_DOCK_OPEN_PX
      : UNIFIED_PANEL_HEIGHT_COLLAPSED_PX,
    borderRadius: isDocked ? 26 : 30,
  };
}

export interface GlassSurfaceTokens {
  baseBackground: string;
  leftEarTint: string;
  rightEarTint: string;
}

/**
 * Single source of truth for glass surface background & edge-matched album wash tokens
 * shared identically by `EcoGlassLayer` and `DockedConcaveFillets` across Dark/Light themes
 * and both Liquid (transparent scrim) and Eco modes.
 */
export function computeGlassSurfaceTokens(
  themeMode: "dark" | "light",
  transparentSurface: boolean,
  isPeek: boolean,
  dominantColor: string,
  accentColor: string,
): GlassSurfaceTokens {
  const isLight = themeMode === "light";
  const baseBackground = transparentSurface
    ? isLight
      ? isPeek
        ? "rgba(246, 248, 252, 0.86)"
        : "rgba(246, 248, 252, 0.84)"
      : "rgba(11, 13, 18, 0.72)"
    : isLight
      ? isPeek
        ? "rgba(246, 248, 252, 0.92)"
        : "rgba(246, 248, 252, 0.90)"
      : isPeek
        ? "rgba(11, 13, 18, 0.88)"
        : "rgba(11, 13, 18, 0.84)";

  // Exact edge-matched top-left (dominantColor) and top-right (accentColor) wash
  // matching EcoGlassLayer's radial-gradient stops at x=0,y=0 and x=100%,y=0.
  const leftAlphaHex = transparentSurface
    ? isLight
      ? "28"
      : "46"
    : isLight
      ? "2a"
      : "4b";
  const rightAlphaHex = transparentSurface
    ? isLight
      ? "12"
      : "1e"
    : isLight
      ? "12"
      : "20";

  return {
    baseBackground,
    leftEarTint: `radial-gradient(160% 160% at 100% 30%, ${dominantColor}${leftAlphaHex} 0%, transparent 90%)`,
    rightEarTint: `radial-gradient(160% 160% at 0% 70%, ${accentColor}${rightAlphaHex} 0%, transparent 90%)`,
  };
}

function fmtSvgNum(n: number): string {
  return Number(n.toFixed(2)).toString();
}

function buildDockedNotchContour(
  bodyWidth: number,
  height: number,
  bottomRadius: number,
  filletRadius: number,
): string {
  const w = Math.max(2, Number.isFinite(bodyWidth) ? bodyWidth : 2);
  const h = Math.max(2, Number.isFinite(height) ? height : 2);
  const r = Math.max(
    0,
    Math.min(Number.isFinite(bottomRadius) ? bottomRadius : 0, w * 0.5, h * 0.5),
  );
  const f = Math.max(
    0,
    Math.min(Number.isFinite(filletRadius) ? filletRadius : 0, h - r),
  );

  const totalW = w + 2 * f;
  return [
    `M 0 0`,
    `A ${fmtSvgNum(f)} ${fmtSvgNum(f)} 0 0 1 ${fmtSvgNum(f)} ${fmtSvgNum(f)}`,
    `L ${fmtSvgNum(f)} ${fmtSvgNum(h - r)}`,
    `A ${fmtSvgNum(r)} ${fmtSvgNum(r)} 0 0 0 ${fmtSvgNum(f + r)} ${fmtSvgNum(h)}`,
    `L ${fmtSvgNum(f + w - r)} ${fmtSvgNum(h)}`,
    `A ${fmtSvgNum(r)} ${fmtSvgNum(r)} 0 0 0 ${fmtSvgNum(f + w)} ${fmtSvgNum(h - r)}`,
    `L ${fmtSvgNum(f + w)} ${fmtSvgNum(f)}`,
    `A ${fmtSvgNum(f)} ${fmtSvgNum(f)} 0 0 1 ${fmtSvgNum(totalW)} 0`,
  ].join(" ");
}

/**
 * Builds the single continuous closed SVG path for the Docked Notch silhouette spanning
 * `[0 .. bodyWidth + 2*filletRadius]` x `[0 .. height]` for CSS `clip-path: path(...)`.
 */
export function buildDockedNotchClipPath(
  bodyWidth: number,
  height: number,
  bottomRadius: number,
  filletRadius: number,
): string {
  return `${buildDockedNotchContour(bodyWidth, height, bottomRadius, filletRadius)} Z`;
}

/**
 * Builds the open outer contour SVG path (without closing across `y = 0`) for rendering
 * a continuous 1px glass rim along ONLY the curved outer silhouette (zero vertical seams).
 */
export function buildDockedNotchRimPath(
  bodyWidth: number,
  height: number,
  bottomRadius: number,
  filletRadius: number,
): string {
  return buildDockedNotchContour(bodyWidth, height, bottomRadius, filletRadius);
}

export interface AutoTuckInput {
  notchStyle: NotchStyleMode;
  smartAutoTuck: boolean;
  islandState: "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
  foregroundMaximized: boolean;
  isHovered: boolean;
  cursorAtTopReveal: boolean;
  hasActiveToast: boolean;
  hasActiveCountdown?: boolean;
  isGhostDodge?: boolean;
}

/**
 * Determines whether the Docked Notch should smoothly tuck into the slim `132x10px`
 * hardware indicator bar so maximized apps (Chrome, VS Code, etc.) have unobstructed top chrome.
 * - Never auto-tucks away an active running/paused countdown timer (`FEAT-3.7.0`).
 * - Intentionally independent of `isGhostDodge` so Ghost Mode never causes a tucked notch to drop down.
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
    !input.hasActiveCountdown
  );
}

export interface GhostDodgeInput {
  ghostClickThrough: boolean;
  islandState: "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
  altHeldMs: number;
  leftButtonHeldMs: number;
  pointerDownInsideIsland: boolean;
}

/**
 * Determines whether Ghost Click-Through mode should fade the Island and pass clicks through.
 * - Requires `altHeldMs >= 160` so quick `Alt + Space` taps NEVER flicker ghost mode.
 * - Requires `leftButtonHeldMs >= 180 && !pointerDownInsideIsland` so normal clicks anywhere
 *   on screen (< 180ms) and internal Island drags NEVER flicker or ghost out.
 */
export function shouldActivateGhostDodge(input: GhostDodgeInput): boolean {
  if (!input.ghostClickThrough || input.islandState !== "COMPACT") {
    return false;
  }
  const altActive =
    Number.isFinite(input.altHeldMs) && input.altHeldMs >= GHOST_ALT_HOLD_MS;
  const externalDragActive =
    Number.isFinite(input.leftButtonHeldMs) &&
    input.leftButtonHeldMs >= GHOST_DRAG_HOLD_MS &&
    !input.pointerDownInsideIsland;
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

// --- Multi-Position & Taskbar Placement (`FEAT-3.8.0`) ---

export type IslandPosition =
  | "top_center"
  | "top_left"
  | "top_right"
  | "taskbar_left"
  | "taskbar_right";

export type TaskbarAutoHideBehavior = "float_dodge" | "sync_hide";

export const DEFAULT_ISLAND_POSITION: IslandPosition = "top_center";
export const DEFAULT_TASKBAR_AUTO_HIDE_BEHAVIOR: TaskbarAutoHideBehavior =
  "float_dodge";
export const MIN_HORIZONTAL_OFFSET_PX = -240;
export const MAX_HORIZONTAL_OFFSET_PX = 240;
export const TASKBAR_AUTO_HIDE_WAKE_STRIP_PX = 6;

export function isIslandPosition(value: unknown): value is IslandPosition {
  return (
    value === "top_center" ||
    value === "top_left" ||
    value === "top_right" ||
    value === "taskbar_left" ||
    value === "taskbar_right"
  );
}

export function isBottomIslandPosition(position: IslandPosition): boolean {
  return position === "taskbar_left" || position === "taskbar_right";
}

export function getIslandHorizontalAlign(
  position: IslandPosition,
): "left" | "center" | "right" {
  if (position === "top_left" || position === "taskbar_left") return "left";
  if (position === "top_right" || position === "taskbar_right") return "right";
  return "center";
}

export function clampHorizontalOffsetPx(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(
    Math.max(MIN_HORIZONTAL_OFFSET_PX, Math.min(MAX_HORIZONTAL_OFFSET_PX, value)),
  );
}

export interface BottomTaskbarLayoutInput {
  position: IslandPosition;
  notchStyle: NotchStyleMode;
  islandState: "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
  compactHeightPx: number;
  taskbarThicknessPx: number;
  isTaskbarAutoHide: boolean;
  isTaskbarRevealed: boolean;
  taskbarAutoHideBehavior: TaskbarAutoHideBehavior;
  isHovered: boolean;
  hasUrgentOverlay: boolean;
}

/**
 * Returns `true` when GlassIsland should smoothly tuck/hide with an auto-hidden Windows Taskbar
 * (`sync_hide` mode) and pass `(0, 0, 0, 0)` hit bounds for 100% click-through.
 */
export function shouldSyncHideForTaskbar(
  input: BottomTaskbarLayoutInput,
): boolean {
  if (!isBottomIslandPosition(input.position)) return false;
  if (input.taskbarAutoHideBehavior !== "sync_hide") return false;
  if (!input.isTaskbarAutoHide || input.isTaskbarRevealed) return false;
  if (input.islandState !== "COMPACT" && input.islandState !== "PEEK") {
    return false;
  }
  if (input.isHovered || input.hasUrgentOverlay) return false;
  return true;
}

/**
 * Computes exact bottom vertical inset (in logical px inside the `600x360` envelope)
 * for Taskbar-anchored modes (`taskbar_left` / `taskbar_right`):
 * - Expanded/Extended rises upward above the taskbar (`taskbarThickness + 8px`, or `8px` if hidden).
 * - Auto-hide hidden + `float_dodge`: `6px` bottom margin leaving bottom trigger strip click-through!
 * - Visible/revealed taskbar: Compact Floating centered in taskbar; Compact Docked flush (`0px`).
 */
export function computeBottomTaskbarInsetPx(
  input: BottomTaskbarLayoutInput,
): number {
  if (!isBottomIslandPosition(input.position)) return 0;
  const tbThickness =
    Number.isFinite(input.taskbarThicknessPx) && input.taskbarThicknessPx > 0
      ? Math.max(32, Math.min(96, input.taskbarThicknessPx))
      : 48;

  const isExpanded =
    input.islandState === "EXPANDED" || input.islandState === "EXTENDED";

  if (input.isTaskbarAutoHide && !input.isTaskbarRevealed) {
    return isExpanded ? 8 : TASKBAR_AUTO_HIDE_WAKE_STRIP_PX;
  }

  if (isExpanded) {
    return Math.round(tbThickness + 8);
  }

  if (input.notchStyle === "docked") {
    return 0;
  }

  return Math.max(4, Math.round((tbThickness - input.compactHeightPx) / 2));
}

/**
 * Builds the inverted bottom-flush concave-filleted SVG clip path spanning `[0 .. W + 2*F] x [0 .. H]`
 * for bottom-docked Taskbar Notch mode (flat bottom edge, top rounded corners, concave bottom ears).
 */
export function buildBottomDockedNotchClipPath(
  bodyWidth: number,
  height: number,
  topRadius: number,
  filletRadius: number = DOCKED_FILLET_RADIUS_PX,
): string {
  const w = Math.max(2, Math.round(bodyWidth * 10) / 10);
  const h = Math.max(2, Math.round(height * 10) / 10);
  const f = Math.max(0, Math.min(filletRadius, h / 2, w / 4));
  const r = Math.max(0, Math.min(topRadius, w / 2, Math.max(0, h - f)));
  const totalW = Math.round((w + 2 * f) * 10) / 10;

  return (
    `M 0 ${h} ` +
    `A ${f} ${f} 0 0 0 ${f} ${h - f} ` +
    `L ${f} ${r} ` +
    `A ${r} ${r} 0 0 1 ${f + r} 0 ` +
    `L ${f + w - r} 0 ` +
    `A ${r} ${r} 0 0 1 ${f + w} ${r} ` +
    `L ${f + w} ${h - f} ` +
    `A ${f} ${f} 0 0 0 ${totalW} ${h} ` +
    `Z`
  );
}

/**
 * Open contour stroke path matching `buildBottomDockedNotchClipPath` (omits flat bottom edge `y = H`).
 */
export function buildBottomDockedNotchRimPath(
  bodyWidth: number,
  height: number,
  topRadius: number,
  filletRadius: number = DOCKED_FILLET_RADIUS_PX,
): string {
  const w = Math.max(2, Math.round(bodyWidth * 10) / 10);
  const h = Math.max(2, Math.round(height * 10) / 10);
  const f = Math.max(0, Math.min(filletRadius, h / 2, w / 4));
  const r = Math.max(0, Math.min(topRadius, w / 2, Math.max(0, h - f)));
  const totalW = Math.round((w + 2 * f) * 10) / 10;

  return (
    `M 0 ${h} ` +
    `A ${f} ${f} 0 0 0 ${f} ${h - f} ` +
    `L ${f} ${r} ` +
    `A ${r} ${r} 0 0 1 ${f + r} 0 ` +
    `L ${f + w - r} 0 ` +
    `A ${r} ${r} 0 0 1 ${f + w} ${r} ` +
    `L ${f + w} ${h - f} ` +
    `A ${f} ${f} 0 0 0 ${totalW} ${h}`
  );
}
