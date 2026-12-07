import assert from "node:assert/strict";
import test from "node:test";
import {
  computeNotchHoverIntentMs,
  shouldActivateGhostDodge,
  shouldAutoTuckNotch,
} from "./notchBehavior.ts";

test("shouldAutoTuckNotch tucks only when docked, maximized, compact, and unhovered", () => {
  const base = {
    notchStyle: "docked" as const,
    smartAutoTuck: true,
    islandState: "COMPACT" as const,
    foregroundMaximized: true,
    isHovered: false,
    cursorAtTopReveal: false,
    hasActiveToast: false,
    isGhostDodge: false,
  };
  assert.equal(shouldAutoTuckNotch(base), true);
  assert.equal(
    shouldAutoTuckNotch({ ...base, notchStyle: "floating" }),
    false,
  );
  assert.equal(shouldAutoTuckNotch({ ...base, smartAutoTuck: false }), false);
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
  assert.equal(shouldAutoTuckNotch({ ...base, isGhostDodge: true }), false);
});

test("shouldActivateGhostDodge guards Alt+Space taps and internal Island drags", () => {
  const base = {
    ghostClickThrough: true,
    islandState: "COMPACT" as const,
    altHeldMs: 0,
    leftButtonHeld: false,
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

  // External mouse drag -> true; internal drag inside Island -> false
  assert.equal(
    shouldActivateGhostDodge({ ...base, leftButtonHeld: true }),
    true,
  );
  assert.equal(
    shouldActivateGhostDodge({
      ...base,
      leftButtonHeld: true,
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
