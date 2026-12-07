import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_NEUTRAL_PALETTE,
  rgbToHsl,
  scorePaletteFromRgba,
} from "./artworkPalette.ts";

function makeSolidRgba(
  r: number,
  g: number,
  b: number,
  pixelCount = 64,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i += 1) {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
  }
  return out;
}

function hexToHue(hex: string): number {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return rgbToHsl(r, g, b)[0];
}

test("scorePaletteFromRgba extracts cool-blue palette from blue artwork", () => {
  const pixels = makeSolidRgba(30, 120, 230);
  const palette = scorePaletteFromRgba(pixels);
  const hue = hexToHue(palette.primary);
  assert.ok(
    hue >= 190 && hue <= 245,
    `Expected blue hue (190..245), got ${hue} (${palette.primary})`,
  );
  assert.ok(palette.primary !== palette.secondary);
});

test("scorePaletteFromRgba extracts warm amber palette from amber artwork", () => {
  const pixels = makeSolidRgba(235, 150, 30);
  const palette = scorePaletteFromRgba(pixels);
  const hue = hexToHue(palette.primary);
  assert.ok(
    hue >= 20 && hue <= 55,
    `Expected warm amber hue (20..55), got ${hue} (${palette.primary})`,
  );
  assert.ok(palette.primary !== palette.secondary);
});

test("scorePaletteFromRgba returns elegant cool-slate fallback (not red) for monochrome artwork", () => {
  const grayPixels = makeSolidRgba(128, 128, 128);
  const palette = scorePaletteFromRgba(grayPixels);
  assert.deepEqual(palette, DEFAULT_NEUTRAL_PALETTE);
  assert.ok(palette.primary.toUpperCase() !== "#FF0000");
});
