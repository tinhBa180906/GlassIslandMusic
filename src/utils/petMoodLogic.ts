/**
 * Pure Idle Pet Mode state machine, palette-harmonized eye color solver,
 * and mood rotation logic.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export type PetMood =
  | "look_around"
  | "wave"
  | "happy"
  | "wink"
  | "curious"
  | "sleepy";

export interface IdlePetModeInput {
  isPlaying: boolean;
  islandState: "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";
  isHovered: boolean;
  petEnabled: boolean;
  hasActiveToast: boolean;
  idleMs?: number;
}

export const SLEEPY_IDLE_THRESHOLD_MS = 45_000;
export const CURSOR_ACTIVE_WINDOW_MS = 3_000;
export const PROXIMITY_DELIGHT_DISTANCE = 0.22;

/**
 * Enters the minimalist Pet Face mode immediately whenever music is NOT playing
 * and the Island is in COMPACT state with Pet enabled and no active toast/notice.
 */
export function shouldEnterIdlePetMode(input: IdlePetModeInput): boolean {
  return (
    !input.isPlaying &&
    input.islandState === "COMPACT" &&
    !input.isHovered &&
    input.petEnabled &&
    !input.hasActiveToast
  );
}

export interface CursorGazeOffset {
  gx: number;
  gy: number;
  tiltDeg: number;
}

/**
 * Maps normalized OS-wide cursor direction `(normX, normY)` in `[-1, 1]`
 * into clamped SVG eye translation `(gx, gy)` and subtle head tilt (`tiltDeg`).
 */
export function computeCursorGazeOffset(
  normX: number,
  normY: number,
  maxX = 5.4,
  maxY = 2.6,
  maxTiltDeg = 3.5,
): CursorGazeOffset {
  const safeX = Number.isFinite(normX) ? Math.max(-1, Math.min(1, normX)) : 0;
  const safeY = Number.isFinite(normY) ? Math.max(-1, Math.min(1, normY)) : 0;
  return {
    gx: safeX * maxX,
    gy: safeY * maxY,
    tiltDeg: safeX * maxTiltDeg,
  };
}

/**
 * Returns true when the cursor is actively moving close to the top Dynamic Island notch.
 */
export function isPetCloseProximity(
  distance: number,
  cursorActive: boolean,
): boolean {
  return (
    cursorActive &&
    Number.isFinite(distance) &&
    distance >= 0 &&
    distance < PROXIMITY_DELIGHT_DISTANCE
  );
}

export interface PetEyeColors {
  eyeFill: string;
  eyeGlow: string;
  blushFill: string;
  pawFill: string;
}

function parseHexRgb(hex: string | undefined): [number, number, number] | null {
  if (!hex) return null;
  const cleaned = hex.trim().replace(/^#/, "");
  if (cleaned.length !== 6) return null;
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return null;
  }
  return [r, g, b];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${clamp(r).toString(16).padStart(2, "0")}${clamp(g).toString(16).padStart(2, "0")}${clamp(b).toString(16).padStart(2, "0")}`.toUpperCase();
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/**
 * Computes soft, high-contrast luminous pet eye, glow, blush, and paw colors harmonized
 * with the active/last track palette in both Dark Obsidian and Frosted Light glass themes.
 */
export function computePetEyeColors(
  palette: { primary?: string; secondary?: string } | null | undefined,
  themeMode: "dark" | "light",
): PetEyeColors {
  const primary = parseHexRgb(palette?.primary) ?? [125, 211, 252]; // #7DD3FC
  const secondary = parseHexRgb(palette?.secondary) ?? [196, 181, 253]; // #C4B5FD

  if (themeMode === "light") {
    // Deepen toward crisp obsidian-slate for WCAG legibility on milky white glass
    const deepened = mixRgb(primary, [15, 23, 42], 0.58);
    const paw = mixRgb(secondary, [30, 41, 59], 0.45);
    return {
      eyeFill: toHex(deepened[0], deepened[1], deepened[2]),
      eyeGlow: `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, 0.45)`,
      blushFill: `rgba(255, 92, 138, 0.42)`,
      pawFill: toHex(paw[0], paw[1], paw[2]),
    };
  }

  // Lift gently toward warm luminous pearl-tint so eyes glow warmly on dark obsidian glass
  const lifted = mixRgb(primary, [245, 250, 255], 0.45);
  const paw = mixRgb(secondary, [248, 250, 252], 0.52);
  return {
    eyeFill: toHex(lifted[0], lifted[1], lifted[2]),
    eyeGlow: `rgba(${primary[0]}, ${primary[1]}, ${primary[2]}, 0.68)`,
    blushFill: `rgba(255, 107, 149, 0.48)`,
    pawFill: toHex(paw[0], paw[1], paw[2]),
  };
}

const ACTIVE_MOOD_CYCLE: readonly PetMood[] = [
  "look_around",
  "wave",
  "happy",
  "wink",
  "curious",
];

/**
 * Deterministic rotating mood selector ensuring charming variety (`look_around`, `wave`,
 * `happy`, `wink`, `curious`), transitioning into `sleepy` once PC idle >= 45s.
 */
export function pickNextPetMood(
  currentMood: PetMood,
  idleMs: number,
  stepIndex: number,
): PetMood {
  if (idleMs >= SLEEPY_IDLE_THRESHOLD_MS) {
    return "sleepy";
  }
  const safeStep = Math.abs(Math.floor(stepIndex));
  const candidate =
    ACTIVE_MOOD_CYCLE[safeStep % ACTIVE_MOOD_CYCLE.length] ?? "look_around";
  if (candidate === currentMood) {
    return (
      ACTIVE_MOOD_CYCLE[(safeStep + 1) % ACTIVE_MOOD_CYCLE.length] ?? "wave"
    );
  }
  return candidate;
}
