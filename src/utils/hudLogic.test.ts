import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_HUD_PREFS,
  buildSparklinePath,
  computeAlignedSliderFillWidth,
  computeRingStrokeDash,
  formatNetworkRate,
  getHudBehaviorSpec,
  isHeadphoneAudioDevice,
  prependNotificationItem,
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
    "numlock",
    "power",
    "airplane",
    "battery_saver",
    "audio_device",
    "network",
    "notification",
    "capture",
    "eyedropper",
    "shelf",
    "app_launch",
    "download_done",
  ];
  for (const kind of allKinds) {
    const spec = getHudBehaviorSpec(kind);
    assert.ok(spec.durationMs >= 1500 && spec.durationMs <= 4000);
    assert.ok(spec.priority >= 1);
    assert.ok(spec.compactWidthPx >= 180 && spec.compactWidthPx <= 320);
  }
  const notifSpec = getHudBehaviorSpec("notification");
  assert.equal(notifSpec.durationMs, 3800);
  assert.equal(notifSpec.compactWidthPx, 276);
  const dlSpec = getHudBehaviorSpec("download_done");
  assert.equal(dlSpec.durationMs, 3400);
  assert.equal(dlSpec.priority, 3);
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
    shouldDisplayHudEvent("numlock", {
      ...DEFAULT_HUD_PREFS,
      hudCapslockEnabled: false,
    }),
    false,
  );
  assert.equal(
    shouldDisplayHudEvent("airplane", {
      ...DEFAULT_HUD_PREFS,
      hudAirplaneEnabled: false,
    }),
    false,
  );
  assert.equal(
    shouldDisplayHudEvent("audio_device", {
      ...DEFAULT_HUD_PREFS,
      hudAudioDeviceEnabled: false,
    }),
    false,
  );
  assert.equal(
    shouldDisplayHudEvent("network", {
      ...DEFAULT_HUD_PREFS,
      hudNetworkBatterySaverEnabled: false,
    }),
    false,
  );
  assert.equal(
    shouldDisplayHudEvent("battery_saver", {
      ...DEFAULT_HUD_PREFS,
      hudNetworkBatterySaverEnabled: false,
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
  assert.equal(shouldDisplayHudEvent("notification", DEFAULT_HUD_PREFS), true);
  assert.equal(
    shouldDisplayHudEvent("notification", {
      ...DEFAULT_HUD_PREFS,
      notificationsEnabled: false,
    }),
    false,
  );
});

test("prependNotificationItem deduplicates by id and enforces 30-item cap", () => {
  const initial = Array.from({ length: 30 }, (_, idx) => ({
    id: idx + 1,
    appName: "Discord",
    title: `Msg ${idx + 1}`,
    body: "Hello",
    timestampMs: 1000 + idx,
  }));

  // Prepending a new item caps at 30 and puts newest first
  const withNew = prependNotificationItem(initial, {
    id: 99,
    appName: "Zalo",
    title: "New message",
    body: "Ping",
    timestampMs: 5000,
  });
  assert.equal(withNew.length, 30);
  assert.equal(withNew[0]?.id, 99);
  assert.equal(withNew[withNew.length - 1]?.id, 29);

  // Deduplicating an existing id moves it to the top without increasing length
  const deduped = prependNotificationItem(withNew, {
    id: 15,
    appName: "Discord",
    title: "Updated Msg 15",
    body: "Updated",
    timestampMs: 6000,
  });
  assert.equal(deduped.length, 30);
  assert.equal(deduped[0]?.id, 15);
  assert.equal(deduped.filter((item) => item.id === 15).length, 1);
});

test("computeAlignedSliderFillWidth centers fill edge under slider thumb at 0%, 50%, and 100%", () => {
  assert.equal(computeAlignedSliderFillWidth(0, 14), "calc(0% + 7px)");
  assert.equal(computeAlignedSliderFillWidth(50, 14), "calc(50% + 0px)");
  assert.equal(computeAlignedSliderFillWidth(100, 14), "calc(100% - 7px)");
  // Clamps out-of-range values cleanly
  assert.equal(computeAlignedSliderFillWidth(-20, 12), "calc(0% + 6px)");
  assert.equal(computeAlignedSliderFillWidth(140, 12), "calc(100% - 6px)");
  assert.equal(isHeadphoneAudioDevice("AirPods Pro Stereo"), true);
  assert.equal(isHeadphoneAudioDevice("Speakers"), false);
});

test("buildSparklinePath normalizes values into valid SVG line and closed area paths", () => {
  const { linePath, areaPath } = buildSparklinePath([0, 25, 100, 50], 120, 36);
  assert.ok(linePath.startsWith("M 0 "));
  assert.ok(linePath.includes("L 120 "));
  assert.ok(areaPath.endsWith("L 120 36 L 0 36 Z"));

  const empty = buildSparklinePath([], 100, 30);
  assert.equal(empty.linePath, "M 0 30 L 100 30");
});
