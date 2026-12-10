import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCENT_PRESETS,
  DEFAULT_APPEARANCE_CONFIG,
  DEFAULT_GLOW_INTENSITY,
  LIGHT_PORCELAIN_HEX,
  PITCH_BLACK_HEX,
  clampGlowIntensity,
  computeNotchSurfaceAppearance,
  nextSurfaceStyle,
  resolveEffectiveAccentPalette,
} from "./themeSurfaceLogic.ts";

test("clampGlowIntensity clamps negatives, >100, and NaN safely", () => {
  assert.equal(clampGlowIntensity(-15), 0);
  assert.equal(clampGlowIntensity(0), 0);
  assert.equal(clampGlowIntensity(75.4), 75);
  assert.equal(clampGlowIntensity(150), 100);
  assert.equal(clampGlowIntensity(Number.NaN), DEFAULT_GLOW_INTENSITY);
  assert.equal(
    clampGlowIntensity(Number.POSITIVE_INFINITY),
    DEFAULT_GLOW_INTENSITY,
  );
});

test("resolveEffectiveAccentPalette switches cleanly between live music, idle neutral, and all 6 presets", () => {
  const trackPalette = { primary: "#9F1D2C", secondary: "#E11D48" };

  // Live music mode with active track
  const live = resolveEffectiveAccentPalette(
    trackPalette,
    true,
    "music",
    "crimson",
    false,
  );
  assert.equal(live.primary, "#9F1D2C");
  assert.equal(live.secondary, "#E11D48");
  assert.equal(live.isActiveGlow, true);

  // Idle music mode returns sleek cool-graphite fallback
  const idle = resolveEffectiveAccentPalette(
    trackPalette,
    false,
    "music",
    "crimson",
    true,
  );
  assert.equal(idle.isActiveGlow, false);
  assert.equal(idle.primary, "#64748B");

  // All 6 jewel-tone presets resolve cleanly even when no track is playing
  assert.equal(ACCENT_PRESETS.length, 6);
  for (const preset of ACCENT_PRESETS) {
    const resolved = resolveEffectiveAccentPalette(
      trackPalette,
      false,
      "preset",
      preset.id,
      true,
    );
    assert.equal(resolved.primary, preset.primary);
    assert.equal(resolved.secondary, preset.secondary);
    assert.equal(resolved.isActiveGlow, true);
  }
});

test("computeNotchSurfaceAppearance emits solid #050507 body + matching fillet, top-50% vertical gradient, dark text, and rim styles", () => {
  assert.equal(DEFAULT_APPEARANCE_CONFIG.surfaceStyle, "pitch_black");
  assert.equal(PITCH_BLACK_HEX, "#050507");

  const activePalette = resolveEffectiveAccentPalette(
    { primary: "#9F1D2C", secondary: "#E11D48" },
    true,
    "music",
    "crimson",
    true,
  );

  // Dark Pitch Black mode emits solid #050507 + top-50% vertical music gradient
  const pitchBlack = computeNotchSurfaceAppearance(
    {
      ...DEFAULT_APPEARANCE_CONFIG,
      surfaceStyle: "pitch_black",
      musicGlowIntensity: 100,
      rimStyle: "music_glow",
    },
    "dark",
    activePalette,
  );
  assert.equal(pitchBlack.bodyBackground, "#050507");
  assert.equal(pitchBlack.filletFill, "#050507");
  assert.equal(pitchBlack.effectiveIsDark, true);
  assert.equal(pitchBlack.bypassWebGl, true);
  assert.equal(pitchBlack.backdropFilter, undefined);
  assert.equal(pitchBlack.glowOpacity, 1);
  assert.ok(
    pitchBlack.primaryBloomGradient.startsWith(
      "linear-gradient(180deg, #050507 0%, #050507 50%,",
    ),
  );
  assert.equal(pitchBlack.secondaryBloomGradient, "none");
  assert.ok(pitchBlack.rimStroke !== null && pitchBlack.rimStroke.startsWith("rgba("));
  assert.ok(pitchBlack.bottomAuraLine !== null);

  // Compact bar stays pure #050507 with zero blotchy gradient
  const compactPitchBlack = computeNotchSurfaceAppearance(
    {
      ...DEFAULT_APPEARANCE_CONFIG,
      surfaceStyle: "pitch_black",
      musicGlowIntensity: 75,
      rimStyle: "subtle",
    },
    "dark",
    activePalette,
    false,
    false,
    true,
  );
  assert.equal(compactPitchBlack.glowOpacity, 0);
  assert.equal(compactPitchBlack.primaryBloomGradient, "none");

  // Glow intensity scales proportionally and subtle rim emits rgba(255, 255, 255, 0.09)
  const halfGlow = computeNotchSurfaceAppearance(
    {
      ...DEFAULT_APPEARANCE_CONFIG,
      surfaceStyle: "pitch_black",
      musicGlowIntensity: 50,
      rimStyle: "subtle",
    },
    "dark",
    activePalette,
  );
  assert.equal(halfGlow.glowOpacity, 0.5);
  assert.equal(halfGlow.rimStroke, "rgba(255, 255, 255, 0.09)");
  assert.equal(halfGlow.bottomAuraLine, null);

  // Rim "none" omits rim stroke completely
  const noRim = computeNotchSurfaceAppearance(
    {
      ...DEFAULT_APPEARANCE_CONFIG,
      surfaceStyle: "pitch_black",
      musicGlowIntensity: 0,
      rimStyle: "none",
    },
    "dark",
    activePalette,
  );
  assert.equal(noRim.glowOpacity, 0);
  assert.equal(noRim.primaryBloomGradient, "none");
  assert.equal(noRim.rimStroke, null);
  assert.equal(noRim.bottomAuraLine, null);

  // Surface cycle helper
  assert.equal(nextSurfaceStyle("pitch_black"), "frosted");
  assert.equal(nextSurfaceStyle("frosted"), "liquid");
  assert.equal(nextSurfaceStyle("liquid"), "pitch_black");
});

test("computeNotchSurfaceAppearance emits luminous porcelain base, matching light fillet, dark ink tokens, and bottom-50% pastel music wash in light mode", () => {
  assert.equal(LIGHT_PORCELAIN_HEX, "#F6F8FC");
  const activePalette = resolveEffectiveAccentPalette(
    { primary: "#1D4ED8", secondary: "#38BDF8" },
    true,
    "music",
    "cobalt",
    false,
  );

  // Light mode on pitch_black renders solid porcelain #F6F8FC + matching fillet + pastel bottom-50% gradient
  const lightSolid = computeNotchSurfaceAppearance(
    {
      ...DEFAULT_APPEARANCE_CONFIG,
      surfaceStyle: "pitch_black",
      musicGlowIntensity: 75,
      rimStyle: "subtle",
    },
    "light",
    activePalette,
  );
  assert.equal(lightSolid.effectiveIsDark, false);
  assert.equal(lightSolid.bodyBackground, "#F6F8FC");
  assert.equal(lightSolid.filletFill, "#F6F8FC");
  assert.equal(lightSolid.rimStroke, "rgba(15, 23, 42, 0.11)");
  assert.equal(
    lightSolid.cardSurfaceClass,
    "bg-slate-900/[0.045] border-slate-900/[0.09]",
  );
  assert.ok(
    lightSolid.primaryBloomGradient.startsWith(
      "linear-gradient(180deg, #F6F8FC 0%, #F6F8FC 50%,",
    ),
  );
  assert.equal(lightSolid.secondaryBloomGradient, "none");

  // Light mode on frosted renders translucent porcelain rgba(246, 248, 252, 0.92) + matching fillet + blur
  const lightFrosted = computeNotchSurfaceAppearance(
    {
      ...DEFAULT_APPEARANCE_CONFIG,
      surfaceStyle: "frosted",
      musicGlowIntensity: 100,
      rimStyle: "subtle",
    },
    "light",
    activePalette,
  );
  assert.equal(lightFrosted.effectiveIsDark, false);
  assert.equal(lightFrosted.bodyBackground, "rgba(246, 248, 252, 0.92)");
  assert.equal(lightFrosted.filletFill, "rgba(246, 248, 252, 0.92)");
  assert.equal(lightFrosted.backdropFilter, "blur(20px) saturate(150%)");
  assert.ok(lightFrosted.primaryBloomGradient.includes("50%"));
});

test("computeNotchSurfaceAppearance emits pure colorless Apple Liquid Glass with zero album color tint in dark and light themes", () => {
  const vibrantPink = resolveEffectiveAccentPalette(
    { primary: "#FF0055", secondary: "#0088FF" },
    true,
    "music",
    "crimson",
    false,
  );

  for (const mode of ["dark", "light"] as const) {
    const liquid = computeNotchSurfaceAppearance(
      {
        ...DEFAULT_APPEARANCE_CONFIG,
        surfaceStyle: "liquid",
        musicGlowIntensity: 100,
        rimStyle: "music_glow",
      },
      mode,
      vibrantPink,
    );

    assert.equal(liquid.isPureLiquidGlass, true);
    assert.equal(liquid.hasMusicColorWash, false);
    assert.equal(liquid.primaryBloomGradient, "none");
    assert.equal(liquid.secondaryBloomGradient, "none");
    assert.equal(liquid.glowOpacity, 0);
    assert.equal(liquid.bottomAuraLine, null);
    assert.ok(liquid.opticalSheenGradient.startsWith("linear-gradient("));
    assert.ok(typeof liquid.opticalBevelShadow === "string" && liquid.opticalBevelShadow.includes("inset"));
    assert.ok(typeof liquid.opticalTextShadow === "string");

    // Zero album accent hex or RGB values anywhere in surface tokens
    const serialized = JSON.stringify(liquid).toLowerCase();
    assert.ok(!serialized.includes("ff0055"));
    assert.ok(!serialized.includes("0088ff"));
    assert.ok(!serialized.includes("255, 0, 85"));
    assert.ok(!serialized.includes("0, 136, 255"));

    // True translucent alpha (< 0.50), never opaque #050507 or #F6F8FC
    assert.ok(liquid.bodyBackground !== "#050507");
    assert.ok(liquid.bodyBackground !== "#F6F8FC");
    const alphaMatch = /rgba\(\s*\d+,\s*\d+,\s*\d+,\s*([0-9.]+)\s*\)/.exec(
      liquid.bodyBackground,
    );
    assert.ok(alphaMatch && Number(alphaMatch[1]) < 0.5);
  }
});
