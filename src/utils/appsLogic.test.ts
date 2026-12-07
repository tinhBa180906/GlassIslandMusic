import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanAppDisplayName,
  dedupePinnedApps,
  filterAppsByQuery,
  getAppMonogram,
  reorderPinnedApp,
  type PinnedApp,
} from "./appsLogic.ts";

test("cleanAppDisplayName strips shortcut and executable extensions cleanly", () => {
  assert.equal(cleanAppDisplayName("Visual Studio Code.lnk"), "Visual Studio Code");
  assert.equal(cleanAppDisplayName("  Discord.EXE "), "Discord");
  assert.equal(cleanAppDisplayName("start.cmd"), "start");
  assert.equal(cleanAppDisplayName("Chrome"), "Chrome");
});

test("filterAppsByQuery, dedupePinnedApps, reorderPinnedApp, and getAppMonogram work cleanly", () => {
  const a1: PinnedApp = {
    id: "1",
    name: "Visual Studio Code",
    path: "C:\\Apps\\Code.exe",
    iconDataUrl: null,
    addedAt: 1,
  };
  const a2: PinnedApp = {
    id: "2",
    name: "Google Chrome",
    path: "C:\\Apps\\Chrome.exe",
    iconDataUrl: null,
    addedAt: 2,
  };

  // Dedupe case-insensitively on Windows path
  const withDup = dedupePinnedApps([a1, a2], {
    ...a1,
    id: "dup",
    path: "c:\\apps\\code.exe",
  });
  assert.equal(withDup.length, 2);
  assert.equal(withDup[0]?.id, "1");

  // Filter
  const matched = filterAppsByQuery([a1, a2], "chrome");
  assert.equal(matched.length, 1);
  assert.equal(matched[0]?.name, "Google Chrome");

  // Reorder right and left
  const movedRight = reorderPinnedApp([a1, a2], "1", 1);
  assert.equal(movedRight[0]?.id, "2");
  assert.equal(movedRight[1]?.id, "1");
  const movedBack = reorderPinnedApp(movedRight, "1", -1);
  assert.equal(movedBack[0]?.id, "1");

  // Monogram
  assert.equal(getAppMonogram("Visual Studio Code"), "VS");
  assert.equal(getAppMonogram("Discord"), "DI");
});
