import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCENT_PRESETS,
  DEFAULT_APPEARANCE_CONFIG,
  DEFAULT_GLOW_INTENSITY,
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

  // Pitch Black mode overrides light themeMode to enforce high-contrast dark tokens
  const pitchBlack = computeNotchSurfaceAppearance(
    {
      ...DEFAULT_APPEARANCE_CONFIG,
      surfaceStyle: "pitch_black",
      musicGlowIntensity: 100,
      rimStyle: "music_glow",
    },
    "light",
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
