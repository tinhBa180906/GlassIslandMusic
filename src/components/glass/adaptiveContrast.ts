/**
 * Adaptive Luminance Hysteresis & WCAG 2.1 AA Contrast Math (`FR-B03`, `NFR-06`).
 *
 * Pure, DOM-free TypeScript module suitable for both WebGL2 render loops and Node 24 unit tests.
 */

export type BackgroundTone = "DARK" | "LIGHT";

export type RgbTuple = readonly [number, number, number];

export const LUMINANCE_LIGHT_ENTER = 0.52;
export const LUMINANCE_DARK_ENTER = 0.45;

export interface AdaptiveGlassSurface {
  tone: BackgroundTone;
  /** RGB in 0..255 sRGB range. */
  tintRgb: RgbTuple;
  /** Normalized RGB in 0..1 for WebGL uniforms. */
  tintRgbNorm: RgbTuple;
  tintAlpha: number;
  rimIntensity: number;
}

const DARK_SURFACE_RGB: RgbTuple = [18, 22, 34];
const LIGHT_SURFACE_RGB: RgbTuple = [14, 17, 27];

function normalizeRgb(rgb: RgbTuple): RgbTuple {
  return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
}

/**
 * Classifies desktop background luminance into `"LIGHT"` or `"DARK"` with hysteresis
 * (`> 0.52 -> LIGHT`, `<= 0.45 -> DARK`, otherwise holds `prevTone`) to prevent flicker.
 */
export function resolveBackgroundTone(
  avgLuminance: number,
  prevTone: BackgroundTone,
): BackgroundTone {
  const lum = Number.isFinite(avgLuminance)
    ? Math.max(0, Math.min(1, avgLuminance))
    : 0;

  if (lum > LUMINANCE_LIGHT_ENTER) {
    return "LIGHT";
  }
  if (lum <= LUMINANCE_DARK_ENTER) {
    return "DARK";
  }
  return prevTone;
}

/**
 * Computes the adaptive smoked glass tint and rim intensity for the given desktop luminance.
 * Calibrated so white primary (`#FFFFFF`) and secondary (`rgba(226, 232, 240, 0.90)`) text
 * always exceed WCAG 2.1 AA (`>= 4.5:1`) on both pure `#FFFFFF` and pure `#000000` desktops.
 */
export function computeAdaptiveGlassSurface(
  avgLuminance: number,
  prevTone: BackgroundTone,
): AdaptiveGlassSurface {
  const tone = resolveBackgroundTone(avgLuminance, prevTone);
  if (tone === "LIGHT") {
    return {
      tone,
      tintRgb: LIGHT_SURFACE_RGB,
      tintRgbNorm: normalizeRgb(LIGHT_SURFACE_RGB),
      tintAlpha: 0.72,
      rimIntensity: 0.32,
    };
  }

  return {
    tone,
    tintRgb: DARK_SURFACE_RGB,
    tintRgbNorm: normalizeRgb(DARK_SURFACE_RGB),
    tintAlpha: 0.44,
    rimIntensity: 0.52,
  };
}

/**
 * Parses a `#RRGGBB` or `#RGB` hex string into normalized `[r, g, b]` in `[0..1]`.
 * Falls back safely to `#38BDF8` on invalid input.
 */
export function parseHexToRgb(hex: string): RgbTuple {
  const fallback: RgbTuple = [0x38 / 255, 0xbd / 255, 0xf8 / 255];
  const cleaned = hex.trim().replace(/^#/, "");

  if (cleaned.length === 3 && /^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = Number.parseInt(cleaned.charAt(0) + cleaned.charAt(0), 16);
    const g = Number.parseInt(cleaned.charAt(1) + cleaned.charAt(1), 16);
    const b = Number.parseInt(cleaned.charAt(2) + cleaned.charAt(2), 16);
    return [r / 255, g / 255, b / 255];
  }

  if (cleaned.length === 6 && /^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    return [r / 255, g / 255, b / 255];
  }

  return fallback;
}

/**
 * Standard Porter-Duff `source-over` alpha compositing of an sRGB foreground over an opaque sRGB background.
 */
export function compositeRgbaOverRgb(
  fgRgb: RgbTuple,
  fgAlpha: number,
  bgRgb: RgbTuple,
): RgbTuple {
  const a = Math.max(0, Math.min(1, fgAlpha));
  const inv = 1 - a;
  return [
    fgRgb[0] * a + bgRgb[0] * inv,
    fgRgb[1] * a + bgRgb[1] * inv,
    fgRgb[2] * a + bgRgb[2] * inv,
  ];
}

function srgbChannelToLinear(channel255: number): number {
  const s = Math.max(0, Math.min(1, channel255 / 255));
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * WCAG 2.1 relative luminance for an sRGB `[0..255]` color tuple.
 */
export function relativeLuminance(rgb: RgbTuple): number {
  const r = srgbChannelToLinear(rgb[0]);
  const g = srgbChannelToLinear(rgb[1]);
  const b = srgbChannelToLinear(rgb[2]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG 2.1 contrast ratio `(L1 + 0.05) / (L2 + 0.05)` in `[1.0, 21.0]`.
 */
export function contrastRatio(rgbA: RgbTuple, rgbB: RgbTuple): number {
  const lumA = relativeLuminance(rgbA);
  const lumB = relativeLuminance(rgbB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}
