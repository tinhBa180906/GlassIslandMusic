/**
 * Pure deterministic Compact Notch / Floating Pill display resolver, shell dimension calculator,
 * and countdown timer formatter (`FEAT-3.7.0`).
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

import type { NotchStyleMode } from "./notchBehavior";

export type IdleWidgetKind = "clock" | "weather" | "note" | "system";

export type CompactDisplayMode =
  | "hud"
  | "hello"
  | "recording"
  | "live_activity"
  | "download"
  | "timer"
  | "music"
  | "custom_idle"
  | "pet"
  | "thin_line";

export const HELLO_INTRO_DURATION_MS = 2900;

export const HELLO_INTRO_DIMENSIONS = {
  docked: { width: 216, height: 42, borderRadius: 20, isThinLine: false },
  floating: { width: 204, height: 44, borderRadius: 22, isThinLine: false },
} as const;

export const ALL_IDLE_WIDGETS: readonly IdleWidgetKind[] = [
  "clock",
  "weather",
  "note",
  "system",
] as const;

export const MAX_IDLE_NOTE_CHARS = 80;

export function isIdleWidgetKind(value: unknown): value is IdleWidgetKind {
  return (
    value === "clock" ||
    value === "weather" ||
    value === "note" ||
    value === "system"
  );
}

/**
 * Filters active idle widgets: keeps only valid unique kinds in canonical order,
 * and omits `"note"` when `idleNoteText` is blank so empty notes never create an empty pill.
 */
export function resolveActiveIdleWidgets(
  enabledWidgets: readonly IdleWidgetKind[],
  idleNoteText: string,
): IdleWidgetKind[] {
  const hasNoteText = idleNoteText.trim().length > 0;
  const set = new Set<IdleWidgetKind>(enabledWidgets);
  const out: IdleWidgetKind[] = [];
  for (const kind of ALL_IDLE_WIDGETS) {
    if (!set.has(kind)) continue;
    if (kind === "note" && !hasNoteText) continue;
    out.push(kind);
  }
  return out;
}

export interface CompactDisplayModeInput {
  hasHudOverride: boolean;
  isHelloIntroActive?: boolean;
  isRecordingActive: boolean;
  hasActiveLiveActivity?: boolean;
  hasActiveDownload: boolean;
  hasActiveCountdown: boolean;
  hasActiveMusicSession: boolean;
  idlePetEnabled: boolean;
  enabledIdleWidgets: readonly IdleWidgetKind[];
  idleNoteText: string;
}

/**
 * Deterministic priority resolver for the collapsed `COMPACT` Notch / Floating Pill:
 * 1. `hud` (Volume/Brightness OSD, Notifications, Action Micro-HUDs)
 * 2. `hello` (Apple-style cursive startup greeting on app launch / manual replay)
 * 3. `recording` (Active Screen/Voice recording pill)
 * 4. `live_activity` (Active local Live Activity pushed via HTTP/WS/CLI)
 * 5. `download` (Active Windows Download progress pill)
 * 6. `timer` (Active running/paused countdown timer — ALWAYS visible even without music!)
 * 7. `music` (Active playing music session)
 * 8. True idle:
 *    - `custom_idle` if any active custom idle widget is enabled (even when pet is OFF)
 *    - `pet` if `idlePetEnabled === true`
 *    - `thin_line` otherwise (sleek slim horizontal bar when pet & custom widgets are OFF)
 */
export function resolveCompactDisplayMode(
  input: CompactDisplayModeInput,
): CompactDisplayMode {
  if (input.hasHudOverride) return "hud";
  if (input.isHelloIntroActive) return "hello";
  if (input.isRecordingActive) return "recording";
  if (input.hasActiveLiveActivity) return "live_activity";
  if (input.hasActiveDownload) return "download";
  if (input.hasActiveCountdown) return "timer";
  if (input.hasActiveMusicSession) return "music";

  const activeWidgets = resolveActiveIdleWidgets(
    input.enabledIdleWidgets,
    input.idleNoteText,
  );
  if (activeWidgets.length > 0) {
    return "custom_idle";
  }
  if (input.idlePetEnabled) {
    return "pet";
  }
  return "thin_line";
}

export interface CompactShellDimensionsInput {
  mode: CompactDisplayMode;
  notchStyle: NotchStyleMode;
  hudWidthPx?: number;
  hasTimerLabel?: boolean;
  isTimerPaused?: boolean;
  showingLyricTicker?: boolean;
  hasStopwatchBadge?: boolean;
  enabledIdleWidgets?: readonly IdleWidgetKind[];
  idleNoteText?: string;
  idleShowSeconds?: boolean;
  idlePetEnabled?: boolean;
  hasActivePrivacyIndicator?: boolean;
}

export interface CompactShellDimensions {
  width: number;
  height: number;
  borderRadius: number;
  isThinLine: boolean;
}

/**
 * Computes exact compact shell dimensions for both Docked Notch (`32px`) and Floating Pill (`38px`),
 * including the slim horizontal `thin_line` bar (`132x8` Docked, `120x6` Floating).
 */
export function computeCompactShellDimensions(
  input: CompactShellDimensionsInput,
): CompactShellDimensions {
  const isDocked = input.notchStyle === "docked";
  const standardHeight = isDocked ? 32 : 38;
  const standardRadius = isDocked ? 20 : 19;

  switch (input.mode) {
    case "thin_line":
      if (input.hasActivePrivacyIndicator) {
        return {
          width: 96,
          height: standardHeight,
          borderRadius: standardRadius,
          isThinLine: false,
        };
      }
      return isDocked
        ? { width: 132, height: 8, borderRadius: 8, isThinLine: true }
        : { width: 120, height: 6, borderRadius: 6, isThinLine: true };
    case "hud":
      return {
        width: input.hudWidthPx ?? 240,
        height: isDocked ? 34 : 38,
        borderRadius: standardRadius,
        isThinLine: false,
      };
    case "hello":
      return isDocked
        ? { ...HELLO_INTRO_DIMENSIONS.docked }
        : { ...HELLO_INTRO_DIMENSIONS.floating };
    case "recording":
      return {
        width: 232,
        height: standardHeight,
        borderRadius: standardRadius,
        isThinLine: false,
      };
    case "live_activity":
      return {
        width: 268,
        height: standardHeight,
        borderRadius: standardRadius,
        isThinLine: false,
      };
    case "download":
      return {
        width: 288,
        height: standardHeight,
        borderRadius: standardRadius,
        isThinLine: false,
      };
    case "timer": {
      const baseW = input.hasTimerLabel ? 228 : 176;
      return {
        width: input.isTimerPaused ? baseW + 24 : baseW,
        height: standardHeight,
        borderRadius: standardRadius,
        isThinLine: false,
      };
    }
    case "music":
      return {
        width: input.showingLyricTicker
          ? 400
          : input.hasStopwatchBadge
            ? 326
            : 280,
        height: standardHeight,
        borderRadius: standardRadius,
        isThinLine: false,
      };
    case "pet":
      return {
        width: 172,
        height: standardHeight,
        borderRadius: standardRadius,
        isThinLine: false,
      };
    case "custom_idle": {
      const activeWidgets = resolveActiveIdleWidgets(
        input.enabledIdleWidgets ?? [],
        input.idleNoteText ?? "",
      );
      let w = 28; // base horizontal padding
      for (const kind of activeWidgets) {
        if (kind === "clock") {
          w += input.idleShowSeconds ? 108 : 88;
        } else if (kind === "weather") {
          w += 54;
        } else if (kind === "note") {
          const textLen = (input.idleNoteText ?? "").trim().length;
          w += Math.min(138, Math.max(72, textLen * 6.2 + 28));
        } else if (kind === "system") {
          w += 56;
        }
      }
      if (activeWidgets.length > 1) {
        w += (activeWidgets.length - 1) * 14;
      }
      if (input.idlePetEnabled) {
        w += 26;
      }
      const clampedW = Math.max(136, Math.min(316, Math.round(w)));
      return {
        width: clampedW,
        height: standardHeight,
        borderRadius: standardRadius,
        isThinLine: false,
      };
    }
  }
}

export interface CompactPrivacyDotsState {
  showCameraDot: boolean;
  showMicDot: boolean;
  hasAnyDot: boolean;
}

/**
 * Filters detected privacy apps against the user's case-insensitive exclusion list
 * (`HOTFIX-3.8.5`) so unwanted background apps can be silenced in 1 click.
 */
export function filterVisiblePrivacyApps(
  apps: readonly string[],
  ignoredApps: readonly string[],
): string[] {
  if (apps.length === 0) return [];
  if (ignoredApps.length === 0) return [...apps];
  const ignoredSet = new Set(
    ignoredApps
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name.length > 0),
  );
  if (ignoredSet.size === 0) return [...apps];
  return apps.filter((app) => !ignoredSet.has(app.trim().toLowerCase()));
}

/**
 * Pure iOS-style privacy dot resolver (`HOTFIX-3.8.4`):
 * - Green dot (`showCameraDot`) ONLY when `cameraActive` is true.
 * - Orange dot (`showMicDot`) ONLY when `micActive` is true.
 * - Zero dots / zero icons when neither is active or when disabled.
 */
export function resolveCompactPrivacyDots(input: {
  privacyIndicatorEnabled: boolean;
  cameraActive: boolean;
  micActive: boolean;
}): CompactPrivacyDotsState {
  if (!input.privacyIndicatorEnabled) {
    return { showCameraDot: false, showMicDot: false, hasAnyDot: false };
  }
  const showCameraDot = Boolean(input.cameraActive);
  const showMicDot = Boolean(input.micActive);
  return {
    showCameraDot,
    showMicDot,
    hasAnyDot: showCameraDot || showMicDot,
  };
}

export interface CompactCountdownFormat {
  text: string;
  isUrgent: boolean;
}

/**
 * Formats countdown remaining milliseconds into `MM:SS` (or `H:MM:SS` >= 1h)
 * and flags `isUrgent` during the final 10 seconds (`<= 10_000ms`).
 */
export function formatCompactCountdown(
  remainingMs: number,
): CompactCountdownFormat {
  const safeMs =
    Number.isFinite(remainingMs) && remainingMs > 0 ? remainingMs : 0;
  const totalSec = Math.ceil(safeMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  const text = hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  return {
    text,
    isUrgent: safeMs > 0 && safeMs <= 10_000,
  };
}
