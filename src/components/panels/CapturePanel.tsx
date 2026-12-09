import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Camera,
  Check,
  CheckCircle2,
  Clipboard,
  Copy,
  Crop,
  FileImage,
  FolderOpen,
  Loader2,
  Mic,
  Pause,
  Pipette,
  Play,
  ScanText,
  Square,
  Trash2,
  Video,
  X,
} from "lucide-react";
import {
  captureOcrClipboard,
  captureOcrPickImage,
  captureRegionOcr,
  captureRegionScreenshot,
  captureScreenshot,
  eyedropperSampleCursor,
  openScreenshotFolder,
  shelfRevealFile,
  systemOpenPathInExplorer,
} from "../../ipc";
import {
  pushNotchHudEvent,
  useDownloadStore,
  useProductivityV2Store,
  useRecorderStore,
  useShelfStore,
  useUiStore,
} from "../../store";
import type { SampledColor } from "../../types";
import {
  formatDownloadSpeed,
  formatFileSize,
  formatRecordingDuration,
} from "../../utils/captureShelfLogic";

interface CapturePanelProps {
  primaryColor: string;
}

type StudioSubTab = "capture" | "record" | "downloads";

/**
 * Capture & Media Studio (`FEAT-3.6.0`):
 * - `Capture & OCR`: Drag-to-select Region Snip, Fullscreen, Drag-to-select Region OCR,
 *   Clipboard/Image OCR, and Persistent Eyedropper.
 * - `Record`: Screen Video & Voice Audio chunked disk recorder with live mic meter & folder reveal.
 * - `Downloads`: Real-time `%USERPROFILE%\Downloads` progress tracker & completed list.
 */
export function CapturePanel({ primaryColor }: CapturePanelProps) {
  const [subTab, setSubTab] = useState<StudioSubTab>("capture");

  const lastScreenshot = useShelfStore((s) => s.lastScreenshot);
  const setLastScreenshot = useShelfStore((s) => s.setLastScreenshot);
  const recentColors = useShelfStore((s) => s.recentColors);
  const addRecentColor = useShelfStore((s) => s.addRecentColor);
  const eyedropperAutoStart = useShelfStore((s) => s.eyedropperAutoStart);
  const requestEyedropperAutoStart = useShelfStore(
    (s) => s.requestEyedropperAutoStart,
  );
  const copyRawText = useProductivityV2Store((s) => s.copyRawText);
  const triggerSplitActivity = useUiStore((s) => s.triggerSplitActivity);
  const picking = useUiStore((s) => s.eyedropperActive);
  const setPicking = useUiStore((s) => s.setEyedropperActive);

  // Recorder store
  const recStatus = useRecorderStore((s) => s.status);
  const recKind = useRecorderStore((s) => s.kind);
  const includeMicWithScreen = useRecorderStore((s) => s.includeMicWithScreen);
  const recElapsedMs = useRecorderStore((s) => s.elapsedMs);
  const recBytesWritten = useRecorderStore((s) => s.bytesWritten);
  const recMicLevel = useRecorderStore((s) => s.micLevel);
  const recError = useRecorderStore((s) => s.errorMsg);
  const recentRecordings = useRecorderStore((s) => s.recentRecordings);
  const setIncludeMicWithScreen = useRecorderStore(
    (s) => s.setIncludeMicWithScreen,
  );
  const startScreenRecording = useRecorderStore((s) => s.startScreenRecording);
  const startVoiceRecording = useRecorderStore((s) => s.startVoiceRecording);
  const togglePauseRecording = useRecorderStore((s) => s.togglePauseRecording);
  const stopRecording = useRecorderStore((s) => s.stopRecording);
  const clearRecError = useRecorderStore((s) => s.clearError);

  // Downloads store
  const activeDownloads = useDownloadStore((s) => s.active);
  const completedDownloads = useDownloadStore((s) => s.recentCompleted);
  const clearCompletedDownloads = useDownloadStore((s) => s.clearCompleted);

  const [capturing, setCapturing] = useState(false);
  const [liveColor, setLiveColor] = useState<SampledColor | null>(null);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const [copiedPathId, setCopiedPathId] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrText, setOcrText] = useState<string | null>(null);
  const [ocrCopied, setOcrCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const armedAtRef = useRef<number>(0);
  const releasedOnceRef = useRef(false);

  useEffect(() => {
    return () => {
      useUiStore.getState().setEyedropperActive(false);
    };
  }, []);

  const lockColor = useCallback(
    async (hex: string) => {
      setPicking(false);
      addRecentColor(hex);
      await copyRawText(hex);
      setCopiedHex(hex);
      pushNotchHudEvent({
        kind: "eyedropper",
        title: "Color Picked",
        detail: hex,
        accent_hex: hex,
      });
      triggerSplitActivity({
        kind: "INFO",
        label: `Copied ${hex}`,
        accentHex: hex,
      });
      window.setTimeout(() => {
        setCopiedHex((prev) => (prev === hex ? null : prev));
      }, 1500);
    },
    [addRecentColor, copyRawText, setPicking, triggerSplitActivity],
  );

  const startPicking = useCallback(() => {
    setErrorMsg(null);
    setSubTab("capture");
    armedAtRef.current = Date.now() + 300;
    releasedOnceRef.current = false;
    setPicking(true);
  }, [setPicking]);

  useEffect(() => {
    if (eyedropperAutoStart) {
      requestEyedropperAutoStart(false);
      startPicking();
    }
  }, [eyedropperAutoStart, requestEyedropperAutoStart, startPicking]);

  useEffect(() => {
    if (!picking) return;
    let cancelled = false;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setPicking(false);
      } else if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        if (liveColor) {
          void lockColor(liveColor.hex);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);

    const interval = window.setInterval(() => {
      void eyedropperSampleCursor()
        .then((sample) => {
          if (cancelled) return;
          if (sample.escape_down) {
            cancelled = true;
            setPicking(false);
            return;
          }
          setLiveColor(sample);
          if (Date.now() < armedAtRef.current) return;
          if (!sample.left_button_down) {
            releasedOnceRef.current = true;
          } else if (releasedOnceRef.current) {
            cancelled = true;
            void lockColor(sample.hex);
          }
        })
        .catch(() => {});
    }, 60);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [picking, liveColor, lockColor, setPicking]);

  const runRegionSnip = async () => {
    setCapturing(true);
    setErrorMsg(null);
    try {
      const res = await captureRegionScreenshot();
      if (res) {
        const parts = res.file_path.split(/[\\/]/);
        setLastScreenshot({
          path: res.file_path,
          filename: parts[parts.length - 1] ?? "snip.png",
          width: res.width,
          height: res.height,
          thumbnail_data_url: res.data_url_preview,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Region snip failed");
    } finally {
      setCapturing(false);
    }
  };

  const runFullCapture = async () => {
    setCapturing(true);
    setErrorMsg(null);
    try {
      const shot = await captureScreenshot("fullscreen", 0);
      setLastScreenshot(shot);
      pushNotchHudEvent({ kind: "capture", title: "Screenshot Saved" });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Screenshot failed");
    } finally {
      setCapturing(false);
    }
  };

  const handleOcrResult = (text: string) => {
    const cleaned = text.trim();
    if (!cleaned) {
      setOcrText("");
      setErrorMsg("No readable text detected in selection");
      return;
    }
    setOcrText(cleaned);
    pushNotchHudEvent({
      kind: "copy",
      title: "OCR Copied",
      detail: cleaned.slice(0, 28),
    });
  };

  const runRegionOcr = async () => {
    setOcrBusy(true);
    setErrorMsg(null);
    try {
      const res = await captureRegionOcr();
      if (res) {
        handleOcrResult(res.text);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Region OCR failed");
    } finally {
      setOcrBusy(false);
    }
  };

  const runOcrClipboard = async () => {
    setOcrBusy(true);
    setErrorMsg(null);
    try {
      const text = await captureOcrClipboard();
      handleOcrResult(text);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Clipboard OCR failed");
    } finally {
      setOcrBusy(false);
    }
  };

  const runOcrPickImage = async () => {
    setOcrBusy(true);
    setErrorMsg(null);
    try {
      const res = await captureOcrPickImage();
      if (res) {
        handleOcrResult(res.text);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Image OCR failed");
    } finally {
      setOcrBusy(false);
    }
  };

  const lineCount = ocrText ? ocrText.split(/\r?\n/).length : 0;
  const isRecording = recStatus === "recording" || recStatus === "paused";

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Studio Mini-Tab Strip */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-0.5">
          <button
            type="button"
            onClick={() => setSubTab("capture")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-all ${
              subTab === "capture"
                ? "bg-white/16 text-white shadow-sm"
                : "text-white/55 hover:text-white/85"
            }`}
          >
            <Crop className="h-3 w-3" />
            <span>Capture &amp; OCR</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("record")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-all ${
              subTab === "record"
                ? "bg-white/16 text-white shadow-sm"
                : "text-white/55 hover:text-white/85"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isRecording ? "animate-pulse bg-rose-500" : "bg-rose-400/60"
              }`}
            />
            <span>Record</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("downloads")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-all ${
              subTab === "downloads"
                ? "bg-white/16 text-white shadow-sm"
                : "text-white/55 hover:text-white/85"
            }`}
          >
            <ArrowDownToLine className="h-3 w-3" />
            <span>Downloads</span>
            {activeDownloads.length > 0 && (
              <span className="rounded-full bg-cyan-400/25 px-1.5 font-mono text-[9px] text-cyan-200">
                {activeDownloads.length}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() => void openScreenshotFolder()}
          title="Open Captures Folder"
          aria-label="Open Captures Folder"
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/75 hover:bg-white/18 hover:text-white"
        >
          <FolderOpen className="h-3 w-3" />
        </button>
      </div>

      {/* SUB-TAB 1: CAPTURE & OCR */}
      {subTab === "capture" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={capturing || ocrBusy}
                onClick={() => void runRegionSnip()}
                style={{ backgroundColor: primaryColor }}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10.5px] font-semibold text-slate-950 transition-transform active:scale-95 disabled:opacity-45"
              >
                <Crop className="h-3 w-3" />
                <span>Region Snip</span>
              </button>
              <button
                type="button"
                disabled={capturing || ocrBusy}
                onClick={() => void runFullCapture()}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2.5 text-[10.5px] font-medium text-white/90 hover:bg-white/16 disabled:opacity-45"
              >
                <Camera className="h-3 w-3" />
                <span>Full Screen</span>
              </button>
              <button
                type="button"
                disabled={capturing || ocrBusy}
                onClick={() => void runRegionOcr()}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-sky-300/30 bg-sky-400/15 px-2.5 text-[10.5px] font-semibold text-sky-100 hover:bg-sky-400/25 disabled:opacity-45"
              >
                {ocrBusy ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <ScanText className="h-3 w-3" />
                )}
                <span>Region OCR</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={ocrBusy}
                onClick={() => void runOcrClipboard()}
                title="OCR Image from Clipboard"
                aria-label="OCR Clipboard"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/18 hover:text-white disabled:opacity-45"
              >
                <Clipboard className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={ocrBusy}
                onClick={() => void runOcrPickImage()}
                title="OCR Image File"
                aria-label="OCR Image File"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/18 hover:text-white disabled:opacity-45"
              >
                <FileImage className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => (picking ? setPicking(false) : startPicking())}
                className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10.5px] font-semibold transition-colors ${
                  picking
                    ? "bg-rose-500 text-white"
                    : "bg-white/14 text-white hover:bg-white/22"
                }`}
              >
                <Pipette className="h-3 w-3" />
                <span>{picking ? "Stop" : "Pick Color"}</span>
              </button>
            </div>
          </div>

          {picking && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/20 bg-white/[0.08] px-3 py-1.5">
              <div className="flex items-center gap-2">
                <span
                  style={{ backgroundColor: liveColor?.hex ?? "#38BDF8" }}
                  className="h-6 w-6 shrink-0 rounded-full border-2 border-white/85 shadow-md"
                />
                <div className="min-w-0">
                  <p className="font-mono text-xs font-bold text-white">
                    {liveColor?.hex ?? "Sampling..."}
                  </p>
                  <p className="truncate font-mono text-[9.5px] text-white/75">
                    {liveColor ? liveColor.rgb : "Move cursor across desktop"}
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-white/14 px-2 py-0.5 text-[9px] font-medium text-white/90">
                Click / Space · Esc
              </span>
            </div>
          )}

          {errorMsg && (
            <p className="truncate text-[10px] text-rose-300">{errorMsg}</p>
          )}

          {ocrText !== null && ocrText.length > 0 ? (
            <div className="flex min-h-0 flex-1 flex-col gap-1 rounded-xl border border-white/12 bg-white/[0.04] p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9.5px] font-medium text-white/65">
                  Extracted {ocrText.length} chars · {lineCount} line
                  {lineCount === 1 ? "" : "s"} (copied)
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      void copyRawText(ocrText);
                      setOcrCopied(true);
                      window.setTimeout(() => setOcrCopied(false), 1200);
                    }}
                    className="inline-flex h-5 cursor-pointer items-center gap-1 rounded-full bg-white/12 px-2 text-[9.5px] font-medium text-white hover:bg-white/22"
                  >
                    {ocrCopied ? (
                      <Check className="h-2.5 w-2.5 text-emerald-300" />
                    ) : (
                      <Copy className="h-2.5 w-2.5" />
                    )}
                    <span>{ocrCopied ? "Copied" : "Copy"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOcrText(null)}
                    aria-label="Close OCR result"
                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/70 hover:bg-white/20 hover:text-white"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              </div>
              <pre className="flex-1 overflow-y-auto whitespace-pre-wrap break-words font-sans text-[10.5px] leading-relaxed text-white/90 select-text">
                {ocrText}
              </pre>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 items-center gap-2.5">
              {lastScreenshot ? (
                <button
                  type="button"
                  onClick={() => void shelfRevealFile(lastScreenshot.path)}
                  title="Reveal capture in Explorer"
                  className="group relative flex h-full w-44 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-white/12 bg-black/40"
                >
                  <img
                    src={lastScreenshot.thumbnail_data_url}
                    alt={lastScreenshot.filename}
                    className="h-full w-full object-cover transition-transform group-hover:scale-105"
                  />
                  <span className="absolute right-1 bottom-1 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[8.5px] text-white">
                    {lastScreenshot.width}×{lastScreenshot.height}
                  </span>
                </button>
              ) : (
                <div className="flex h-full w-44 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-2 text-center text-[10px] text-white/50">
                  <Crop className="h-4 w-4 opacity-60" />
                  <span>Drag to snip or OCR any area</span>
                </div>
              )}

              <div className="flex h-full min-w-0 flex-1 flex-col justify-between rounded-xl border border-white/10 bg-white/[0.03] p-2">
                <span className="text-[9.5px] font-semibold text-white/70">
                  Recent Colors
                </span>
                {recentColors.length === 0 ? (
                  <p className="my-auto text-[10px] text-white/45">
                    Click <strong>Pick Color</strong> to sample any pixel on
                    screen.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5 overflow-y-auto">
                    {recentColors.slice(0, 8).map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => void lockColor(hex)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2 py-0.5 font-mono text-[9.5px] text-white hover:bg-white/16"
                      >
                        <span
                          style={{ backgroundColor: hex }}
                          className="h-2.5 w-2.5 rounded-full ring-1 ring-white/40"
                        />
                        <span>{copiedHex === hex ? "Copied!" : hex}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: SCREEN & VOICE RECORDER */}
      {subTab === "record" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {recError && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-400/25 bg-rose-500/12 px-2.5 py-1 text-[10px] text-rose-200">
              <span className="truncate">{recError}</span>
              <button
                type="button"
                onClick={clearRecError}
                className="cursor-pointer text-rose-200/80 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {isRecording ? (
            <div className="flex flex-col gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 rounded-full bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.85)] ${
                      recStatus === "paused" ? "opacity-50" : "animate-pulse"
                    }`}
                  />
                  <span className="text-xs font-semibold text-white">
                    {recKind === "audio"
                      ? "Voice Recording"
                      : "Screen Recording"}
                  </span>
                  <span className="font-mono text-xs font-bold tabular-nums text-rose-200">
                    {formatRecordingDuration(recElapsedMs)}
                  </span>
                </div>
                <span className="font-mono text-[10px] tabular-nums text-white/65">
                  {formatFileSize(recBytesWritten)}
                </span>
              </div>

              {/* Live Mic Level Bar */}
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  style={{
                    width: `${Math.round(Math.min(100, recMicLevel * 100))}%`,
                    backgroundColor: primaryColor,
                    transition: "width 80ms linear",
                  }}
                  className="h-full rounded-full"
                />
              </div>

              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={togglePauseRecording}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/14 px-3 text-[10.5px] font-medium text-white hover:bg-white/22"
                >
                  {recStatus === "paused" ? (
                    <>
                      <Play className="h-3 w-3 fill-current" />
                      <span>Resume</span>
                    </>
                  ) : (
                    <>
                      <Pause className="h-3 w-3 fill-current" />
                      <span>Pause</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void stopRecording()}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-rose-500 px-3 text-[10.5px] font-semibold text-white hover:bg-rose-400"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop &amp; Save</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.035] p-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Video className="h-3.5 w-3.5 text-sky-300" />
                    <span className="text-[11px] font-semibold text-white">
                      Screen Video
                    </span>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-[9.5px] text-white/65">
                    <input
                      type="checkbox"
                      checked={includeMicWithScreen}
                      onChange={(e) =>
                        setIncludeMicWithScreen(e.target.checked)
                      }
                      className="h-3 w-3 accent-sky-400"
                    />
                    <span>+Mic</span>
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => void startScreenRecording()}
                  style={{ backgroundColor: primaryColor }}
                  className="inline-flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[10.5px] font-semibold text-slate-950 transition-transform active:scale-95"
                >
                  <Video className="h-3 w-3" />
                  <span>Start Screen Record</span>
                </button>
              </div>

              <div className="flex flex-col justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.035] p-2.5">
                <div className="flex items-center gap-1.5">
                  <Mic className="h-3.5 w-3.5 text-rose-300" />
                  <span className="text-[11px] font-semibold text-white">
                    Voice Audio
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void startVoiceRecording()}
                  className="inline-flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-rose-500/85 text-[10.5px] font-semibold text-white transition-transform hover:bg-rose-500 active:scale-95"
                >
                  <Mic className="h-3 w-3" />
                  <span>Start Voice Record</span>
                </button>
              </div>
            </div>
          )}

          {/* Recent Saved Recordings */}
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden rounded-xl border border-white/10 bg-white/[0.025] p-2">
            <span className="text-[9.5px] font-semibold text-white/65">
              Recent Recordings
            </span>
            {recentRecordings.length === 0 ? (
              <p className="my-auto text-center text-[10px] text-white/40">
                Recordings stream straight to Videos / Music → GlassIsland
                Recordings
              </p>
            ) : (
              <div className="flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
                {recentRecordings.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-2 py-1 text-[10px]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {item.kind === "audio" ? (
                        <Mic className="h-3 w-3 shrink-0 text-rose-300" />
                      ) : (
                        <Video className="h-3 w-3 shrink-0 text-sky-300" />
                      )}
                      <span className="truncate font-medium text-white/90">
                        {item.fileName}
                      </span>
                      <span className="shrink-0 font-mono text-[9px] text-white/50">
                        {formatRecordingDuration(item.durationMs)} ·{" "}
                        {formatFileSize(item.bytesWritten)}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          void copyRawText(item.filePath);
                          setCopiedPathId(item.id);
                          window.setTimeout(() => setCopiedPathId(null), 1200);
                        }}
                        title="Copy File Path"
                        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
                      >
                        {copiedPathId === item.id ? (
                          <Check className="h-2.5 w-2.5 text-emerald-300" />
                        ) : (
                          <Copy className="h-2.5 w-2.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void systemOpenPathInExplorer(item.filePath)
                        }
                        title="Show in Folder"
                        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
                      >
                        <FolderOpen className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: REAL-TIME DOWNLOADS TRACKER */}
      {subTab === "downloads" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {activeDownloads.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {activeDownloads.map((dl) => (
                <div
                  key={dl.id}
                  className="flex flex-col gap-1 rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="truncate font-semibold text-white">
                      {dl.file_name}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-cyan-200">
                      {formatFileSize(dl.current_bytes)}
                      {dl.speed_bps > 0
                        ? ` · ${formatDownloadSpeed(dl.speed_bps)}`
                        : ""}
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-white/12">
                    <div className="h-full w-2/3 animate-pulse rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400" />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden rounded-xl border border-white/10 bg-white/[0.025] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[9.5px] font-semibold text-white/65">
                {activeDownloads.length > 0
                  ? "Recent Completed"
                  : "Downloads Monitor"}
              </span>
              {completedDownloads.length > 0 && (
                <button
                  type="button"
                  onClick={clearCompletedDownloads}
                  className="inline-flex cursor-pointer items-center gap-1 text-[9.5px] text-white/50 hover:text-white/85"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {completedDownloads.length === 0 && activeDownloads.length === 0 ? (
              <p className="my-auto text-center text-[10px] text-white/45">
                Watching <span className="font-mono">Downloads</span> for active
                browser transfers (.crdownload, .part, .partial)
              </p>
            ) : completedDownloads.length === 0 ? (
              <p className="my-auto text-center text-[10px] text-white/40">
                Completed downloads will appear here automatically.
              </p>
            ) : (
              <div className="flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
                {completedDownloads.map((dl) => (
                  <div
                    key={dl.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-2 py-1 text-[10px]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                      <span className="truncate font-medium text-white/90">
                        {dl.file_name}
                      </span>
                      <span className="shrink-0 font-mono text-[9px] text-white/50">
                        {formatFileSize(dl.current_bytes)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void systemOpenPathInExplorer(dl.file_path)}
                      title="Show in Folder"
                      className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
                    >
                      <FolderOpen className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
