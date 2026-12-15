"use strict";

const statusBadge = document.getElementById("statusBadge");
const statusText = document.getElementById("statusText");
const activeCountLabel = document.getElementById("activeCountLabel");
const trackDownloadsEl = document.getElementById("trackDownloads");
const trackMeetingsEl = document.getElementById("trackMeetings");
const trackAudibleTabsEl = document.getElementById("trackAudibleTabs");
const minMbButtons = Array.from(
  document.querySelectorAll("#minMbGroup .pill-btn"),
);
const testPingBtn = document.getElementById("testPingBtn");

let currentSettings = {
  trackDownloads: true,
  minDownloadMb: 5,
  trackMeetings: true,
  trackAudibleTabs: false,
};

function renderStatus(connected, activeCount) {
  statusBadge.classList.toggle("online", Boolean(connected));
  statusBadge.classList.toggle("offline", !connected);
  statusText.textContent = connected
    ? "Connected · 17845"
    : "GlassIsland Offline";
  activeCountLabel.textContent = `${activeCount} active`;
}

function renderSettings(settings) {
  currentSettings = { ...currentSettings, ...settings };
  trackDownloadsEl.checked = Boolean(currentSettings.trackDownloads);
  trackMeetingsEl.checked = Boolean(currentSettings.trackMeetings);
  trackAudibleTabsEl.checked = Boolean(currentSettings.trackAudibleTabs);
  for (const btn of minMbButtons) {
    const mb = Number(btn.dataset.mb);
    btn.classList.toggle("active", mb === Number(currentSettings.minDownloadMb));
  }
}

function pushSettingsPatch(patch) {
  renderSettings(patch);
  chrome.runtime.sendMessage({
    type: "SETTINGS_UPDATED",
    settings: currentSettings,
  });
}

trackDownloadsEl.addEventListener("change", () =>
  pushSettingsPatch({ trackDownloads: trackDownloadsEl.checked }),
);
trackMeetingsEl.addEventListener("change", () =>
  pushSettingsPatch({ trackMeetings: trackMeetingsEl.checked }),
);
trackAudibleTabsEl.addEventListener("change", () =>
  pushSettingsPatch({ trackAudibleTabs: trackAudibleTabsEl.checked }),
);

for (const btn of minMbButtons) {
  btn.addEventListener("click", () => {
    pushSettingsPatch({ minDownloadMb: Number(btn.dataset.mb) || 5 });
  });
}

testPingBtn.addEventListener("click", () => {
  testPingBtn.disabled = true;
  testPingBtn.textContent = "Sending...";
  chrome.runtime.sendMessage({ type: "SEND_TEST_PING" }, (resp) => {
    testPingBtn.disabled = false;
    testPingBtn.textContent = resp && resp.ok ? "Sent!" : "Offline";
    if (resp) {
      renderStatus(resp.connected, 0);
    }
    setTimeout(() => {
      testPingBtn.textContent = "Send Test Ping";
    }, 1500);
  });
});

chrome.runtime.sendMessage({ type: "GET_STATUS" }, (resp) => {
  if (!resp) {
    renderStatus(false, 0);
    return;
  }
  renderStatus(resp.connected, resp.activeCount || 0);
  if (resp.settings) {
    renderSettings(resp.settings);
  }
});
