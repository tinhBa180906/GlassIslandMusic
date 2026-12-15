"use strict";

const TRIVIAL_COMMANDS = new Set([
  "cd",
  "ls",
  "ll",
  "dir",
  "cls",
  "clear",
  "pwd",
  "echo",
  "exit",
  "whoami",
  "history",
]);

/**
 * Returns true if a terminal command line is empty or a trivial interactive
 * navigation/inspection command that should not clutter the notch.
 * @param {string} commandLine
 * @returns {boolean}
 */
function shouldIgnoreTerminalCommand(commandLine) {
  if (typeof commandLine !== "string") {
    return true;
  }
  const trimmed = commandLine.trim();
  if (!trimmed) {
    return true;
  }
  const firstToken = trimmed.split(/\s+/)[0].toLowerCase().replace(/\.exe$/, "");
  return TRIVIAL_COMMANDS.has(firstToken);
}

/**
 * Collapses whitespace and truncates a command string cleanly to <= 40 chars.
 * @param {string} commandLine
 * @returns {string}
 */
function formatCommandLabel(commandLine) {
  if (typeof commandLine !== "string") {
    return "";
  }
  const collapsed = commandLine.trim().replace(/\s+/g, " ");
  if (collapsed.length <= 40) {
    return collapsed;
  }
  return `${collapsed.slice(0, 39)}…`;
}

/**
 * Computes silent offline backoff: 5s -> 15s -> 30s (capped at 30s).
 * @param {number} consecutiveFailures
 * @returns {number}
 */
function computeBackoffMs(consecutiveFailures) {
  if (!Number.isFinite(consecutiveFailures) || consecutiveFailures <= 1) {
    return 5000;
  }
  if (consecutiveFailures === 2) {
    return 15000;
  }
  return 30000;
}

/**
 * Builds a `/v1/activities/upsert` payload for VS Code / Cursor tasks.
 */
function buildTaskPayload({
  id,
  taskName,
  workspaceName = "",
  state = "running",
  exitCode = null,
}) {
  const cleanTask = String(taskName || "Task").trim() || "Task";
  const isRunning = state === "running";
  const failed =
    !isRunning &&
    ((typeof exitCode === "number" && exitCode !== 0) || state === "error");

  return {
    id: String(id || "vscode-task"),
    source: "vscode",
    icon: "terminal",
    title: isRunning
      ? `Task · ${cleanTask}`
      : failed
        ? `Failed · ${cleanTask}`
        : `Done · ${cleanTask}`,
    subtitle: workspaceName ? String(workspaceName).trim() : "VS Code Task",
    statusText: isRunning
      ? "Running"
      : failed
        ? typeof exitCode === "number"
          ? `Exit ${exitCode}`
          : "Failed"
        : "Done",
    progress: isRunning ? null : 100,
    indeterminate: isRunning,
    state: isRunning ? "active" : failed ? "error" : "success",
    accentColor: isRunning ? "#4F6AF5" : failed ? "#FB7185" : "#30D158",
    priority: 75,
    ttlSeconds: isRunning ? 120 : 5,
  };
}

/**
 * Builds a `/v1/activities/upsert` payload for long-running terminal / AI agent commands.
 */
function buildTerminalPayload({
  id,
  commandLine,
  workspaceName = "",
  state = "running",
  exitCode = null,
}) {
  const label = formatCommandLabel(commandLine) || "Command";
  const isRunning = state === "running";
  const failed =
    !isRunning &&
    ((typeof exitCode === "number" && exitCode !== 0) || state === "error");

  return {
    id: String(id || "vscode-term"),
    source: "vscode",
    icon: "terminal",
    title: label,
    subtitle: workspaceName ? `${workspaceName} · Terminal` : "Terminal Command",
    statusText: isRunning
      ? "Running"
      : failed
        ? typeof exitCode === "number"
          ? `Exit ${exitCode}`
          : "Failed"
        : "Done",
    progress: isRunning ? null : 100,
    indeterminate: isRunning,
    state: isRunning ? "active" : failed ? "error" : "success",
    accentColor: isRunning ? "#38BDF8" : failed ? "#FB7185" : "#30D158",
    priority: 70,
    ttlSeconds: isRunning ? 120 : 5,
  };
}

/**
 * Builds a `/v1/activities/upsert` payload for workspace compiler diagnostics.
 * Returns `null` when `errorCount <= 0` so the caller can dismiss cleanly.
 */
function buildDiagnosticsPayload({
  workspaceName = "",
  errorCount = 0,
  warningCount = 0,
  topFileName = "",
}) {
  if (!Number.isFinite(errorCount) || errorCount <= 0) {
    return null;
  }
  const errLabel = errorCount === 1 ? "1 error" : `${errorCount} errors`;
  const subtitleParts = [];
  if (topFileName) subtitleParts.push(String(topFileName).trim());
  if (warningCount > 0) {
    subtitleParts.push(
      warningCount === 1 ? "1 warning" : `${warningCount} warnings`,
    );
  }
  if (subtitleParts.length === 0 && workspaceName) {
    subtitleParts.push(String(workspaceName).trim());
  }

  return {
    id: "vscode-diagnostics",
    source: "vscode",
    icon: "bell",
    title: `VS Code · ${errLabel}`,
    subtitle: subtitleParts.join(" · ") || "Workspace Diagnostics",
    statusText: `${errorCount} err`,
    progress: null,
    indeterminate: false,
    state: "error",
    accentColor: "#FB7185",
    priority: 45,
    ttlSeconds: 25,
  };
}

/**
 * Builds a `/v1/activities/upsert` payload for an active debug session.
 */
function buildDebugPayload({ id, sessionName, workspaceName = "" }) {
  const cleanName = String(sessionName || "Debug").trim() || "Debug";
  return {
    id: String(id || "vscode-debug"),
    source: "vscode",
    icon: "cpu",
    title: `Debugging · ${cleanName}`,
    subtitle: workspaceName ? String(workspaceName).trim() : "Debug Session",
    statusText: "Debug",
    progress: null,
    indeterminate: true,
    state: "active",
    accentColor: "#A855F7",
    priority: 65,
    ttlSeconds: 180,
  };
}

module.exports = {
  shouldIgnoreTerminalCommand,
  formatCommandLabel,
  computeBackoffMs,
  buildTaskPayload,
  buildTerminalPayload,
  buildDiagnosticsPayload,
  buildDebugPayload,
};
