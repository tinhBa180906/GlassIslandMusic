import test from "node:test";
import assert from "node:assert/strict";
import {
  detectMeetingProvider,
  formatElapsedMmSs,
  formatBytesCompact,
  shouldTrackDownload,
  buildDownloadActivityPayload,
  buildMeetingActivityPayload,
} from "./logic.js";

test("detectMeetingProvider recognizes active Meet, Zoom, and Teams tabs and ignores homepages", () => {
  assert.deepEqual(
    detectMeetingProvider("https://meet.google.com/abc-defg-hij", "Standup"),
    { provider: "Google Meet", key: "google-meet" },
  );
  assert.equal(detectMeetingProvider("https://meet.google.com/"), null);
  assert.equal(detectMeetingProvider("https://meet.google.com/landing"), null);

  assert.deepEqual(
    detectMeetingProvider("https://us05web.zoom.us/wc/123456789/join"),
    { provider: "Zoom", key: "zoom" },
  );
  assert.deepEqual(
    detectMeetingProvider("https://zoom.us/j/987654321"),
    { provider: "Zoom", key: "zoom" },
  );
  assert.equal(detectMeetingProvider("https://zoom.us/pricing"), null);

  assert.deepEqual(
    detectMeetingProvider(
      "https://teams.microsoft.com/v2/#/meetup-join/19:meeting",
      "Sprint Review - Microsoft Teams",
    ),
    { provider: "Teams", key: "teams" },
  );
  assert.equal(detectMeetingProvider("https://github.com/openai"), null);
});

test("formatElapsedMmSs and formatBytesCompact format durations and sizes cleanly", () => {
  assert.equal(formatElapsedMmSs(0), "00:00");
  assert.equal(formatElapsedMmSs(259_000), "04:19");
  assert.equal(formatElapsedMmSs(3_912_000), "1:05:12");

  assert.equal(formatBytesCompact(42.5 * 1024 * 1024), "42.5 MB");
  assert.equal(formatBytesCompact(1.24 * 1024 * 1024 * 1024), "1.24 GB");
});

test("shouldTrackDownload filters by minBytes or >=3s elapsed duration", () => {
  const minBytes = 5 * 1024 * 1024;
  assert.equal(
    shouldTrackDownload(
      { state: "in_progress", totalBytes: 1024 * 1024, bytesReceived: 512 * 1024 },
      minBytes,
      1200,
    ),
    false,
  );
  assert.equal(
    shouldTrackDownload(
      { state: "in_progress", totalBytes: 10 * 1024 * 1024, bytesReceived: 1024 },
      minBytes,
      200,
    ),
    true,
  );
  assert.equal(
    shouldTrackDownload(
      { state: "in_progress", totalBytes: 0, bytesReceived: 200_000 },
      minBytes,
      3500,
    ),
    true,
  );
  assert.equal(
    shouldTrackDownload(
      { state: "complete", totalBytes: 50 * 1024 * 1024, bytesReceived: 50 * 1024 * 1024 },
      minBytes,
      5000,
    ),
    false,
  );
});

test("buildDownloadActivityPayload and buildMeetingActivityPayload emit valid Live Activities schemas", () => {
  const dl = buildDownloadActivityPayload({
    id: 42,
    filename: "C:\\Users\\Demo\\Downloads\\ubuntu-24.04.iso",
    totalBytes: 100 * 1024 * 1024,
    bytesReceived: 50 * 1024 * 1024,
    state: "in_progress",
  });
  assert.equal(dl.id, "browser-dl-42");
  assert.equal(dl.source, "browser");
  assert.equal(dl.icon, "download");
  assert.equal(dl.title, "ubuntu-24.04.iso");
  assert.equal(dl.progress, 50);
  assert.equal(dl.statusText, "50%");
  assert.equal(dl.priority, 72);

  const done = buildDownloadActivityPayload({
    id: 42,
    filename: "ubuntu-24.04.iso",
    totalBytes: 100 * 1024 * 1024,
    bytesReceived: 100 * 1024 * 1024,
    state: "complete",
  });
  assert.equal(done.state, "success");
  assert.equal(done.progress, 100);
  assert.equal(done.ttlSeconds, 5);

  const meet = buildMeetingActivityPayload({
    tabId: 9,
    provider: "Google Meet",
    title: "Weekly Sync - Google Meet",
    elapsedMs: 14 * 60_000 + 22_000,
  });
  assert.equal(meet.id, "browser-meet-9");
  assert.equal(meet.icon, "calendar");
  assert.equal(meet.title, "Google Meet · 14:22");
  assert.equal(meet.subtitle, "Weekly Sync");
  assert.equal(meet.priority, 68);
});
