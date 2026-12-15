"use strict";

const http = require("node:http");
const path = require("node:path");
const vscode = require("vscode");
const {
  shouldIgnoreTerminalCommand,
  computeBackoffMs,
  buildTaskPayload,
  buildTerminalPayload,
  buildDiagnosticsPayload,
  buildDebugPayload,
} = require("./logic");

const REQUEST_TIMEOUT_MS = 1500;
const HEARTBEAT_INTERVAL_MS = 25000;
const DIAGNOSTICS_DEBOUNCE_MS = 800;

/** @type {Set<string>} */
const activeActivityIds = new Set();
/** @type {Map<string, object>} */
const heartbeatPayloads = new Map();
/** @type {Map<object, { id: string, taskName: string, workspaceName: string }>} */
const activeTasks = new Map();
/** @type {Map<object, { id: string, commandLine: string, workspaceName: string, timer: NodeJS.Timeout | null, surfaced: boolean }>} */
const activeShellExecutions = new Map();
/** @type {Map<string, string>} */
const activeDebugIds = new Map();

let statusBarItem = null;
let heartbeatTimer = null;
let diagnosticsTimer = null;
let consecutiveFailures = 0;
let backoffUntilMs = 0;
let isConnected = false;
let seqCounter = 0;

function getConfig() {
  const cfg = vscode.workspace.getConfiguration("glassisland");
  return {
    endpoint: String(cfg.get("endpoint", "http://127.0.0.1:17845")).replace(
      /\/+$/,
      "",
    ),
    enabled: Boolean(cfg.get("enabled", true)),
    trackTasks: Boolean(cfg.get("trackTasks", true)),
    trackTerminalCommands: Boolean(cfg.get("trackTerminalCommands", true)),
    terminalMinDurationMs: Math.max(
      500,
      Number(cfg.get("terminalMinDurationMs", 2000)) || 2000,
    ),
    trackDiagnostics: Boolean(cfg.get("trackDiagnostics", true)),
    trackDebugSessions: Boolean(cfg.get("trackDebugSessions", true)),
  };
}

function getWorkspaceName() {
  return vscode.workspace.name || "";
}

function updateStatusBar() {
  if (!statusBarItem) return;
  const cfg = getConfig();
  if (!cfg.enabled) {
    statusBarItem.text = "$(circle-slash) GlassIsland: Paused";
    statusBarItem.tooltip = "GlassIsland Live Activities is paused in settings";
    return;
  }
  statusBarItem.text = isConnected
    ? "$(pulse) GlassIsland: Live"
    : "$(radio-tower) GlassIsland: Offline";
  statusBarItem.tooltip = isConnected
    ? `Connected to ${cfg.endpoint}`
    : `Waiting for GlassIsland Music at ${cfg.endpoint}`;
}

/**
 * Lightweight zero-dependency HTTP client with 1500ms timeout and silent backoff.
 */
function sendHttpRequest(method, urlPath, bodyObj, force = false) {
  const cfg = getConfig();
  if (!cfg.enabled && !force) {
    return Promise.resolve(false);
  }
  const now = Date.now();
  if (!force && now < backoffUntilMs) {
    return Promise.resolve(false);
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(`${cfg.endpoint}${urlPath}`);
  } catch {
    return Promise.resolve(false);
  }

  const payload = bodyObj ? JSON.stringify(bodyObj) : null;

  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || 80,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method,
        timeout: REQUEST_TIMEOUT_MS,
        headers: payload
          ? {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(payload),
            }
          : {},
      },
      (res) => {
        res.resume();
        const ok =
          typeof res.statusCode === "number" &&
          res.statusCode >= 200 &&
          res.statusCode < 300;
        if (ok) {
          consecutiveFailures = 0;
          backoffUntilMs = 0;
          if (!isConnected) {
            isConnected = true;
            updateStatusBar();
          }
        }
        resolve(ok);
      },
    );

    const handleFailure = () => {
      consecutiveFailures += 1;
      backoffUntilMs = Date.now() + computeBackoffMs(consecutiveFailures);
      if (isConnected) {
        isConnected = false;
        updateStatusBar();
      }
      resolve(false);
    };

    req.on("timeout", () => {
      req.destroy();
      handleFailure();
    });
    req.on("error", handleFailure);

    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

async function pushActivity(payload, keepHeartbeat = false, force = false) {
  activeActivityIds.add(payload.id);
  if (keepHeartbeat) {
    heartbeatPayloads.set(payload.id, payload);
  } else {
    heartbeatPayloads.delete(payload.id);
  }
  return sendHttpRequest("POST", "/v1/activities/upsert", payload, force);
}

async function dismissActivity(id, force = false) {
  activeActivityIds.delete(id);
  heartbeatPayloads.delete(id);
  return sendHttpRequest(
    "DELETE",
    `/v1/activities/${encodeURIComponent(id)}`,
    null,
    force,
  );
}

async function clearTrackedActivities() {
  const ids = Array.from(activeActivityIds);
  activeActivityIds.clear();
  heartbeatPayloads.clear();
  await Promise.all(
    ids.map((id) =>
      sendHttpRequest(
        "DELETE",
        `/v1/activities/${encodeURIComponent(id)}`,
        null,
        true,
      ),
    ),
  );
}

function scheduleDiagnosticsSync() {
  if (diagnosticsTimer) {
    clearTimeout(diagnosticsTimer);
  }
  diagnosticsTimer = setTimeout(() => {
    diagnosticsTimer = null;
    const cfg = getConfig();
    if (!cfg.enabled || !cfg.trackDiagnostics) {
      return;
    }
    const all = vscode.languages.getDiagnostics();
    let errorCount = 0;
    let warningCount = 0;
    let topFileName = "";
    let topFileErrors = 0;

    for (const [uri, list] of all) {
      let fileErrors = 0;
      for (const diag of list) {
        if (diag.severity === vscode.DiagnosticSeverity.Error) {
          errorCount += 1;
          fileErrors += 1;
        } else if (diag.severity === vscode.DiagnosticSeverity.Warning) {
          warningCount += 1;
        }
      }
      if (fileErrors > topFileErrors) {
        topFileErrors = fileErrors;
        topFileName = path.basename(uri.fsPath || uri.path || "");
      }
    }

    const payload = buildDiagnosticsPayload({
      workspaceName: getWorkspaceName(),
      errorCount,
      warningCount,
      topFileName,
    });
    if (payload) {
      void pushActivity(payload, true);
    } else if (activeActivityIds.has("vscode-diagnostics")) {
      void dismissActivity("vscode-diagnostics");
    }
  }, DIAGNOSTICS_DEBOUNCE_MS);
}

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100,
  );
  statusBarItem.command = "glassisland.openQuickMenu";
  updateStatusBar();
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);

  // Silent initial health probe
  void sendHttpRequest("GET", "/v1/health", null, true);

  // Heartbeat keeps long-running tasks/debug sessions fresh before TTL expires
  heartbeatTimer = setInterval(() => {
    if (heartbeatPayloads.size === 0) return;
    for (const payload of heartbeatPayloads.values()) {
      void sendHttpRequest("POST", "/v1/activities/upsert", payload);
    }
  }, HEARTBEAT_INTERVAL_MS);

  context.subscriptions.push(
    vscode.commands.registerCommand("glassisland.openQuickMenu", async () => {
      const choice = await vscode.window.showQuickPick(
        [
          { label: "$(beaker) Send Test Activity", action: "test" },
          { label: "$(clear-all) Clear IDE Activities", action: "clear" },
          { label: "$(gear) Open GlassIsland Settings", action: "settings" },
        ],
        { placeHolder: "GlassIsland Live Activities" },
      );
      if (!choice) return;
      if (choice.action === "test") {
        await vscode.commands.executeCommand("glassisland.testConnection");
      } else if (choice.action === "clear") {
        await vscode.commands.executeCommand("glassisland.clearActivities");
      } else if (choice.action === "settings") {
        await vscode.commands.executeCommand(
          "workbench.action.openSettings",
          "glassisland",
        );
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "glassisland.testConnection",
      async () => {
        const ok = await pushActivity(
          {
            id: "vscode-test-ping",
            source: "vscode",
            icon: "sparkles",
            title: "VS Code Connected",
            subtitle: getWorkspaceName() || "GlassIsland Extension Ready",
            statusText: "Live",
            progress: 100,
            indeterminate: false,
            state: "success",
            accentColor: "#30D158",
            priority: 80,
            ttlSeconds: 6,
          },
          false,
          true,
        );
        if (ok) {
          vscode.window.setStatusBarMessage(
            "GlassIsland: Test activity sent!",
            3000,
          );
        } else {
          vscode.window.setStatusBarMessage(
            "GlassIsland: Could not reach 127.0.0.1:17845 (is GlassIsland Music running?)",
            4000,
          );
        }
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "glassisland.clearActivities",
      async () => {
        await clearTrackedActivities();
        vscode.window.setStatusBarMessage(
          "GlassIsland: Cleared IDE activities",
          2500,
        );
      },
    ),
  );

  // 1. Tasks & Builds
  context.subscriptions.push(
    vscode.tasks.onDidStartTask((e) => {
      const cfg = getConfig();
      if (!cfg.enabled || !cfg.trackTasks) return;
      seqCounter += 1;
      const id = `vscode-task-${seqCounter}`;
      const taskName = e.execution.task.name || "Task";
      const workspaceName = getWorkspaceName();
      activeTasks.set(e.execution, { id, taskName, workspaceName });
      const payload = buildTaskPayload({
        id,
        taskName,
        workspaceName,
        state: "running",
      });
      void pushActivity(payload, true);
    }),
  );

  context.subscriptions.push(
    vscode.tasks.onDidEndTaskProcess((e) => {
      const info = activeTasks.get(e.execution);
      if (!info) return;
      activeTasks.delete(e.execution);
      const payload = buildTaskPayload({
        id: info.id,
        taskName: info.taskName,
        workspaceName: info.workspaceName,
        state: e.exitCode && e.exitCode !== 0 ? "error" : "done",
        exitCode: typeof e.exitCode === "number" ? e.exitCode : 0,
      });
      void pushActivity(payload, false);
    }),
  );

  context.subscriptions.push(
    vscode.tasks.onDidEndTask((e) => {
      const info = activeTasks.get(e.execution);
      if (!info) return;
      activeTasks.delete(e.execution);
      const payload = buildTaskPayload({
        id: info.id,
        taskName: info.taskName,
        workspaceName: info.workspaceName,
        state: "done",
        exitCode: 0,
      });
      void pushActivity(payload, false);
    }),
  );

  // 2. Terminal & AI Agent Shell Execution (feature-guarded for VS Code 1.93+ / Cursor)
  if (typeof vscode.window.onDidStartTerminalShellExecution === "function") {
    context.subscriptions.push(
      vscode.window.onDidStartTerminalShellExecution((e) => {
        const cfg = getConfig();
        if (!cfg.enabled || !cfg.trackTerminalCommands) return;
        const commandLine = e.execution?.commandLine?.value || "";
        if (shouldIgnoreTerminalCommand(commandLine)) return;

        seqCounter += 1;
        const id = `vscode-term-${seqCounter}`;
        const workspaceName = getWorkspaceName();
        const entry = {
          id,
          commandLine,
          workspaceName,
          timer: null,
          surfaced: false,
        };
        entry.timer = setTimeout(() => {
          entry.timer = null;
          entry.surfaced = true;
          const payload = buildTerminalPayload({
            id: entry.id,
            commandLine: entry.commandLine,
            workspaceName: entry.workspaceName,
            state: "running",
          });
          void pushActivity(payload, true);
        }, cfg.terminalMinDurationMs);

        activeShellExecutions.set(e.execution, entry);
      }),
    );
  }

  if (typeof vscode.window.onDidEndTerminalShellExecution === "function") {
    context.subscriptions.push(
      vscode.window.onDidEndTerminalShellExecution((e) => {
        const entry = activeShellExecutions.get(e.execution);
        if (!entry) return;
        activeShellExecutions.delete(e.execution);
        if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        if (!entry.surfaced) return;

        const payload = buildTerminalPayload({
          id: entry.id,
          commandLine: entry.commandLine,
          workspaceName: entry.workspaceName,
          state: e.exitCode && e.exitCode !== 0 ? "error" : "done",
          exitCode: typeof e.exitCode === "number" ? e.exitCode : 0,
        });
        void pushActivity(payload, false);
      }),
    );
  }

  // 3. Workspace Compiler Diagnostics (debounced 800ms)
  context.subscriptions.push(
    vscode.languages.onDidChangeDiagnostics(() => {
      scheduleDiagnosticsSync();
    }),
  );

  // 4. Debug Sessions
  context.subscriptions.push(
    vscode.debug.onDidStartDebugSession((session) => {
      const cfg = getConfig();
      if (!cfg.enabled || !cfg.trackDebugSessions) return;
      seqCounter += 1;
      const id = `vscode-debug-${seqCounter}`;
      activeDebugIds.set(session.id, id);
      const payload = buildDebugPayload({
        id,
        sessionName: session.name,
        workspaceName: getWorkspaceName(),
      });
      void pushActivity(payload, true);
    }),
  );

  context.subscriptions.push(
    vscode.debug.onDidTerminateDebugSession((session) => {
      const id = activeDebugIds.get(session.id);
      if (!id) return;
      activeDebugIds.delete(session.id);
      void dismissActivity(id);
    }),
  );

  // React to config updates
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("glassisland")) {
        updateStatusBar();
      }
    }),
  );
}

async function deactivate() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (diagnosticsTimer) {
    clearTimeout(diagnosticsTimer);
    diagnosticsTimer = null;
  }
  for (const entry of activeShellExecutions.values()) {
    if (entry.timer) clearTimeout(entry.timer);
  }
  activeShellExecutions.clear();
  await clearTrackedActivities();
}

module.exports = {
  activate,
  deactivate,
};
