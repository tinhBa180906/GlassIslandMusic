import {
  buildDownloadActivityPayload,
  buildMeetingActivityPayload,
  detectMeetingProvider,
  shouldTrackDownload,
} from "./logic.js";

const DEFAULT_SETTINGS = {
  enabled: true,
  endpoint: "http://127.0.0.1:17845",
  trackDownloads: true,
  minDownloadMb: 5,
  trackMeetings: true,
  trackAudibleTabs: false,
};

const ALARM_MEETING_HEARTBEAT = "glassisland-meeting-heartbeat";

/** @type {Map<number, number>} downloadId -> startedAtMs */
const downloadStartTimes = new Map();
/** @type {Set<number>} downloadIds currently surfaced on GlassIsland */
const surfacedDownloads = new Set();
/** @type {Map<number, { provider: string, title: string, startedAt: number }>} */
const activeMeetings = new Map();
/** @type {Set<number>} audible tab IDs currently surfaced */
const surfacedAudioTabs = new Set();

let downloadPollTimer = null;
let meetingTickTimer = null;
let lastConnected = false;

async function loadSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function apiRequest(method, path, bodyObj = null) {
  const settings = await loadSettings();
  if (!settings.enabled && path !== "/v1/health") {
    return false;
  }
  const base = String(settings.endpoint || DEFAULT_SETTINGS.endpoint).replace(
    /\/+$/,
    "",
  );
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: bodyObj ? { "Content-Type": "application/json" } : undefined,
      body: bodyObj ? JSON.stringify(bodyObj) : undefined,
      signal: controller.signal,
    });
    lastConnected = res.ok;
    return res.ok;
  } catch {
    lastConnected = false;
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function upsertActivity(payload) {
  return apiRequest("POST", "/v1/activities/upsert", payload);
}

async function dismissActivity(id) {
  return apiRequest("DELETE", `/v1/activities/${encodeURIComponent(id)}`);
}

// --- Downloads Tracking ---
async function pollActiveDownloads() {
  const settings = await loadSettings();
  if (!settings.enabled || !settings.trackDownloads) {
    stopDownloadPolling();
    return;
  }
  const items = await chrome.downloads.search({ state: "in_progress" });
  if (items.length === 0) {
    stopDownloadPolling();
    return;
  }
  const minBytes = Math.max(1, Number(settings.minDownloadMb) || 5) * 1024 * 1024;
  const now = Date.now();
  for (const item of items) {
    if (!downloadStartTimes.has(item.id)) {
      downloadStartTimes.set(item.id, now);
    }
    const elapsedMs = now - (downloadStartTimes.get(item.id) || now);
    if (shouldTrackDownload(item, minBytes, elapsedMs)) {
      surfacedDownloads.add(item.id);
      await upsertActivity(buildDownloadActivityPayload(item));
    }
  }
}

function ensureDownloadPolling() {
  if (downloadPollTimer !== null) return;
  downloadPollTimer = setInterval(() => {
    void pollActiveDownloads();
  }, 1000);
}

function stopDownloadPolling() {
  if (downloadPollTimer !== null) {
    clearInterval(downloadPollTimer);
    downloadPollTimer = null;
  }
}

chrome.downloads.onCreated.addListener((item) => {
  downloadStartTimes.set(item.id, Date.now());
  ensureDownloadPolling();
  void pollActiveDownloads();
});

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta.state) return;
  const nextState = delta.state.current;
  if (nextState === "complete" || nextState === "interrupted") {
    const wasSurfaced = surfacedDownloads.has(delta.id);
    surfacedDownloads.delete(delta.id);
    downloadStartTimes.delete(delta.id);
    if (wasSurfaced) {
      void chrome.downloads.search({ id: delta.id }).then((results) => {
        if (results[0]) {
          void upsertActivity(buildDownloadActivityPayload(results[0]));
        }
      });
    }
    void pollActiveDownloads();
  }
});

// --- Meetings & Optional Web Audio Tracking ---
function ensureMeetingTicker() {
  if (meetingTickTimer !== null) return;
  meetingTickTimer = setInterval(() => {
    void pushActiveMeetings();
  }, 5000);
}

function stopMeetingTicker() {
  if (meetingTickTimer !== null) {
    clearInterval(meetingTickTimer);
    meetingTickTimer = null;
  }
}

async function pushActiveMeetings() {
  const settings = await loadSettings();
  if (!settings.enabled || !settings.trackMeetings || activeMeetings.size === 0) {
    stopMeetingTicker();
    return;
  }
  const now = Date.now();
  for (const [tabId, info] of activeMeetings.entries()) {
    await upsertActivity(
      buildMeetingActivityPayload({
        tabId,
        provider: info.provider,
        title: info.title,
        elapsedMs: now - info.startedAt,
      }),
    );
  }
}

async function syncTabState(tab) {
  if (!tab || typeof tab.id !== "number") return;
  const settings = await loadSettings();
  const tabId = tab.id;

  // 1. Meeting detection
  const meeting =
    settings.enabled && settings.trackMeetings
      ? detectMeetingProvider(tab.url || "", tab.title || "")
      : null;

  if (meeting) {
    const existing = activeMeetings.get(tabId);
    const startedAt =
      existing && existing.provider === meeting.provider
        ? existing.startedAt
        : Date.now();
    activeMeetings.set(tabId, {
      provider: meeting.provider,
      title: tab.title || "",
      startedAt,
    });
    ensureMeetingTicker();
    await upsertActivity(
      buildMeetingActivityPayload({
        tabId,
        provider: meeting.provider,
        title: tab.title || "",
        elapsedMs: Date.now() - startedAt,
      }),
    );
  } else if (activeMeetings.has(tabId)) {
    activeMeetings.delete(tabId);
    if (activeMeetings.size === 0) stopMeetingTicker();
    await dismissActivity(`browser-meet-${tabId}`);
  }

  // 2. Optional Web Tab Audio (disabled by default to avoid SMTC collision)
  if (settings.enabled && settings.trackAudibleTabs && tab.audible && !meeting) {
    surfacedAudioTabs.add(tabId);
    await upsertActivity({
      id: `browser-audio-${tabId}`,
      source: "browser",
      icon: "activity",
      title: (tab.title || "Browser Audio").slice(0, 48),
      subtitle: "Web Tab Audio",
      statusText: "Playing",
      progress: null,
      indeterminate: false,
      state: "active",
      accentColor: "#6366F1",
      priority: 35,
      ttlSeconds: 30,
    });
  } else if (surfacedAudioTabs.has(tabId)) {
    surfacedAudioTabs.delete(tabId);
    await dismissActivity(`browser-audio-${tabId}`);
  }
}

async function scanAllTabs() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    await syncTabState(tab);
  }
}

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (
    changeInfo.url !== undefined ||
    changeInfo.title !== undefined ||
    changeInfo.audible !== undefined ||
    changeInfo.status === "complete"
  ) {
    void syncTabState(tab);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeMeetings.has(tabId)) {
    activeMeetings.delete(tabId);
    if (activeMeetings.size === 0) stopMeetingTicker();
    void dismissActivity(`browser-meet-${tabId}`);
  }
  if (surfacedAudioTabs.has(tabId)) {
    surfacedAudioTabs.delete(tabId);
    void dismissActivity(`browser-audio-${tabId}`);
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_MEETING_HEARTBEAT) {
    void scanAllTabs();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_MEETING_HEARTBEAT, { periodInMinutes: 0.5 });
  void scanAllTabs();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM_MEETING_HEARTBEAT, { periodInMinutes: 0.5 });
  void scanAllTabs();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return false;

  if (msg.type === "GET_STATUS") {
    void (async () => {
      const ok = await apiRequest("GET", "/v1/health");
      const settings = await loadSettings();
      sendResponse({
        connected: ok,
        endpoint: settings.endpoint,
        activeCount:
          surfacedDownloads.size + activeMeetings.size + surfacedAudioTabs.size,
        settings,
      });
    })();
    return true;
  }

  if (msg.type === "SEND_TEST_PING") {
    void (async () => {
      const ok = await upsertActivity({
        id: "browser-test-ping",
        source: "browser",
        icon: "sparkles",
        title: "Browser Extension Connected",
        subtitle: "Chrome / Edge MV3 Live Activities",
        statusText: "Live",
        progress: 100,
        indeterminate: false,
        state: "success",
        accentColor: "#30D158",
        priority: 80,
        ttlSeconds: 6,
      });
      sendResponse({ ok, connected: lastConnected });
    })();
    return true;
  }

  if (msg.type === "SETTINGS_UPDATED") {
    void (async () => {
      const next = { ...(await loadSettings()), ...(msg.settings || {}) };
      await chrome.storage.local.set(next);
      if (!next.trackMeetings) {
        for (const tabId of activeMeetings.keys()) {
          await dismissActivity(`browser-meet-${tabId}`);
        }
        activeMeetings.clear();
        stopMeetingTicker();
      }
      if (!next.trackAudibleTabs) {
        for (const tabId of surfacedAudioTabs.values()) {
          await dismissActivity(`browser-audio-${tabId}`);
        }
        surfacedAudioTabs.clear();
      }
      await scanAllTabs();
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});
