import assert from "node:assert/strict";
import test from "node:test";
import {
  classifySystemEventToSplitPill,
  computeSplitPillGeometry,
  interpolateSplitBlob,
  SPLIT_PILL_RADIUS,
  WINDOW_HEIGHT_PX,
  WINDOW_SAFE_RIGHT_EDGE,
} from "./splitPillLogic.ts";

test("computeSplitPillGeometry guarantees zero clipping across COMPACT, EXPANDED, EXTENDED, and PEEK", () => {
  // COMPACT (220x36 centered at x=300, y=24) -> DETACHED at centerX = 438 (136px margin)
  const compact = computeSplitPillGeometry("COMPACT", {
    centerX: 300,
    centerY: 24,
    width: 220,
    height: 36,
  });
  assert.equal(compact.mode, "DETACHED");
  assert.equal(compact.radius, SPLIT_PILL_RADIUS);
  assert.equal(compact.centerX, 438);
  assert.equal(compact.centerY, 24);
  assert.ok(compact.centerX - compact.radius >= 0);
  assert.ok(compact.centerX + compact.radius <= WINDOW_SAFE_RIGHT_EDGE);
  assert.ok(compact.centerY - compact.radius >= 0);
  assert.ok(compact.centerY + compact.radius <= WINDOW_HEIGHT_PX);

  // EXPANDED (420x180 centered at x=300, y=96) -> DETACHED at centerX = 536 (38px margin)
  const expanded = computeSplitPillGeometry("EXPANDED", {
    centerX: 300,
    centerY: 96,
    width: 420,
    height: 180,
  });
  assert.equal(expanded.mode, "DETACHED");
  assert.equal(expanded.centerX, 536);
  assert.equal(expanded.centerY, 34);
  assert.ok(expanded.centerX - expanded.radius >= 0);
  assert.ok(expanded.centerX + expanded.radius <= WINDOW_SAFE_RIGHT_EDGE);
  assert.ok(expanded.centerY - expanded.radius >= 0);
  assert.ok(expanded.centerY + expanded.radius <= WINDOW_HEIGHT_PX);

  // EXTENDED (500x296) -> MUST return INLINE so it never overflows 600px
  const extended = computeSplitPillGeometry("EXTENDED", {
    centerX: 300,
    centerY: 154,
    width: 500,
    height: 296,
  });
  assert.equal(extended.mode, "INLINE");

  // PEEK (80x4) & HIDDEN -> HIDDEN
  assert.equal(
    computeSplitPillGeometry("PEEK", {
      centerX: 300,
      centerY: 8,
      width: 80,
      height: 4,
    }).mode,
    "HIDDEN",
  );
  assert.equal(
    computeSplitPillGeometry("HIDDEN", {
      centerX: 300,
      centerY: 24,
      width: 220,
      height: 36,
    }).mode,
    "HIDDEN",
  );
});

test("interpolateSplitBlob detaches monotonically from tucked inside main edge to target center", () => {
  const b0 = interpolateSplitBlob(390, 418, 24, 18, 0);
  const bMid = interpolateSplitBlob(390, 418, 24, 18, 0.5);
  const b1 = interpolateSplitBlob(390, 418, 24, 18, 1);

  assert.equal(b0.active, 0);
  assert.equal(b0.centerX, 381); // 390 - 9 tucked inside main pill
  assert.ok(bMid.centerX > b0.centerX && bMid.centerX < b1.centerX);
  assert.equal(b1.active, 1);
  assert.equal(b1.centerX, 418);
  assert.equal(b1.centerY, 24);
  assert.equal(b1.radius, 18);
});

test("classifySystemEventToSplitPill maps SPLIT_PILL_TOAST and GLASS_MODE_FALLBACK cleanly", () => {
  const errPill = classifySystemEventToSplitPill({
    kind: "SPLIT_PILL_TOAST",
    message: "Stream failed",
    severity: "ERROR",
  });
  assert.equal(errPill?.kind, "ERROR");
  assert.equal(errPill?.label, "Stream failed");

  const infoPill = classifySystemEventToSplitPill({
    kind: "SPLIT_PILL_TOAST",
    message: "Connected",
    severity: "INFO",
  });
  assert.equal(infoPill?.kind, "INFO");

  const ecoPill = classifySystemEventToSplitPill({
    kind: "GLASS_MODE_FALLBACK",
    message: "Eco active",
    severity: "WARN",
  });
  assert.equal(ecoPill?.kind, "GLASS_ECO");

  const liquidPill = classifySystemEventToSplitPill({
    kind: "GLASS_MODE_FALLBACK",
    message: "Liquid active",
    severity: "INFO",
  });
  assert.equal(liquidPill?.kind, "GLASS_LIQUID");

  assert.equal(
    classifySystemEventToSplitPill({ kind: "FULLSCREEN_ENTER" }),
    null,
  );
});
