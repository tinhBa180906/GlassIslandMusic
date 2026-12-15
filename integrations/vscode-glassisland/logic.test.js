"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  shouldIgnoreTerminalCommand,
  formatCommandLabel,
  computeBackoffMs,
  buildTaskPayload,
  buildTerminalPayload,
  buildDiagnosticsPayload,
  buildDebugPayload,
} = require("./logic");

test("shouldIgnoreTerminalCommand filters trivial commands and keeps real builds", () => {
  assert.equal(shouldIgnoreTerminalCommand(""), true);
  assert.equal(shouldIgnoreTerminalCommand("   "), true);
  assert.equal(shouldIgnoreTerminalCommand("cd src-tauri"), true);
  assert.equal(shouldIgnoreTerminalCommand("ls -la"), true);
  assert.equal(shouldIgnoreTerminalCommand("DIR"), true);
  assert.equal(shouldIgnoreTerminalCommand("cls"), true);
  assert.equal(shouldIgnoreTerminalCommand("pwd"), true);

  assert.equal(shouldIgnoreTerminalCommand("npm run build"), false);
  assert.equal(shouldIgnoreTerminalCommand("cargo test --release"), false);
  assert.equal(shouldIgnoreTerminalCommand("pytest tests/"), false);
});

test("formatCommandLabel collapses whitespace and truncates cleanly to 40 chars", () => {
  assert.equal(formatCommandLabel("  npm   run   build  "), "npm run build");
  const longCmd =
    "cargo build --release --target x86_64-pc-windows-msvc --locked";
  const formatted = formatCommandLabel(longCmd);
  assert.equal(formatted.length, 40);
  assert.ok(formatted.endsWith("…"));
});

test("buildTaskPayload and buildTerminalPayload emit valid Live Activities payloads", () => {
  const runningTask = buildTaskPayload({
    id: "vscode-task-1",
    taskName: "Vite Build",
    workspaceName: "GlassIslandMusic",
    state: "running",
  });
  assert.equal(runningTask.source, "vscode");
  assert.equal(runningTask.icon, "terminal");
  assert.equal(runningTask.indeterminate, true);
  assert.equal(runningTask.progress, null);
  assert.equal(runningTask.priority, 75);
  assert.equal(runningTask.ttlSeconds, 120);

  const failedTask = buildTaskPayload({
    id: "vscode-task-1",
    taskName: "Vite Build",
    state: "done",
    exitCode: 1,
  });
  assert.equal(failedTask.state, "error");
  assert.equal(failedTask.statusText, "Exit 1");
  assert.equal(failedTask.progress, 100);
  assert.equal(failedTask.ttlSeconds, 5);

  const term = buildTerminalPayload({
    id: "vscode-term-2",
    commandLine: "cargo clippy --all-targets",
    workspaceName: "GlassIslandMusic",
    state: "running",
  });
  assert.equal(term.priority, 70);
  assert.equal(term.state, "active");
  assert.equal(term.indeterminate, true);
});

test("buildDiagnosticsPayload returns null at 0 errors and formats active errors", () => {
  assert.equal(buildDiagnosticsPayload({ errorCount: 0, warningCount: 4 }), null);

  const diag = buildDiagnosticsPayload({
    workspaceName: "GlassIslandMusic",
    errorCount: 3,
    warningCount: 2,
    topFileName: "DynamicIsland.tsx",
  });
  assert.ok(diag);
  assert.equal(diag.id, "vscode-diagnostics");
  assert.equal(diag.title, "VS Code · 3 errors");
  assert.equal(diag.subtitle, "DynamicIsland.tsx · 2 warnings");
  assert.equal(diag.priority, 45);
  assert.equal(diag.ttlSeconds, 25);
});

test("buildDebugPayload and computeBackoffMs behave deterministically", () => {
  const dbg = buildDebugPayload({
    id: "vscode-debug-1",
    sessionName: "Tauri Dev",
    workspaceName: "GlassIslandMusic",
  });
  assert.equal(dbg.title, "Debugging · Tauri Dev");
  assert.equal(dbg.icon, "cpu");
  assert.equal(dbg.priority, 65);
  assert.equal(dbg.ttlSeconds, 180);

  assert.equal(computeBackoffMs(1), 5000);
  assert.equal(computeBackoffMs(2), 15000);
  assert.equal(computeBackoffMs(3), 30000);
  assert.equal(computeBackoffMs(10), 30000);
});
