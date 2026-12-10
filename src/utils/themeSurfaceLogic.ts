/**
 * Pure appearance, OLED Pitch-Black hardware surface, and dynamic music ambient glow
 * calculation helpers. DOM-free TypeScript module verified directly via Node `node --test`.
 */
import { hslToHex, rgbToHsl, type ArtworkPalette } from "./artworkPalette.ts";
import { computeGlassSurfaceTokens } from "./notchBehavior.ts";

export type SurfaceStyle = "pitch_black" | "frosted" | "liquid";
export type AccentSource = "music" | "preset";
export type AccentPresetId =
  | "crimson"
  | "cobalt"
  | "violet"
  | "emerald"
  | "amber"
  | "monochrome";
export type RimStyle = "none" | "subtle" | "music_glow";

export const PITCH_BLACK_HEX = "#050507";
export const LIGHT_PORCELAIN_HEX = "#F6F8FC";
export const DEFAULT_GLOW_INTENSITY = 75;

export interface AppearanceConfig {
  surfaceStyle: SurfaceStyle;
  accentSource: AccentSource;
  accentPreset: AccentPresetId;
  musicGlowIntensity: number;
  rimStyle: RimStyle;
  tintCompactWithMusic: boolean;
}

export const DEFAULT_APPEARANCE_CONFIG: AppearanceConfig = {
  surfaceStyle: "pitch_black",
  accentSource: "music",
  accentPreset: "crimson",
  musicGlowIntensity: DEFAULT_GLOW_INTENSITY,
  rimStyle: "subtle",
  tintCompactWithMusic: true,
};

export interface AccentPresetSpec {
  id: AccentPresetId;
  label: string;
  primary: string;
  secondary: string;
  textAccent: string;
}

export const ACCENT_PRESETS: readonly AccentPresetSpec[] = [
  {
    id: "crimson",
    label: "Crimson",
    primary: "#9F1D2C",
    secondary: "#E11D48",
    textAccent: "#FDA4AF",
  },
  {
    id: "cobalt",
    label: "Cobalt",
    primary: "#1D4ED8",
    secondary: "#38BDF8",
    textAccent: "#93C5FD",
  },
  {
    id: "violet",
    label: "Violet",
    primary: "#6D28D9",
    secondary: "#A78BFA",
    textAccent: "#DDD6FE",
  },
  {
    id: "emerald",
    label: "Emerald",
    primary: "#059669",
    secondary: "#34D399",
    textAccent: "#A7F3D0",
  },
  {
    id: "amber",
    label: "Amber",
    primary: "#B45309",
    secondary: "#FBBF24",
    textAccent: "#FDE68A",
  },
  {
    id: "monochrome",
    label: "Monochrome",
    primary: "#3F3F46",
    secondary: "#71717A",
    textAccent: "#E4E4E7",
  },
];

const IDLE_NEUTRAL_ACCENT = {
  primary: "#64748B",
  secondary: "#94A3B8",
  textAccent: "#CBD5E1",
};

export interface EffectiveAccentPalette {
  primary: string;
  secondary: string;
  glowRgba: string;
  textAccent: string;
  isActiveGlow: boolean;
}

export interface NotchSurfaceAppearance {
  effectiveIsDark: boolean;
  isPureLiquidGlass: boolean;
  hasMusicColorWash: boolean;
  bypassWebGl: boolean;
  bodyBackground: string;
  filletFill: string;
  backdropFilter: string | undefined;
  opticalSheenGradient: string;
  opticalBevelShadow: string | undefined;
  opticalTextShadow: string | undefined;
  primaryBloomGradient: string;
  secondaryBloomGradient: string;
  glowOpacity: number;
  rimStroke: string | null;
  bottomAuraLine: string | null;
  cardSurfaceClass: string;
}

/**
 * Clamps music glow intensity into `[0, 100]` safely (defaulting non-finite values to `68`).
 */
export function clampGlowIntensity(raw: number): number {
  if (!Number.isFinite(raw)) {
    return DEFAULT_GLOW_INTENSITY;
  }
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * Parses a `#RRGGBB` or `#RGB` hex color into `[r, g, b]` (`0..255`).
 */
export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const c0 = clean.charAt(0);
    const c1 = clean.charAt(1);
    const c2 = clean.charAt(2);
    const r = Number.parseInt(c0 + c0, 16);
    const g = Number.parseInt(c1 + c1, 16);
    const b = Number.parseInt(c2 + c2, 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  } else if (clean.length >= 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [124, 147, 184];
}

function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgbTuple(hex);
  const a = Number(Math.max(0, Math.min(1, alpha)).toFixed(3));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Gently boosts saturation & mid-lightness so muted album covers still cast a rich,
 * jewel-like ambient glow against deep OLED Pitch Black.
 */
export function boostHexVibrancy(hex: string): string {
  const [r, g, b] = hexToRgbTuple(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  if (s < 0.08) {
    return hslToHex(h, s, Math.max(0.55, Math.min(0.75, l)));
  }
  const boostedS = Math.max(0.52, Math.min(0.95, s * 1.18));
  const boostedL = Math.max(0.5, Math.min(0.68, l + 0.04));
  return hslToHex(h, boostedS, boostedL);
}

/**
 * Resolves the effective accent palette from either the live extracted album-art palette
 * or one of the 6 calibrated presets, with a sleek cool-graphite idle fallback.
 */
export function resolveEffectiveAccentPalette(
  trackPalette: ArtworkPalette,
  hasActiveTrack: boolean,
  accentSource: AccentSource,
  accentPreset: AccentPresetId,
  boostForPitchBlack = false,
): EffectiveAccentPalette {
  if (accentSource === "preset") {
    const fallbackPreset: AccentPresetSpec = {
      id: "crimson",
      label: "Crimson",
      primary: "#9F1D2C",
      secondary: "#E11D48",
      textAccent: "#FDA4AF",
    };
    const preset =
      ACCENT_PRESETS.find((p) => p.id === accentPreset) ?? fallbackPreset;
    return {
      primary: preset.primary,
      secondary: preset.secondary,
      glowRgba: rgbaFromHex(preset.primary, 0.44),
      textAccent: preset.textAccent,
      isActiveGlow: true,
    };
  }

  if (hasActiveTrack) {
    const primary = boostForPitchBlack
      ? boostHexVibrancy(trackPalette.primary)
      : trackPalette.primary;
    const secondary = boostForPitchBlack
      ? boostHexVibrancy(trackPalette.secondary)
      : trackPalette.secondary;
    return {
      primary,
      secondary,
      glowRgba: rgbaFromHex(primary, 0.44),
      textAccent: primary,
      isActiveGlow: true,
    };
  }

  return {
    primary: IDLE_NEUTRAL_ACCENT.primary,
    secondary: IDLE_NEUTRAL_ACCENT.secondary,
    glowRgba: rgbaFromHex(IDLE_NEUTRAL_ACCENT.primary, 0.16),
    textAccent: IDLE_NEUTRAL_ACCENT.textAccent,
    isActiveGlow: false,
  };
}

/**
 * Computes exact surface fill, fillet fill, ambient music bloom gradients, rim stroke,
 * and dark/light foreground tokens for `"pitch_black"`, `"frosted"`, and `"liquid"` modes.
 */
export function computeNotchSurfaceAppearance(
  config: AppearanceConfig,
  themeMode: "dark" | "light",
  palette: EffectiveAccentPalette,
  transparentSurface = false,
  isPeek = false,
  isCompact = false,
): NotchSurfaceAppearance {
  const isPitchBlack = config.surfaceStyle === "pitch_black";
  const isPureLiquid = config.surfaceStyle === "liquid";
  const effectiveIsDark = themeMode === "dark";
  const isLight = !effectiveIsDark;

  // Pure Apple Liquid Glass (`FEAT-3.7.4`): 100% colorless optical glass with ZERO album/accent color tint
  if (isPureLiquid) {
    if (isLight) {
      return {
        effectiveIsDark: false,
        isPureLiquidGlass: true,
        hasMusicColorWash: false,
        bypassWebGl: true,
        bodyBackground: "rgba(255, 255, 255, 0.22)",
        filletFill: "rgba(255, 255, 255, 0.26)",
        backdropFilter: "blur(22px) saturate(165%) brightness(1.06)",
        opticalSheenGradient:
          "linear-gradient(165deg, rgba(255, 255, 255, 0.48) 0%, rgba(255, 255, 255, 0.18) 45%, rgba(255, 255, 255, 0.28) 100%)",
        opticalBevelShadow:
          "inset 0 1.25px 1px rgba(255, 255, 255, 0.58), inset 0 -1.25px 2px rgba(255, 255, 255, 0.24), inset 0 0 16px rgba(255, 255, 255, 0.10), 0 12px 30px rgba(15, 23, 42, 0.14)",
        opticalTextShadow: "0 1px 1px rgba(255, 255, 255, 0.65)",
        primaryBloomGradient: "none",
        secondaryBloomGradient: "none",
        glowOpacity: 0,
        rimStroke: "rgba(255, 255, 255, 0.72)",
        bottomAuraLine: null,
        cardSurfaceClass:
          "bg-white/[0.34] border-white/[0.58] shadow-[inset_0_1px_0_rgba(255,255,255,0.62)]",
      };
    }

    return {
      effectiveIsDark: true,
      isPureLiquidGlass: true,
      hasMusicColorWash: false,
      bypassWebGl: true,
      bodyBackground: "rgba(18, 22, 30, 0.26)",
      filletFill: "rgba(18, 22, 30, 0.26)",
      backdropFilter: "blur(20px) saturate(150%) brightness(1.04)",
      opticalSheenGradient:
        "linear-gradient(165deg, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0.04) 38%, rgba(16, 20, 28, 0.24) 100%)",
      opticalBevelShadow:
        "inset 0 1.25px 1px rgba(255, 255, 255, 0.42), inset 0 -1.25px 2px rgba(255, 255, 255, 0.22), inset 0 0 16px rgba(255, 255, 255, 0.08), 0 14px 36px rgba(0, 0, 0, 0.24)",
      opticalTextShadow: "0 1px 2px rgba(0, 0, 0, 0.45)",
      primaryBloomGradient: "none",
      secondaryBloomGradient: "none",
      glowOpacity: 0,
      rimStroke: "rgba(255, 255, 255, 0.34)",
      bottomAuraLine: null,
      cardSurfaceClass:
        "bg-white/[0.10] border-white/[0.22] shadow-[inset_0_1px_0_rgba(255,255,255,0.34)]",
    };
  }

  const bypassWebGl = true;
  const intensity = clampGlowIntensity(config.musicGlowIntensity) / 100;

  const hasActiveColor = palette.isActiveGlow || config.accentSource === "preset";
  const effectiveGlowFactor =
    isPitchBlack || isLight
      ? hasActiveColor && !isCompact
        ? intensity
        : 0
      : hasActiveColor
        ? intensity
        : intensity * 0.14;

  // Light Mode: Luminous Porcelain (#F6F8FC) top 50% -> delicate pastel bottom-50% music wash
  // Dark Pitch Black: Solid #050507 top 50% -> smooth vertical music-color gradient bottom 50%
  // Dark Translucent Glass: soft radial wash
  let primaryBloomGradient: string;
  let secondaryBloomGradient: string;

  if (isLight) {
    if (effectiveGlowFactor > 0.001) {
      const bottomAlpha = Number((0.28 * effectiveGlowFactor).toFixed(3));
      const midAlpha = Number((bottomAlpha * 0.48).toFixed(3));
      const topStop = isPitchBlack
        ? LIGHT_PORCELAIN_HEX
        : "rgba(246, 248, 252, 0)";
      primaryBloomGradient = `linear-gradient(180deg, ${topStop} 0%, ${topStop} 50%, ${rgbaFromHex(palette.primary, midAlpha)} 76%, ${rgbaFromHex(palette.primary, bottomAlpha)} 100%)`;
    } else {
      primaryBloomGradient = "none";
    }
    secondaryBloomGradient = "none";
  } else if (isPitchBlack) {
    if (effectiveGlowFactor > 0.001) {
      const bottomAlpha = Number((0.62 * effectiveGlowFactor).toFixed(3));
      const midAlpha = Number((bottomAlpha * 0.42).toFixed(3));
      primaryBloomGradient = `linear-gradient(180deg, #050507 0%, #050507 50%, ${rgbaFromHex(palette.primary, midAlpha)} 76%, ${rgbaFromHex(palette.primary, bottomAlpha)} 100%)`;
    } else {
      primaryBloomGradient = "none";
    }
    secondaryBloomGradient = "none";
  } else {
    const washAlpha = Number((0.38 * effectiveGlowFactor).toFixed(3));
    const washSecondaryAlpha = Number((0.24 * effectiveGlowFactor).toFixed(3));
    primaryBloomGradient = `radial-gradient(115% 110% at 14% 24%, ${rgbaFromHex(palette.primary, washAlpha)} 0%, transparent 66%)`;
    secondaryBloomGradient = `radial-gradient(85% 90% at 88% 84%, ${rgbaFromHex(palette.secondary, washSecondaryAlpha)} 0%, transparent 64%)`;
  }

  let rimStroke: string | null = null;
  let bottomAuraLine: string | null = null;

  if (config.rimStyle === "subtle") {
    rimStroke = effectiveIsDark
      ? "rgba(255, 255, 255, 0.09)"
      : "rgba(15, 23, 42, 0.11)";
  } else if (config.rimStyle === "music_glow") {
    if (effectiveGlowFactor > 0.01) {
      const rimAlpha = effectiveIsDark
        ? Math.min(0.48, 0.24 + 0.18 * effectiveGlowFactor)
        : Math.min(0.38, 0.18 + 0.16 * effectiveGlowFactor);
      rimStroke = rgbaFromHex(palette.primary, rimAlpha);
      bottomAuraLine = `linear-gradient(90deg, transparent 8%, ${rgbaFromHex(palette.primary, (effectiveIsDark ? 0.52 : 0.36) * effectiveGlowFactor)} 36%, ${rgbaFromHex(palette.secondary, (effectiveIsDark ? 0.45 : 0.30) * effectiveGlowFactor)} 64%, transparent 92%)`;
    } else {
      rimStroke = effectiveIsDark
        ? "rgba(255, 255, 255, 0.09)"
        : "rgba(15, 23, 42, 0.11)";
    }
  }

  if (isLight) {
    const lightBase =
      isPitchBlack || isPeek
        ? LIGHT_PORCELAIN_HEX
        : transparentSurface
          ? "rgba(246, 248, 252, 0.28)"
          : "rgba(246, 248, 252, 0.92)";
    return {
      effectiveIsDark: false,
      isPureLiquidGlass: false,
      hasMusicColorWash: effectiveGlowFactor > 0.001,
      bypassWebGl,
      bodyBackground: lightBase,
      filletFill: lightBase,
      backdropFilter:
        isPitchBlack || transparentSurface
          ? undefined
          : "blur(20px) saturate(150%)",
      opticalSheenGradient: "none",
      opticalBevelShadow: undefined,
      opticalTextShadow: undefined,
      primaryBloomGradient,
      secondaryBloomGradient,
      glowOpacity: effectiveGlowFactor,
      rimStroke,
      bottomAuraLine,
      cardSurfaceClass: "bg-slate-900/[0.045] border-slate-900/[0.09]",
    };
  }

  if (isPitchBlack) {
    return {
      effectiveIsDark: true,
      isPureLiquidGlass: false,
      hasMusicColorWash: effectiveGlowFactor > 0.001,
      bypassWebGl: true,
      bodyBackground: PITCH_BLACK_HEX,
      filletFill: PITCH_BLACK_HEX,
      backdropFilter: undefined,
      opticalSheenGradient: "none",
      opticalBevelShadow: undefined,
      opticalTextShadow: undefined,
      primaryBloomGradient,
      secondaryBloomGradient,
      glowOpacity: effectiveGlowFactor,
      rimStroke,
      bottomAuraLine,
      cardSurfaceClass: "bg-white/[0.045] border-white/[0.08]",
    };
  }

  const glassTokens = computeGlassSurfaceTokens(
    themeMode,
    transparentSurface,
    isPeek,
    palette.primary,
    palette.secondary,
  );

  return {
    effectiveIsDark,
    isPureLiquidGlass: false,
    hasMusicColorWash: effectiveGlowFactor > 0.001,
    bypassWebGl,
    bodyBackground: glassTokens.baseBackground,
    filletFill: glassTokens.baseBackground,
    backdropFilter: transparentSurface ? undefined : "blur(20px) saturate(150%)",
    opticalSheenGradient: "none",
    opticalBevelShadow: undefined,
    opticalTextShadow: undefined,
    primaryBloomGradient,
    secondaryBloomGradient,
    glowOpacity: effectiveGlowFactor,
    rimStroke,
    bottomAuraLine,
    cardSurfaceClass: "bg-white/[0.045] border-white/[0.08]",
  };
}

/**
 * Cycles SurfaceStyle cleanly for 1-click Control Center toggling:
 * `pitch_black -> frosted -> liquid -> pitch_black`.
 */
export function nextSurfaceStyle(current: SurfaceStyle): SurfaceStyle {
  switch (current) {
    case "pitch_black":
      return "frosted";
    case "frosted":
      return "liquid";
    case "liquid":
      return "pitch_black";
  }
}
