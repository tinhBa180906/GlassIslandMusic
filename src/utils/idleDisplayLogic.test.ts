import assert from "node:assert/strict";
import test from "node:test";
import {
  HELLO_INTRO_DIMENSIONS,
  HELLO_INTRO_DURATION_MS,
  computeCompactShellDimensions,
  filterVisiblePrivacyApps,
  formatCompactCountdown,
  resolveActiveIdleWidgets,
  resolveCompactDisplayMode,
  resolveCompactPrivacyDots,
} from "./idleDisplayLogic.ts";

test("resolveCompactDisplayMode follows strict priority hierarchy down to custom_idle, pet, and thin_line", () => {
  const idleBase = {
    hasHudOverride: false,
    isRecordingActive: false,
    hasActiveDownload: false,
    hasActiveCountdown: false,
    hasActiveMusicSession: false,
    idlePetEnabled: false,
    enabledIdleWidgets: [] as const,
    idleNoteText: "",
  };

  // True idle + pet OFF + no custom widgets -> thin_line
  assert.equal(resolveCompactDisplayMode(idleBase), "thin_line");

  // True idle + pet ON + no custom widgets -> pet
  assert.equal(
    resolveCompactDisplayMode({ ...idleBase, idlePetEnabled: true }),
    "pet",
  );

  // Custom idle widgets override pet and work even when pet is OFF
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      idlePetEnabled: false,
      enabledIdleWidgets: ["clock", "weather"],
    }),
    "custom_idle",
  );

  // Note widget alone with blank text falls back cleanly to pet / thin_line
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      idlePetEnabled: false,
      enabledIdleWidgets: ["note"],
      idleNoteText: "   ",
    }),
    "thin_line",
  );
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      idlePetEnabled: false,
      enabledIdleWidgets: ["note"],
      idleNoteText: "Deep Work",
    }),
    "custom_idle",
  );

  // Countdown timer ALWAYS overrides music, custom_idle, pet, and thin_line
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      hasActiveCountdown: true,
      hasActiveMusicSession: true,
      enabledIdleWidgets: ["clock"],
    }),
    "timer",
  );

  // HUD > Recording > Download > Timer > Music
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      hasActiveDownload: true,
      hasActiveCountdown: true,
    }),
    "download",
  );
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      isRecordingActive: true,
      hasActiveDownload: true,
    }),
    "recording",
  );
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      hasHudOverride: true,
      isRecordingActive: true,
    }),
    "hud",
  );

  // Hello intro takes priority over recording/music/pet/thin_line while active, right below hud
  assert.equal(HELLO_INTRO_DURATION_MS, 2900);
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      isHelloIntroActive: true,
      hasActiveMusicSession: true,
      idlePetEnabled: true,
    }),
    "hello",
  );
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      hasHudOverride: true,
      isHelloIntroActive: true,
    }),
    "hud",
  );

  // Live Activity sits strictly between recording and download
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      hasActiveLiveActivity: true,
      hasActiveDownload: true,
      hasActiveMusicSession: true,
    }),
    "live_activity",
  );
  assert.equal(
    resolveCompactDisplayMode({
      ...idleBase,
      isRecordingActive: true,
      hasActiveLiveActivity: true,
    }),
    "recording",
  );
});

test("computeCompactShellDimensions returns exact slim thin_line, timer, and custom_idle widths", () => {
  const dockedThin = computeCompactShellDimensions({
    mode: "thin_line",
    notchStyle: "docked",
  });
  assert.deepEqual(dockedThin, {
    width: 132,
    height: 8,
    borderRadius: 8,
    isThinLine: true,
  });

  const floatingThin = computeCompactShellDimensions({
    mode: "thin_line",
    notchStyle: "floating",
  });
  assert.deepEqual(floatingThin, {
    width: 120,
    height: 6,
    borderRadius: 6,
    isThinLine: true,
  });

  const timerNoLabel = computeCompactShellDimensions({
    mode: "timer",
    notchStyle: "docked",
    hasTimerLabel: false,
  });
  assert.equal(timerNoLabel.width, 176);
  assert.equal(timerNoLabel.height, 32);
  assert.equal(timerNoLabel.isThinLine, false);

  const timerWithLabel = computeCompactShellDimensions({
    mode: "timer",
    notchStyle: "floating",
    hasTimerLabel: true,
  });
  assert.equal(timerWithLabel.width, 228);
  assert.equal(timerWithLabel.height, 38);

  const singleClock = computeCompactShellDimensions({
    mode: "custom_idle",
    notchStyle: "docked",
    enabledIdleWidgets: ["clock"],
  });
  assert.ok(singleClock.width >= 136 && singleClock.width <= 316);

  const allWidgets = computeCompactShellDimensions({
    mode: "custom_idle",
    notchStyle: "docked",
    enabledIdleWidgets: ["clock", "weather", "note", "system"],
    idleNoteText: "Focus · Deep Work Session",
    idleShowSeconds: true,
    idlePetEnabled: true,
  });
  assert.equal(allWidgets.width, 316);
  assert.deepEqual(
    resolveActiveIdleWidgets(["system", "clock", "note"], ""),
    ["clock", "system"],
  );

  // Hello intro exact pill dimensions for Docked Notch & Floating Pill
  assert.deepEqual(
    computeCompactShellDimensions({ mode: "hello", notchStyle: "docked" }),
    HELLO_INTRO_DIMENSIONS.docked,
  );
  assert.deepEqual(
    computeCompactShellDimensions({ mode: "hello", notchStyle: "floating" }),
    HELLO_INTRO_DIMENSIONS.floating,
  );

  // Live Activity compact pill width & privacy indicator override over thin_line
  const liveAct = computeCompactShellDimensions({
    mode: "live_activity",
    notchStyle: "docked",
  });
  assert.equal(liveAct.width, 268);
  assert.equal(liveAct.isThinLine, false);

  const privacyThinOverride = computeCompactShellDimensions({
    mode: "thin_line",
    notchStyle: "docked",
    hasActivePrivacyIndicator: true,
  });
  assert.equal(privacyThinOverride.isThinLine, false);
  assert.equal(privacyThinOverride.width, 96);
});

test("formatCompactCountdown formats MM:SS, H:MM:SS, and flags final 10s urgency", () => {
  assert.deepEqual(formatCompactCountdown(0), { text: "00:00", isUrgent: false });
  assert.deepEqual(formatCompactCountdown(9_500), {
    text: "00:10",
    isUrgent: true,
  });
  assert.deepEqual(formatCompactCountdown(10_000), {
    text: "00:10",
    isUrgent: true,
  });
  assert.deepEqual(formatCompactCountdown(10_001), {
    text: "00:11",
    isUrgent: false,
  });
  assert.deepEqual(formatCompactCountdown(272_000), {
    text: "04:32",
    isUrgent: false,
  });
  assert.deepEqual(formatCompactCountdown(3_900_000), {
    text: "1:05:00",
    isUrgent: false,
  });
  assert.deepEqual(formatCompactCountdown(Number.NaN), {
    text: "00:00",
    isUrgent: false,
  });
});

test("resolveCompactPrivacyDots enforces pure iOS dot-only behavior when active", () => {
  // Neither active -> nothing shown
  assert.deepEqual(
    resolveCompactPrivacyDots({
      privacyIndicatorEnabled: true,
      cameraActive: false,
      micActive: false,
    }),
    { showCameraDot: false, showMicDot: false, hasAnyDot: false },
  );

  // Mic active -> orange dot only
  assert.deepEqual(
    resolveCompactPrivacyDots({
      privacyIndicatorEnabled: true,
      cameraActive: false,
      micActive: true,
    }),
    { showCameraDot: false, showMicDot: true, hasAnyDot: true },
  );

  // Camera active -> green dot only
  assert.deepEqual(
    resolveCompactPrivacyDots({
      privacyIndicatorEnabled: true,
      cameraActive: true,
      micActive: false,
    }),
    { showCameraDot: true, showMicDot: false, hasAnyDot: true },
  );

  // Both active -> both dots
  assert.deepEqual(
    resolveCompactPrivacyDots({
      privacyIndicatorEnabled: true,
      cameraActive: true,
      micActive: true,
    }),
    { showCameraDot: true, showMicDot: true, hasAnyDot: true },
  );

  // Disabled setting -> nothing shown even when active
  assert.deepEqual(
    resolveCompactPrivacyDots({
      privacyIndicatorEnabled: false,
      cameraActive: true,
      micActive: true,
    }),
    { showCameraDot: false, showMicDot: false, hasAnyDot: false },
  );
});

test("filterVisiblePrivacyApps filters ignored background apps case-insensitively", () => {
  assert.deepEqual(
    filterVisiblePrivacyApps(["Discord", "Voicemeeter", "Chrome"], [
      "voicemeeter",
    ]),
    ["Discord", "Chrome"],
  );

  // When every detected mic app is ignored, effective mic active becomes false
  const remainingMic = filterVisiblePrivacyApps(["Voicemeeter"], [
    "VOICEMEETER",
  ]);
  assert.deepEqual(remainingMic, []);
  assert.deepEqual(
    resolveCompactPrivacyDots({
      privacyIndicatorEnabled: true,
      cameraActive: false,
      micActive: remainingMic.length > 0,
    }),
    { showCameraDot: false, showMicDot: false, hasAnyDot: false },
  );
});
