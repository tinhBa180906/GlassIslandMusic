/**
 * Pure ES Module helpers for the GlassIsland Chrome / Edge MV3 Extension.
 * Zero `chrome.*` globals so it can be unit-tested directly with `node --test`.
 */

const GOOGLE_MEET_CODE_RE = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:\/|$)/i;

/**
 * Detects whether a browser tab URL/title represents an active online meeting.
 * @param {string} urlStr
 * @param {string} [title]
 * @returns {{ provider: string, key: string } | null}
 */
export function detectMeetingProvider(urlStr, title = "") {
  if (typeof urlStr !== "string" || !urlStr.trim()) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  // Google Meet active room (excludes homepage `/` and `/landing`)
  if (host === "meet.google.com") {
    if (GOOGLE_MEET_CODE_RE.test(pathname)) {
      return { provider: "Google Meet", key: "google-meet" };
    }
    return null;
  }

  // Zoom Web client / join links
  if (host === "zoom.us" || host.endsWith(".zoom.us")) {
    if (/^\/(wc|j|s)\//i.test(pathname)) {
      return { provider: "Zoom", key: "zoom" };
    }
    return null;
  }

  // Microsoft Teams Web (meeting/call indicator in hash, path, or title)
  if (host === "teams.microsoft.com" || host === "teams.live.com") {
    const combined = `${pathname} ${parsed.hash} ${title}`.toLowerCase();
    if (
      combined.includes("meeting") ||
      combined.includes("call") ||
      combined.includes("meetup-join") ||
      combined.includes("light-meetings")
    ) {
      return { provider: "Teams", key: "teams" };
    }
    return null;
  }

  return null;
}

/**
 * Formats an elapsed duration in milliseconds as `MM:SS` or `H:MM:SS`.
 * @param {number} elapsedMs
 * @returns {string}
 */
export function formatElapsedMmSs(elapsedMs) {
  const totalSec = Math.max(0, Math.floor((Number(elapsedMs) || 0) / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Formats byte counts cleanly (`KB`, `MB`, `GB`).
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytesCompact(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) {
    return "0 KB";
  }
  const KB = 1024;
  const MB = 1024 * 1024;
  const GB = 1024 * 1024 * 1024;
  if (n >= GB) return `${(n / GB).toFixed(2)} GB`;
  if (n >= MB) return `${(n / MB).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / KB))} KB`;
}

/**
 * Extracts a clean basename from a download filename or URL.
 * @param {string} raw
 * @returns {string}
 */
export function extractFileName(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    return "Download";
  }
  const normalized = raw.replace(/\\/g, "/");
  const base = normalized.split("/").pop() || "Download";
  return base.length <= 42 ? base : `${base.slice(0, 41)}…`;
}

/**
 * Determines whether an active browser download should be surfaced on the notch.
 * @param {{ state?: string, totalBytes?: number, bytesReceived?: number }} item
 * @param {number} minBytes
 * @param {number} elapsedMs
 * @returns {boolean}
 */
export function shouldTrackDownload(item, minBytes, elapsedMs) {
  if (!item || item.state !== "in_progress") {
    return false;
  }
  const safeMin = Math.max(0, Number(minBytes) || 0);
  const total = Number(item.totalBytes) || 0;
  const received = Number(item.bytesReceived) || 0;
  return total >= safeMin || received >= safeMin || Number(elapsedMs) >= 3000;
}

/**
 * Builds a `/v1/activities/upsert` payload for a browser download item.
 */
export function buildDownloadActivityPayload(item) {
  const id = `browser-dl-${item.id}`;
  const title = extractFileName(item.filename || item.url || "Download");
  const total = Number(item.totalBytes) || 0;
  const received = Math.max(0, Number(item.bytesReceived) || 0);
  const state = item.state || "in_progress";

  if (state === "complete") {
    return {
      id,
      source: "browser",
      icon: "download",
      title,
      subtitle: total > 0 ? `${formatBytesCompact(total)} · Complete` : "Download Complete",
      statusText: "Done",
      progress: 100,
      indeterminate: false,
      state: "success",
      accentColor: "#30D158",
      priority: 72,
      ttlSeconds: 5,
    };
  }

  if (state === "interrupted") {
    return {
      id,
      source: "browser",
      icon: "download",
      title,
      subtitle: "Download Interrupted",
      statusText: "Failed",
      progress: null,
      indeterminate: false,
      state: "error",
      accentColor: "#FB7185",
      priority: 72,
      ttlSeconds: 6,
    };
  }

  const hasTotal = total > 0;
  const pct = hasTotal
    ? Math.max(0, Math.min(100, Math.round((received / total) * 100)))
    : null;

  return {
    id,
    source: "browser",
    icon: "download",
    title,
    subtitle: hasTotal
      ? `${formatBytesCompact(received)} / ${formatBytesCompact(total)}`
      : `${formatBytesCompact(received)} downloaded`,
    statusText: pct !== null ? `${pct}%` : formatBytesCompact(received),
    progress: pct,
    indeterminate: !hasTotal,
    state: "active",
    accentColor: "#38BDF8",
    priority: 72,
    ttlSeconds: 10,
  };
}

/**
 * Builds a `/v1/activities/upsert` payload for an active meeting tab.
 */
export function buildMeetingActivityPayload({ tabId, provider, title = "", elapsedMs = 0 }) {
  const elapsed = formatElapsedMmSs(elapsedMs);
  const cleanTitle = String(title || "")
    .replace(/\s*[-–|]\s*(Google Meet|Zoom|Microsoft Teams).*$/i, "")
    .trim();

  return {
    id: `browser-meet-${tabId}`,
    source: "browser",
    icon: "calendar",
    title: `${provider} · ${elapsed}`,
    subtitle: cleanTitle || "Live Meeting",
    statusText: elapsed,
    progress: null,
    indeterminate: false,
    state: "active",
    accentColor: "#30D158",
    priority: 68,
    ttlSeconds: 15,
  };
}
