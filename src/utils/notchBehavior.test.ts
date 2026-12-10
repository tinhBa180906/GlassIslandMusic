import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_NOTCH_STYLE,
  UNIFIED_PANEL_HEIGHT_COLLAPSED_PX,
  UNIFIED_PANEL_HEIGHT_DOCK_OPEN_PX,
  UNIFIED_PANEL_WIDTH_PX,
  buildBottomDockedNotchClipPath,
  buildDockedNotchClipPath,
  buildDockedNotchClipPathForEdge,
  buildDockedNotchRimPath,
  clampHorizontalOffsetPx,
  computeBottomTaskbarInsetPx,
  computeGlassSurfaceTokens,
  computeNotchHoverIntentMs,
  getIslandHorizontalAlign,
  getUnifiedPanelDimensions,
  isBottomIslandPosition,
  shouldActivateGhostDodge,
  shouldAutoTuckNotch,
  shouldCollapseOnWindowBlur,
  shouldSyncHideForTaskbar,
  snapDragPointToAnchor,
} from "./notchBehavior.ts";

test("shouldAutoTuckNotch collapses both docked and floating into Silent Bar when maximized", () => {
  const base = {
    notchStyle: "docked" as const,
    smartAutoTuck: true,
    autoSilentBarOnMaximized: true,
    islandState: "COMPACT" as const,
    foregroundMaximized: true,
    isHovered: false,
    cursorAtTopReveal: false,
    hasActiveToast: false,
    isDragging: false,
    isGhostDodge: false,
  };
  assert.equal(shouldAutoTuckNotch(base), true);
  // Both docked AND floating collapse into Silent Bar on maximized windows (`FEAT-3.9.0`)
  assert.equal(
    shouldAutoTuckNotch({ ...base, notchStyle: "floating" }),
    true,
  );
  assert.equal(
    shouldAutoTuckNotch({ ...base, autoSilentBarOnMaximized: false }),
    false,
  );
  assert.equal(shouldAutoTuckNotch({ ...base, isDragging: true }), false);
  assert.equal(
    shouldAutoTuckNotch({ ...base, islandState: "EXPANDED" }),
    false,
  );
  assert.equal(
    shouldAutoTuckNotch({ ...base, foregroundMaximized: false }),
    false,
  );
  assert.equal(shouldAutoTuckNotch({ ...base, isHovered: true }), false);
  assert.equal(
    shouldAutoTuckNotch({ ...base, cursorAtTopReveal: true }),
    false,
  );
  assert.equal(shouldAutoTuckNotch({ ...base, hasActiveToast: true }), false);
  assert.equal(
    shouldAutoTuckNotch({ ...base, hasActiveCountdown: true }),
    false,
  );
  // Stays tucked even when Ghost Dodge is active (never drops down during clicks/drags)
  assert.equal(shouldAutoTuckNotch({ ...base, isGhostDodge: true }), true);
});

test("shouldActivateGhostDodge guards quick clicks, Alt+Space taps, and internal Island drags", () => {
  const base = {
    ghostClickThrough: true,
    islandState: "COMPACT" as const,
    altHeldMs: 0,
    leftButtonHeldMs: 0,
    pointerDownInsideIsland: false,
  };

  // Idle -> false
  assert.equal(shouldActivateGhostDodge(base), false);

  // Brief Alt tap (< 160ms, e.g. Alt+Space) -> false
  assert.equal(shouldActivateGhostDodge({ ...base, altHeldMs: 120 }), false);
  assert.equal(shouldActivateGhostDodge({ ...base, altHeldMs: 159 }), false);

  // Intentional Alt hold (>= 160ms) -> true
  assert.equal(shouldActivateGhostDodge({ ...base, altHeldMs: 160 }), true);
  assert.equal(shouldActivateGhostDodge({ ...base, altHeldMs: 400 }), true);

  // Normal quick mouse click (< 180ms) -> false
  assert.equal(
    shouldActivateGhostDodge({ ...base, leftButtonHeldMs: 60 }),
    false,
  );
  assert.equal(
    shouldActivateGhostDodge({ ...base, leftButtonHeldMs: 179 }),
    false,
  );

  // Sustained external mouse drag (>= 180ms) -> true; internal drag inside Island -> false
  assert.equal(
    shouldActivateGhostDodge({ ...base, leftButtonHeldMs: 180 }),
    true,
  );
  assert.equal(
    shouldActivateGhostDodge({
      ...base,
      leftButtonHeldMs: 320,
      pointerDownInsideIsland: true,
    }),
    false,
  );

  // Disabled or non-COMPACT -> false
  assert.equal(
    shouldActivateGhostDodge({
      ...base,
      ghostClickThrough: false,
      altHeldMs: 300,
    }),
    false,
  );
  assert.equal(
    shouldActivateGhostDodge({
      ...base,
      islandState: "EXPANDED",
      altHeldMs: 300,
    }),
    false,
  );
});

test("computeNotchHoverIntentMs returns 240ms for docked and 0ms for floating", () => {
  assert.equal(computeNotchHoverIntentMs("docked"), 240);
  assert.equal(computeNotchHoverIntentMs("floating"), 0);
});

test("DEFAULT_NOTCH_STYLE is docked and computeGlassSurfaceTokens syncs body and fillets", () => {
  assert.equal(DEFAULT_NOTCH_STYLE, "docked");

  const darkEco = computeGlassSurfaceTokens(
    "dark",
    false,
    false,
    "#38BDF8",
    "#8B5CF6",
  );
  const darkLiquid = computeGlassSurfaceTokens(
    "dark",
    true,
    false,
    "#38BDF8",
    "#8B5CF6",
  );
  const lightEco = computeGlassSurfaceTokens(
    "light",
    false,
    false,
    "#38BDF8",
    "#8B5CF6",
  );

  assert.equal(darkEco.baseBackground, "rgba(11, 13, 18, 0.84)");
  assert.equal(darkLiquid.baseBackground, "rgba(11, 13, 18, 0.72)");
  assert.equal(lightEco.baseBackground, "rgba(246, 248, 252, 0.90)");
  assert.ok(darkEco.leftEarTint.includes("#38BDF8"));
  assert.ok(darkEco.rightEarTint.includes("#8B5CF6"));
  assert.ok(lightEco.leftEarTint.includes("#38BDF8"));
});

test("buildDockedNotchClipPath and buildDockedNotchRimPath emit continuous concave-to-convex SVG paths", () => {
  const clip = buildDockedNotchClipPath(172, 32, 20, 12);
  const rim = buildDockedNotchRimPath(172, 32, 20, 12);

  // Total span = 172 + 2*12 = 196; clamped bottom radius = min(20, 32/2) = 16; fillet = min(12, 32-16) = 12
  assert.ok(clip.startsWith("M 0 0 A 12 12 0 0 1 12 12"));
  assert.ok(clip.includes("A 16 16 0 0 0 28 32"));
  assert.ok(clip.includes("A 12 12 0 0 1 196 0 Z"));
  assert.ok(!rim.endsWith(" Z"));
  assert.equal(`${rim} Z`, clip);
});

test("getUnifiedPanelDimensions returns identical dimensions for EXPANDED and EXTENDED inside 600x360 envelope", () => {
  const dockedCollapsed = getUnifiedPanelDimensions(false, true);
  const dockedOpen = getUnifiedPanelDimensions(true, true);
  const floatingOpen = getUnifiedPanelDimensions(true, false);

  assert.equal(dockedCollapsed.width, UNIFIED_PANEL_WIDTH_PX);
  assert.equal(dockedCollapsed.height, UNIFIED_PANEL_HEIGHT_COLLAPSED_PX);
  assert.equal(dockedOpen.width, UNIFIED_PANEL_WIDTH_PX);
  assert.equal(dockedOpen.height, UNIFIED_PANEL_HEIGHT_DOCK_OPEN_PX);
  assert.equal(dockedOpen.borderRadius, 26);
  assert.equal(floatingOpen.borderRadius, 30);
  // Leaves >= 20px vertical margin inside the 360px window (even with 6px floating top offset) for liquid wave bleed
  assert.ok(dockedOpen.height + 16 <= 360);
  assert.ok(floatingOpen.height + 6 + 16 <= 360);
});

test("shouldCollapseOnWindowBlur blocks collapse during tab switch or when cursor is inside notch", () => {
  // Active tab-switch grace window -> false
  assert.equal(shouldCollapseOnWindowBlur(1000, 1450, false, false), false);
  // Cursor still inside notch -> false
  assert.equal(shouldCollapseOnWindowBlur(2000, 1450, true, false), false);
  // Eyedropper active -> false
  assert.equal(shouldCollapseOnWindowBlur(2000, 0, false, true), false);
  // Genuine click on external window outside notch after grace window -> true
  assert.equal(shouldCollapseOnWindowBlur(2000, 1450, false, false), true);
  assert.equal(shouldCollapseOnWindowBlur(1450, 1450, false, false), true);
});

test("bottom taskbar layout computes exact insets, wake-strip clearance, and sync_hide behavior", () => {
  assert.equal(isBottomIslandPosition("taskbar_left"), true);
  assert.equal(isBottomIslandPosition("taskbar_right"), true);
  assert.equal(isBottomIslandPosition("top_center"), false);
  assert.equal(getIslandHorizontalAlign("taskbar_left"), "left");
  assert.equal(getIslandHorizontalAlign("taskbar_right"), "right");
  assert.equal(getIslandHorizontalAlign("top_center"), "center");
  assert.equal(clampHorizontalOffsetPx(999), 240);
  assert.equal(clampHorizontalOffsetPx(-999), -240);

  const base = {
    position: "taskbar_right" as const,
    notchStyle: "floating" as const,
    islandState: "COMPACT" as const,
    compactHeightPx: 38,
    taskbarThicknessPx: 48,
    isTaskbarAutoHide: false,
    isTaskbarRevealed: true,
    taskbarAutoHideBehavior: "float_dodge" as const,
    isHovered: false,
    hasUrgentOverlay: false,
  };

  assert.equal(computeBottomTaskbarInsetPx(base), 5);
  assert.equal(
    computeBottomTaskbarInsetPx({ ...base, notchStyle: "docked" }),
    0,
  );
  assert.equal(
    computeBottomTaskbarInsetPx({ ...base, islandState: "EXPANDED" }),
    56,
  );
  assert.equal(
    computeBottomTaskbarInsetPx({
      ...base,
      isTaskbarAutoHide: true,
      isTaskbarRevealed: false,
    }),
    6,
  );
  assert.equal(
    shouldSyncHideForTaskbar({
      ...base,
      isTaskbarAutoHide: true,
      isTaskbarRevealed: false,
      taskbarAutoHideBehavior: "float_dodge",
    }),
    false,
  );
  assert.equal(
    shouldSyncHideForTaskbar({
      ...base,
      isTaskbarAutoHide: true,
      isTaskbarRevealed: false,
      taskbarAutoHideBehavior: "sync_hide",
    }),
    true,
  );
  assert.equal(
    shouldSyncHideForTaskbar({
      ...base,
      isTaskbarAutoHide: true,
      isTaskbarRevealed: false,
      taskbarAutoHideBehavior: "sync_hide",
      hasUrgentOverlay: true,
    }),
    false,
  );

  const bottomClip = buildBottomDockedNotchClipPath(220, 32, 20, 12);
  assert.ok(bottomClip.startsWith("M 0 32 A 12 12"));
  assert.ok(bottomClip.endsWith("Z"));
});

test("snapDragPointToAnchor snaps docked notch to 4 edges with center detent and preserves floating pos", () => {
  const mon = { left: 0, top: 0, right: 1920, bottom: 1080 };

  // Docked near top center (within 24px detent -> 0.5)
  const topSnap = snapDragPointToAnchor(972, 40, mon, "docked");
  assert.equal(topSnap.dockEdge, "top");
  assert.equal(topSnap.edgeOffsetRatio, 0.5);
  assert.equal(topSnap.floatingPos, null);

  // Docked near bottom right
  const bottomSnap = snapDragPointToAnchor(1600, 1050, mon, "docked");
  assert.equal(bottomSnap.dockEdge, "bottom");
  assert.ok(bottomSnap.edgeOffsetRatio > 0.75);
  assert.equal(bottomSnap.floatingPos, null);

  // Docked near left center
  const leftSnap = snapDragPointToAnchor(30, 548, mon, "docked");
  assert.equal(leftSnap.dockEdge, "left");
  assert.equal(leftSnap.edgeOffsetRatio, 0.5);

  // Docked near right edge
  const rightSnap = snapDragPointToAnchor(1890, 320, mon, "docked");
  assert.equal(rightSnap.dockEdge, "right");
  assert.ok(rightSnap.edgeOffsetRatio > 0.25 && rightSnap.edgeOffsetRatio < 0.35);

  // Floating pill preserves free (xRatio, yRatio)
  const floatSnap = snapDragPointToAnchor(1440, 720, mon, "floating");
  assert.ok(floatSnap.floatingPos !== null);
  assert.ok(Math.abs(floatSnap.floatingPos.xRatio - 0.75) < 0.01);
  assert.ok(Math.abs(floatSnap.floatingPos.yRatio - 0.667) < 0.01);
});

test("buildDockedNotchClipPathForEdge emits valid closed paths for all 4 edges", () => {
  for (const edge of ["top", "bottom", "left", "right"] as const) {
    const path = buildDockedNotchClipPathForEdge(edge, 180, 44, 18, 12);
    assert.ok(path.startsWith("M "));
    assert.ok(path.endsWith("Z"));
    assert.ok(!path.includes("NaN"));
  }
});
