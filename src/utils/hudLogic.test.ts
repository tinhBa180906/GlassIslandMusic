import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_HUD_PREFS,
  buildSparklinePath,
  computeRingStrokeDash,
  formatNetworkRate,
  getHudBehaviorSpec,
  shouldDisplayHudEvent,
  truncateClipboardPreview,
  type NotchHudKind,
} from "./hudLogic.ts";

test("computeRingStrokeDash maps 0%, 50%, 100% and clamps out-of-range values", () => {
  const r = 10;
  const c = 2 * Math.PI * r;

  const zero = computeRingStrokeDash(0, r);
  assert.equal(zero.clampedPercent, 0);
  assert.ok(Math.abs(zero.dashOffset - c) < 1e-6);

  const half = computeRingStrokeDash(50, r);
  assert.equal(half.clampedPercent, 50);
  assert.ok(Math.abs(half.dashOffset - c * 0.5) < 1e-6);

  const full = computeRingStrokeDash(100, r);
  assert.equal(full.clampedPercent, 100);
  assert.ok(Math.abs(full.dashOffset) < 1e-6);

  const over = computeRingStrokeDash(180, r);
  assert.equal(over.clampedPercent, 100);
  assert.ok(Math.abs(over.dashOffset) < 1e-6);

  const under = computeRingStrokeDash(-25, r);
  assert.equal(under.clampedPercent, 0);
  assert.ok(Math.abs(under.dashOffset - c) < 1e-6);

  const nanVal = computeRingStrokeDash(Number.NaN, r);
  assert.equal(nanVal.clampedPercent, 0);
});

test("formatNetworkRate switches cleanly between KB/s and MB/s", () => {
  assert.equal(formatNetworkRate(0), "0.0 KB/s");
  assert.equal(formatNetworkRate(42.34), "42.3 KB/s");
  assert.equal(formatNetworkRate(512.7), "513 KB/s");
  assert.equal(formatNetworkRate(1024), "1.0 MB/s");
  assert.equal(formatNetworkRate(2560), "2.5 MB/s");
  assert.equal(formatNetworkRate(-10), "0.0 KB/s");
});

test("truncateClipboardPreview normalizes whitespace and truncates cleanly", () => {
  assert.equal(truncateClipboardPreview("   "), "Copied");
  assert.equal(truncateClipboardPreview("hello\n  world"), "hello world");
  const longText = "https://github.com/glassisland-music/releases/latest";
  const truncated = truncateClipboardPreview(longText, 28);
  assert.equal(truncated.length, 28);
  assert.ok(truncated.endsWith("…"));
});

test("getHudBehaviorSpec defines valid duration, priority, and width for every action kind", () => {
  const allKinds: NotchHudKind[] = [
    "volume",
    "brightness",
    "copy",
    "capslock",
    "power",
    "capture",
    "eyedropper",
    "shelf",
    "app_launch",
  ];
  for (const kind of allKinds) {
    const spec = getHudBehaviorSpec(kind);
    assert.ok(spec.durationMs >= 1500 && spec.durationMs <= 2500);
    assert.ok(spec.priority >= 1);
    assert.ok(spec.compactWidthPx >= 180 && spec.compactWidthPx <= 320);
  }
});

test("shouldDisplayHudEvent gates OSD and per-action HUD categories cleanly", () => {
  assert.equal(shouldDisplayHudEvent("volume", DEFAULT_HUD_PREFS), true);
  assert.equal(
    shouldDisplayHudEvent("volume", {
      ...DEFAULT_HUD_PREFS,
      osdVolumeBrightnessEnabled: false,
    }),
    false,
  );
  assert.equal(
    shouldDisplayHudEvent("copy", {
      ...DEFAULT_HUD_PREFS,
      hudActionsEnabled: false,
    }),
    false,
  );
  assert.equal(
    shouldDisplayHudEvent("capslock", {
      ...DEFAULT_HUD_PREFS,
      hudCapslockEnabled: false,
    }),
    false,
  );
  assert.equal(
    shouldDisplayHudEvent("eyedropper", {
      ...DEFAULT_HUD_PREFS,
      hudCaptureEnabled: false,
    }),
    false,
  );
  assert.equal(
    shouldDisplayHudEvent("shelf", {
      ...DEFAULT_HUD_PREFS,
      hudShelfAppsEnabled: false,
    }),
    false,
  );
});

test("buildSparklinePath normalizes values into valid SVG line and closed area paths", () => {
  const { linePath, areaPath } = buildSparklinePath([0, 25, 100, 50], 120, 36);
  assert.ok(linePath.startsWith("M 0 "));
  assert.ok(linePath.includes("L 120 "));
  assert.ok(areaPath.endsWith("L 120 36 L 0 36 Z"));

  const empty = buildSparklinePath([], 100, 30);
  assert.equal(empty.linePath, "M 0 30 L 100 30");
});
