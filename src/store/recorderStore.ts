import { create } from "zustand";
import {
  recordingAppendChunk,
  recordingFinishFile,
  recordingStartFile,
} from "../ipc";

export type RecordingKind = "video" | "audio";
export type RecordingStatus = "idle" | "recording" | "paused" | "stopping";

export interface SavedRecordingItem {
  id: string;
  kind: RecordingKind;
  fileName: string;
  filePath: string;
  bytesWritten: number;
  durationMs: number;
  createdAtMs: number;
}

interface RecorderStoreState {
  status: RecordingStatus;
  kind: RecordingKind | null;
  includeMicWithScreen: boolean;
  elapsedMs: number;
  bytesWritten: number;
  micLevel: number;
  lastSavedPath: string | null;
  errorMsg: string | null;
  recentRecordings: SavedRecordingItem[];

  setIncludeMicWithScreen: (include: boolean) => void;
  startScreenRecording: () => Promise<void>;
  startVoiceRecording: () => Promise<void>;
  togglePauseRecording: () => void;
  stopRecording: () => Promise<void>;
  clearError: () => void;
}

const RECENT_RECORDINGS_KEY = "glassisland.recent_recordings.v1";

function loadRecentRecordings(): SavedRecordingItem[] {
  try {
    const raw = window.localStorage.getItem(RECENT_RECORDINGS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.slice(0, 10) as SavedRecordingItem[];
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

function saveRecentRecordings(items: SavedRecordingItem[]): void {
  try {
    window.localStorage.setItem(
      RECENT_RECORDINGS_KEY,
      JSON.stringify(items.slice(0, 10)),
    );
  } catch {
    // Ignore storage errors
  }
}

function pickSupportedMime(kind: RecordingKind): string {
  if (typeof MediaRecorder === "undefined") {
    return "";
  }
  const candidates =
    kind === "video"
      ? [
          "video/webm;codecs=vp9,opus",
          "video/webm;codecs=vp8,opus",
          "video/webm;codecs=vp8",
          "video/webm",
        ]
      : ["audio/webm;codecs=opus", "audio/webm"];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

function fileNameFromPath(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}

// Module-level active media handles (never serialized into Zustand)
let activeRecorder: MediaRecorder | null = null;
let activeStreams: MediaStream[] = [];
let activeSessionId: string | null = null;
let pendingWrites: Promise<unknown> = Promise.resolve();
let elapsedInterval: number | null = null;
let lastTickMs = 0;
let audioCtx: AudioContext | null = null;
let micMeterRaf: number | null = null;

function stopMicMeter(): void {
  if (micMeterRaf !== null) {
    window.cancelAnimationFrame(micMeterRaf);
    micMeterRaf = null;
  }
  if (audioCtx) {
    void audioCtx.close().catch(() => {});
    audioCtx = null;
  }
}

function stopElapsedTimer(): void {
  if (elapsedInterval !== null) {
    window.clearInterval(elapsedInterval);
    elapsedInterval = null;
  }
}

function releaseMediaStreams(): void {
  for (const stream of activeStreams) {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
  activeStreams = [];
}

function startMicLevelMeter(stream: MediaStream): void {
  stopMicMeter();
  try {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtxCtor) return;
    const ctx = new AudioCtxCtor();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    audioCtx = ctx;

    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      micMeterRaf = null;
      const st = useRecorderStore.getState();
      if (st.status !== "recording") {
        if (st.micLevel !== 0) {
          useRecorderStore.setState({ micLevel: 0 });
        }
        return;
      }
      analyser.getByteTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i += 1) {
        const centered = ((data[i] ?? 128) - 128) / 128;
        sumSq += centered * centered;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, data.length));
      const level = Math.min(1, rms * 3.4);
      useRecorderStore.setState({ micLevel: level });
      micMeterRaf = window.requestAnimationFrame(tick);
    };
    micMeterRaf = window.requestAnimationFrame(tick);
  } catch {
    // Ignore analyser errors gracefully
  }
}

async function beginRecordingSession(
  kind: RecordingKind,
  combinedStream: MediaStream,
  allStreams: MediaStream[],
  micStreamForMeter: MediaStream | null,
): Promise<void> {
  const session = await recordingStartFile(kind, "webm");
  activeSessionId = session.session_id;
  activeStreams = allStreams;
  pendingWrites = Promise.resolve();

  const mimeType = pickSupportedMime(kind);
  const recorder = mimeType
    ? new MediaRecorder(combinedStream, { mimeType })
    : new MediaRecorder(combinedStream);
  activeRecorder = recorder;

  recorder.ondataavailable = (event: BlobEvent) => {
    const sid = activeSessionId;
    if (!sid || !event.data || event.data.size === 0) {
      return;
    }
    const blob = event.data;
    pendingWrites = pendingWrites
      .then(async () => {
        const buf = await blob.arrayBuffer();
        const bytes = Array.from(new Uint8Array(buf));
        const total = await recordingAppendChunk(sid, bytes);
        useRecorderStore.setState({ bytesWritten: total });
      })
      .catch(() => {
        // Ignore transient write errors on teardown
      });
  };

  recorder.onstop = () => {
    const sid = activeSessionId;
    activeSessionId = null;
    activeRecorder = null;
    stopElapsedTimer();
    stopMicMeter();
    releaseMediaStreams();

    const durationMs = useRecorderStore.getState().elapsedMs;
    void pendingWrites
      .then(async () => {
        if (!sid) return;
        const finished = await recordingFinishFile(sid, false);
        const saved: SavedRecordingItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind,
          fileName: fileNameFromPath(finished.file_path),
          filePath: finished.file_path,
          bytesWritten: finished.bytes_written,
          durationMs,
          createdAtMs: Date.now(),
        };
        const nextRecent = [
          saved,
          ...useRecorderStore.getState().recentRecordings,
        ].slice(0, 10);
        saveRecentRecordings(nextRecent);
        useRecorderStore.setState({
          status: "idle",
          kind: null,
          elapsedMs: 0,
          bytesWritten: 0,
          micLevel: 0,
          lastSavedPath: finished.file_path,
          recentRecordings: nextRecent,
        });
      })
      .catch((err) => {
        useRecorderStore.setState({
          status: "idle",
          kind: null,
          micLevel: 0,
          errorMsg:
            err instanceof Error ? err.message : "Failed to save recording",
        });
      });
  };

  // Auto-stop gracefully if user clicks browser/OS "Stop sharing"
  const videoTrack = combinedStream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack.onended = () => {
      if (useRecorderStore.getState().status !== "idle") {
        void useRecorderStore.getState().stopRecording();
      }
    };
  }

  lastTickMs = Date.now();
  useRecorderStore.setState({
    status: "recording",
    kind,
    elapsedMs: 0,
    bytesWritten: 0,
    micLevel: 0,
    errorMsg: null,
  });

  recorder.start(1500);
  if (micStreamForMeter) {
    startMicLevelMeter(micStreamForMeter);
  }

  stopElapsedTimer();
  elapsedInterval = window.setInterval(() => {
    const st = useRecorderStore.getState();
    if (st.status === "recording") {
      const now = Date.now();
      const delta = Math.max(0, now - lastTickMs);
      lastTickMs = now;
      useRecorderStore.setState({ elapsedMs: st.elapsedMs + delta });
    } else {
      lastTickMs = Date.now();
    }
  }, 250);
}

export const useRecorderStore = create<RecorderStoreState>((set, get) => ({
  status: "idle",
  kind: null,
  includeMicWithScreen: false,
  elapsedMs: 0,
  bytesWritten: 0,
  micLevel: 0,
  lastSavedPath: null,
  errorMsg: null,
  recentRecordings: loadRecentRecordings(),

  setIncludeMicWithScreen: (includeMicWithScreen) =>
    set({ includeMicWithScreen }),

  clearError: () => set({ errorMsg: null }),

  startScreenRecording: async () => {
    if (get().status !== "idle") return;
    set({ errorMsg: null });
    if (!navigator.mediaDevices?.getDisplayMedia) {
      set({ errorMsg: "Screen capture is unavailable in this WebView" });
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: true,
      });
      const allStreams: MediaStream[] = [displayStream];
      const tracks: MediaStreamTrack[] = [...displayStream.getTracks()];
      let micStream: MediaStream | null = null;

      if (get().includeMicWithScreen && navigator.mediaDevices?.getUserMedia) {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          allStreams.push(micStream);
          for (const t of micStream.getAudioTracks()) {
            tracks.push(t);
          }
        } catch {
          // Proceed with screen stream if mic permission is denied
        }
      }

      const combined = new MediaStream(tracks);
      await beginRecordingSession("video", combined, allStreams, micStream);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Screen recording cancelled"
          : err instanceof Error
            ? err.message
            : "Screen recording failed";
      set({ status: "idle", kind: null, errorMsg: msg });
    }
  },

  startVoiceRecording: async () => {
    if (get().status !== "idle") return;
    set({ errorMsg: null });
    if (!navigator.mediaDevices?.getUserMedia) {
      set({ errorMsg: "Microphone is unavailable in this WebView" });
      return;
    }
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      await beginRecordingSession("audio", micStream, [micStream], micStream);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Microphone permission denied"
          : err instanceof Error
            ? err.message
            : "Voice recording failed";
      set({ status: "idle", kind: null, errorMsg: msg });
    }
  },

  togglePauseRecording: () => {
    const rec = activeRecorder;
    const st = get().status;
    if (!rec) return;
    if (st === "recording" && rec.state === "recording") {
      rec.pause();
      set({ status: "paused", micLevel: 0 });
    } else if (st === "paused" && rec.state === "paused") {
      lastTickMs = Date.now();
      rec.resume();
      set({ status: "recording" });
    }
  },

  stopRecording: async () => {
    const rec = activeRecorder;
    if (!rec || get().status === "idle" || get().status === "stopping") {
      return;
    }
    set({ status: "stopping", micLevel: 0 });
    try {
      if (rec.state !== "inactive") {
        rec.stop();
      }
    } catch {
      releaseMediaStreams();
      stopElapsedTimer();
      stopMicMeter();
      if (activeSessionId) {
        const sid = activeSessionId;
        activeSessionId = null;
        await recordingFinishFile(sid, true).catch(() => {});
      }
      set({ status: "idle", kind: null });
    }
  },
}));
