#!/usr/bin/env node
/**
 * GlassIsland Music — Zero-Dependency Local Live Activities CLI (`FEAT-3.8.0`).
 * Uses only Node.js built-ins (`fetch`, `node:child_process`).
 * Target loopback endpoint: `http://127.0.0.1:17845` (override with `GLASSISLAND_URL`).
 */
import { spawn } from "node:child_process";

const BASE_URL = (process.env.GLASSISLAND_URL || "http://127.0.0.1:17845").replace(
  /\/+$/,
  "",
);

function parseFlags(argv) {
  const flags = {};
  const positional = [];
  let passthrough = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      passthrough = argv.slice(i + 1);
      break;
    }
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = "true";
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional, passthrough };
}

async function postJson(path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.json().catch(() => ({ ok: true }));
}

async function deleteReq(path) {
  const res = await fetch(`${BASE_URL}${path}`, { method: "DELETE" });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json().catch(() => ({ ok: true }));
}

function formatElapsed(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

function printHelp() {
  console.log(`GlassIsland Live Activities CLI (${BASE_URL})

Usage:
  node glassisland.mjs push  --id <id> --title <title> [--subtitle ...] [--progress 0..100] [--status "45%"] [--state active|success|warning|error] [--icon terminal|git|upload|download|calendar|cpu|sparkles|bell] [--source cli] [--accent "#38BDF8"] [--priority 50] [--ttl 300]
  node glassisland.mjs done  --id <id> [--title "Complete"] [--ttl 4]
  node glassisland.mjs clear [--id <id>]
  node glassisland.mjs run   --title "Vite Build" [--icon terminal] [--id job-1] -- <command...>`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "-h" || cmd === "--help") {
    printHelp();
    return;
  }

  const { flags, passthrough } = parseFlags(rest);

  if (cmd === "push") {
    if (!flags.id || !flags.title) {
      console.error("Error: --id and --title are required for `push`.");
      process.exit(1);
    }
    const payload = {
      id: flags.id,
      title: flags.title,
      source: flags.source || "cli",
      subtitle: flags.subtitle,
      statusText: flags.status,
      progress: flags.progress !== undefined ? Number(flags.progress) : null,
      state: flags.state || "active",
      icon: flags.icon || "terminal",
      accentColor: flags.accent,
      priority: flags.priority !== undefined ? Number(flags.priority) : 60,
      ttlSeconds: flags.ttl !== undefined ? Number(flags.ttl) : 300,
    };
    const out = await postJson("/v1/activities/upsert", payload);
    console.log(JSON.stringify(out));
    return;
  }

  if (cmd === "done") {
    if (!flags.id) {
      console.error("Error: --id is required for `done`.");
      process.exit(1);
    }
    const out = await postJson("/v1/activities/upsert", {
      id: flags.id,
      source: flags.source || "cli",
      title: flags.title || "Complete",
      statusText: flags.status || "Done",
      progress: 100,
      state: "success",
      icon: flags.icon || "sparkles",
      accentColor: "#30D158",
      ttlSeconds: flags.ttl !== undefined ? Number(flags.ttl) : 4,
    });
    console.log(JSON.stringify(out));
    return;
  }

  if (cmd === "clear") {
    if (flags.id) {
      await deleteReq(`/v1/activities/${encodeURIComponent(flags.id)}`);
    } else {
      await postJson("/v1/activities/clear", {});
    }
    console.log('{"ok":true}');
    return;
  }

  if (cmd === "run") {
    if (!passthrough || passthrough.length === 0) {
      console.error("Error: provide a command after `--`, e.g. `run --title Build -- npm run build`");
      process.exit(1);
    }
    const id = flags.id || `run-${Date.now()}`;
    const title = flags.title || passthrough.join(" ");
    const icon = flags.icon || "terminal";
    const source = flags.source || "cli";
    const startedAt = Date.now();

    const pushTick = () =>
      postJson("/v1/activities/upsert", {
        id,
        source,
        title,
        subtitle: passthrough.join(" "),
        statusText: formatElapsed(Date.now() - startedAt),
        progress: null,
        state: "active",
        icon,
        ttlSeconds: 30,
      }).catch(() => {});

    await pushTick();
    const ticker = setInterval(() => {
      void pushTick();
    }, 1000);

    const [bin, ...args] = passthrough;
    const child = spawn(bin, args, { stdio: "inherit", shell: true });
    child.on("close", async (code) => {
      clearInterval(ticker);
      const ok = code === 0;
      await postJson("/v1/activities/upsert", {
        id,
        source,
        title: ok ? `${title} · Done` : `${title} · Failed`,
        statusText: formatElapsed(Date.now() - startedAt),
        progress: 100,
        state: ok ? "success" : "error",
        icon,
        accentColor: ok ? "#30D158" : "#FB7185",
        ttlSeconds: 4,
      }).catch(() => {});
      process.exit(code ?? 1);
    });
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
