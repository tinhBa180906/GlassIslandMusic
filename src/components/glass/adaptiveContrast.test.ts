import assert from "node:assert/strict";
import test from "node:test";
import {
  compositeRgbaOverRgb,
  computeAdaptiveGlassSurface,
  contrastRatio,
  parseHexToRgb,
  resolveBackgroundTone,
  type RgbTuple,
} from "./adaptiveContrast.ts";
import {
  decodeDxgiFrame,
  decodeFftFrame,
  DXGI_HEADER_BYTES,
  FFT_BAND_COUNT,
  FFT_FRAME_BYTES,
} from "../../ipc/channels.ts";

const PURE_WHITE: RgbTuple = [255, 255, 255];
const PURE_BLACK: RgbTuple = [0, 0, 0];
const SECONDARY_TEXT_RGB: RgbTuple = [226, 232, 240];
const SECONDARY_TEXT_ALPHA = 0.9;

test("resolveBackgroundTone enforces 0.45..0.52 hysteresis band without flicker", () => {
  // Starting DARK: stays DARK in the dead-band (0.48, 0.52)
  assert.equal(resolveBackgroundTone(0.48, "DARK"), "DARK");
  assert.equal(resolveBackgroundTone(0.52, "DARK"), "DARK");
  // Crosses above 0.52 -> LIGHT
  assert.equal(resolveBackgroundTone(0.55, "DARK"), "LIGHT");

  // Starting LIGHT: stays LIGHT in the dead-band (0.50, 0.48, 0.46)
  assert.equal(resolveBackgroundTone(0.5, "LIGHT"), "LIGHT");
  assert.equal(resolveBackgroundTone(0.48, "LIGHT"), "LIGHT");
  assert.equal(resolveBackgroundTone(0.46, "LIGHT"), "LIGHT");
  // Drops to <= 0.45 -> DARK
  assert.equal(resolveBackgroundTone(0.45, "LIGHT"), "DARK");
  assert.equal(resolveBackgroundTone(0.4, "LIGHT"), "DARK");
});

test("computeAdaptiveGlassSurface passes WCAG 2.1 AA (>= 4.5:1) on both #FFFFFF and #000000 desktops", () => {
  // Pure white desktop (L = 1.0 -> LIGHT tone)
  const lightSurface = computeAdaptiveGlassSurface(1.0, "DARK");
  assert.equal(lightSurface.tone, "LIGHT");
  const overWhite = compositeRgbaOverRgb(
    lightSurface.tintRgb,
    lightSurface.tintAlpha,
    PURE_WHITE,
  );
  const primaryOverWhite = contrastRatio(PURE_WHITE, overWhite);
  const secondaryFgOverWhite = compositeRgbaOverRgb(
    SECONDARY_TEXT_RGB,
    SECONDARY_TEXT_ALPHA,
    overWhite,
  );
  const secondaryOverWhite = contrastRatio(secondaryFgOverWhite, overWhite);

  assert.ok(
    primaryOverWhite >= 4.5,
    `Expected primary contrast >= 4.5 on #FFFFFF desktop, got ${primaryOverWhite.toFixed(2)}`,
  );
  assert.ok(
    secondaryOverWhite >= 4.5,
    `Expected secondary contrast >= 4.5 on #FFFFFF desktop, got ${secondaryOverWhite.toFixed(2)}`,
  );

  // Pure black desktop (L = 0.0 -> DARK tone)
  const darkSurface = computeAdaptiveGlassSurface(0.0, "LIGHT");
  assert.equal(darkSurface.tone, "DARK");
  const overBlack = compositeRgbaOverRgb(
    darkSurface.tintRgb,
    darkSurface.tintAlpha,
    PURE_BLACK,
  );
  const primaryOverBlack = contrastRatio(PURE_WHITE, overBlack);
  const secondaryFgOverBlack = compositeRgbaOverRgb(
    SECONDARY_TEXT_RGB,
    SECONDARY_TEXT_ALPHA,
    overBlack,
  );
  const secondaryOverBlack = contrastRatio(secondaryFgOverBlack, overBlack);

  assert.ok(
    primaryOverBlack >= 4.5,
    `Expected primary contrast >= 4.5 on #000000 desktop, got ${primaryOverBlack.toFixed(2)}`,
  );
  assert.ok(
    secondaryOverBlack >= 4.5,
    `Expected secondary contrast >= 4.5 on #000000 desktop, got ${secondaryOverBlack.toFixed(2)}`,
  );
});

test("parseHexToRgb parses 6-digit, 3-digit, and falls back safely on invalid hex", () => {
  const red = parseHexToRgb("#FF0000");
  assert.ok(Math.abs(red[0] - 1.0) < 1e-6);
  assert.ok(Math.abs(red[1] - 0.0) < 1e-6);
  assert.ok(Math.abs(red[2] - 0.0) < 1e-6);

  const shortGreen = parseHexToRgb("#0F0");
  assert.ok(Math.abs(shortGreen[0] - 0.0) < 1e-6);
  assert.ok(Math.abs(shortGreen[1] - 1.0) < 1e-6);
  assert.ok(Math.abs(shortGreen[2] - 0.0) < 1e-6);

  const fallback = parseHexToRgb("not-a-color");
  assert.ok(fallback[0] >= 0 && fallback[0] <= 1);
  assert.ok(fallback[1] >= 0 && fallback[1] <= 1);
  assert.ok(fallback[2] >= 0 && fallback[2] <= 1);
});

test("decodeFftFrame and decodeDxgiFrame round-trip valid binary packets and reject malformed sizes", () => {
  // FFT 64-byte LE round-trip
  const fftBuf = new ArrayBuffer(FFT_FRAME_BYTES);
  const fftView = new DataView(fftBuf);
  for (let i = 0; i < FFT_BAND_COUNT; i += 1) {
    fftView.setFloat32(i * 4, i / 15, true);
  }
  const bands = decodeFftFrame(fftBuf);
  assert.equal(bands.length, FFT_BAND_COUNT);
  assert.ok(Math.abs((bands[15] ?? 0) - 1.0) < 1e-6);
  assert.throws(() => decodeFftFrame(new Uint8Array(12)), RangeError);

  // DXGI 8-byte header + 2x2 RGBA round-trip
  const width = 2;
  const height = 2;
  const lum = 0.625;
  const dxgiBuf = new ArrayBuffer(DXGI_HEADER_BYTES + width * height * 4);
  const dxgiView = new DataView(dxgiBuf);
  dxgiView.setUint16(0, width, true);
  dxgiView.setUint16(2, height, true);
  dxgiView.setFloat32(4, lum, true);
  const dxgiBytes = new Uint8Array(dxgiBuf);
  dxgiBytes.set([240, 120, 10, 255], DXGI_HEADER_BYTES);

  const decoded = decodeDxgiFrame(dxgiBuf);
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);
  assert.ok(Math.abs(decoded.avgLuminance - lum) < 1e-6);
  assert.equal(decoded.pixels.byteLength, 16);
  assert.deepEqual(Array.from(decoded.pixels.slice(0, 4)), [240, 120, 10, 255]);

  assert.throws(() => decodeDxgiFrame(new Uint8Array(4)), RangeError);
  assert.throws(() => decodeDxgiFrame(new Uint8Array(DXGI_HEADER_BYTES + 1)), RangeError);
});
