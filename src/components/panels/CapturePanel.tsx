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
  const themeMode = useUiStore((s) => s.themeMode);
  const isLight = themeMode === "light";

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
  const tabPillWrap = isLight
    ? "border-slate-900/10 bg-slate-900/[0.05]"
    : "border-white/10 bg-white/[0.04]";
  const tabActiveCls = isLight
    ? "bg-white/95 text-slate-950 shadow-sm"
    : "bg-white/16 text-white shadow-sm";
  const tabIdleCls = isLight
    ? "text-slate-600 hover:text-slate-950"
    : "text-white/55 hover:text-white/85";
  const iconBtnCls = isLight
    ? "bg-slate-900/[0.07] text-slate-700 hover:bg-slate-900/[0.14] hover:text-slate-950"
    : "bg-white/10 text-white/75 hover:bg-white/18 hover:text-white";
  const cardBoxCls = isLight
    ? "border-slate-900/[0.09] bg-slate-900/[0.04]"
    : "border-white/10 bg-white/[0.03]";
  const rowBoxCls = isLight ? "bg-slate-900/[0.05]" : "bg-white/[0.04]";
  const textPrimary = isLight ? "text-slate-900" : "text-white";
  const textSecondary = isLight ? "text-slate-600" : "text-white/65";
  const textMuted = isLight ? "text-slate-500" : "text-white/45";

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Studio Mini-Tab Strip */}
      <div className="flex items-center justify-between gap-2">
        <div className={`inline-flex rounded-full border p-0.5 ${tabPillWrap}`}>
          <button
            type="button"
            onClick={() => setSubTab("capture")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-all ${
              subTab === "capture" ? tabActiveCls : tabIdleCls
            }`}
          >
            <Crop className="h-3 w-3" />
            <span>Capture &amp; OCR</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("record")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-all ${
              subTab === "record" ? tabActiveCls : tabIdleCls
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isRecording ? "animate-pulse bg-rose-500" : "bg-rose-400/75"
              }`}
            />
            <span>Record</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("downloads")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition-all ${
              subTab === "downloads" ? tabActiveCls : tabIdleCls
            }`}
          >
            <ArrowDownToLine className="h-3 w-3" />
            <span>Downloads</span>
            {activeDownloads.length > 0 && (
              <span
                className={`rounded-full px-1.5 font-mono text-[9px] ${
                  isLight
                    ? "bg-sky-500/20 text-sky-800"
                    : "bg-cyan-400/25 text-cyan-200"
                }`}
              >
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
          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors ${iconBtnCls}`}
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
                className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10.5px] font-medium transition-colors disabled:opacity-45 ${
                  isLight
                    ? "bg-slate-900/[0.08] text-slate-800 hover:bg-slate-900/[0.14]"
                    : "bg-white/10 text-white/90 hover:bg-white/16"
                }`}
              >
                <Camera className="h-3 w-3" />
                <span>Full Screen</span>
              </button>
              <button
                type="button"
                disabled={capturing || ocrBusy}
                onClick={() => void runRegionOcr()}
                className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[10.5px] font-semibold transition-colors disabled:opacity-45 ${
                  isLight
                    ? "border-sky-600/25 bg-sky-500/12 text-sky-800 hover:bg-sky-500/20"
                    : "border-sky-300/30 bg-sky-400/15 text-sky-100 hover:bg-sky-400/25"
                }`}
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
                className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors disabled:opacity-45 ${iconBtnCls}`}
              >
                <Clipboard className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={ocrBusy}
                onClick={() => void runOcrPickImage()}
                title="OCR Image File"
                aria-label="OCR Image File"
                className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors disabled:opacity-45 ${iconBtnCls}`}
              >
                <FileImage className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => (picking ? setPicking(false) : startPicking())}
                className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10.5px] font-semibold transition-colors ${
                  picking
                    ? "bg-rose-500 text-white"
                    : isLight
                      ? "bg-slate-900/[0.10] text-slate-900 hover:bg-slate-900/[0.16]"
                      : "bg-white/14 text-white hover:bg-white/22"
                }`}
              >
                <Pipette className="h-3 w-3" />
                <span>{picking ? "Stop" : "Pick Color"}</span>
              </button>
            </div>
          </div>

          {picking && (
            <div
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 ${
                isLight
                  ? "border-slate-900/15 bg-slate-900/[0.06]"
                  : "border-white/20 bg-white/[0.08]"
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  style={{ backgroundColor: liveColor?.hex ?? "#38BDF8" }}
                  className="h-6 w-6 shrink-0 rounded-full border-2 border-white/85 shadow-md"
                />
                <div className="min-w-0">
                  <p className={`font-mono text-xs font-bold ${textPrimary}`}>
                    {liveColor?.hex ?? "Sampling..."}
                  </p>
                  <p className={`truncate font-mono text-[9.5px] ${textSecondary}`}>
                    {liveColor ? liveColor.rgb : "Move cursor across desktop"}
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-medium ${
                  isLight
                    ? "bg-slate-900/10 text-slate-800"
                    : "bg-white/14 text-white/90"
                }`}
              >
                Click / Space · Esc
              </span>
            </div>
          )}

          {errorMsg && (
            <p
              className={`truncate text-[10px] ${
                isLight ? "text-rose-600" : "text-rose-300"
              }`}
            >
              {errorMsg}
            </p>
          )}

          {ocrText !== null && ocrText.length > 0 ? (
            <div
              className={`flex min-h-0 flex-1 flex-col gap-1 rounded-xl border p-2 ${cardBoxCls}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[9.5px] font-medium ${textSecondary}`}>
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
                    className={`inline-flex h-5 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-medium transition-colors ${iconBtnCls}`}
                  >
                    {ocrCopied ? (
                      <Check
                        className={`h-2.5 w-2.5 ${
                          isLight ? "text-emerald-600" : "text-emerald-300"
                        }`}
                      />
                    ) : (
                      <Copy className="h-2.5 w-2.5" />
                    )}
                    <span>{ocrCopied ? "Copied" : "Copy"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOcrText(null)}
                    aria-label="Close OCR result"
                    className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded-full transition-colors ${iconBtnCls}`}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              </div>
              <pre
                className={`flex-1 overflow-y-auto whitespace-pre-wrap break-words font-sans text-[10.5px] leading-relaxed select-text ${
                  isLight ? "text-slate-800" : "text-white/90"
                }`}
              >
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
                  className={`group relative flex h-full w-44 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border ${
                    isLight
                      ? "border-slate-900/12 bg-slate-900/10"
                      : "border-white/12 bg-black/40"
                  }`}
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
                <div
                  className={`flex h-full w-44 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-2 text-center text-[10px] ${
                    isLight
                      ? "border-slate-900/15 bg-slate-900/[0.03] text-slate-600"
                      : "border-white/15 bg-white/[0.02] text-white/50"
                  }`}
                >
                  <Crop className="h-4 w-4 opacity-60" />
                  <span>Drag to snip or OCR any area</span>
                </div>
              )}

              <div
                className={`flex h-full min-w-0 flex-1 flex-col justify-between rounded-xl border p-2 ${cardBoxCls}`}
              >
                <span className={`text-[9.5px] font-semibold ${textSecondary}`}>
                  Recent Colors
                </span>
                {recentColors.length === 0 ? (
                  <p className={`my-auto text-[10px] ${textMuted}`}>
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
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[9.5px] transition-colors ${
                          isLight
                            ? "border-slate-900/12 bg-white/80 text-slate-900 hover:bg-white"
                            : "border-white/12 bg-white/[0.06] text-white hover:bg-white/16"
                        }`}
                      >
                        <span
                          style={{ backgroundColor: hex }}
                          className={`h-2.5 w-2.5 rounded-full ring-1 ${
                            isLight ? "ring-slate-900/25" : "ring-white/40"
                          }`}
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
            <div
              className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-[10px] ${
                isLight
                  ? "border-rose-500/25 bg-rose-500/10 text-rose-700"
                  : "border-rose-400/25 bg-rose-500/12 text-rose-200"
              }`}
            >
              <span className="truncate">{recError}</span>
              <button
                type="button"
                onClick={clearRecError}
                className={`cursor-pointer ${
                  isLight
                    ? "text-rose-600 hover:text-rose-900"
                    : "text-rose-200/80 hover:text-white"
                }`}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {isRecording ? (
            <div
              className={`flex flex-col gap-2 rounded-xl border p-3 ${
                isLight
                  ? "border-rose-500/25 bg-rose-500/[0.08]"
                  : "border-rose-400/30 bg-rose-500/10"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 rounded-full bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.85)] ${
                      recStatus === "paused" ? "opacity-50" : "animate-pulse"
                    }`}
                  />
                  <span className={`text-xs font-semibold ${textPrimary}`}>
                    {recKind === "audio"
                      ? "Voice Recording"
                      : "Screen Recording"}
                  </span>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums ${
                      isLight ? "text-rose-600" : "text-rose-200"
                    }`}
                  >
                    {formatRecordingDuration(recElapsedMs)}
                  </span>
                </div>
                <span className={`font-mono text-[10px] tabular-nums ${textSecondary}`}>
                  {formatFileSize(recBytesWritten)}
                </span>
              </div>

              {/* Live Mic Level Bar */}
              <div
                className={`h-1.5 w-full overflow-hidden rounded-full ${
                  isLight ? "bg-slate-900/12" : "bg-white/10"
                }`}
              >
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
                  className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-[10.5px] font-medium transition-colors ${iconBtnCls}`}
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
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-rose-600 px-3 text-[10.5px] font-semibold text-white hover:bg-rose-500"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop &amp; Save</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div
                className={`flex flex-col justify-between gap-2 rounded-xl border p-2.5 ${cardBoxCls}`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Video
                      className={`h-3.5 w-3.5 ${
                        isLight ? "text-sky-600" : "text-sky-300"
                      }`}
                    />
                    <span className={`text-[11px] font-semibold ${textPrimary}`}>
                      Screen Video
                    </span>
                  </div>
                  <label
                    className={`inline-flex cursor-pointer items-center gap-1 text-[9.5px] ${textSecondary}`}
                  >
                    <input
                      type="checkbox"
                      checked={includeMicWithScreen}
                      onChange={(e) =>
                        setIncludeMicWithScreen(e.target.checked)
                      }
                      className="h-3 w-3 accent-sky-500"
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

              <div
                className={`flex flex-col justify-between gap-2 rounded-xl border p-2.5 ${cardBoxCls}`}
              >
                <div className="flex items-center gap-1.5">
                  <Mic
                    className={`h-3.5 w-3.5 ${
                      isLight ? "text-rose-600" : "text-rose-300"
                    }`}
                  />
                  <span className={`text-[11px] font-semibold ${textPrimary}`}>
                    Voice Audio
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void startVoiceRecording()}
                  className="inline-flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-rose-500/90 text-[10.5px] font-semibold text-white transition-transform hover:bg-rose-500 active:scale-95"
                >
                  <Mic className="h-3 w-3" />
                  <span>Start Voice Record</span>
                </button>
              </div>
            </div>
          )}

          {/* Recent Saved Recordings */}
          <div
            className={`flex min-h-0 flex-1 flex-col gap-1 overflow-hidden rounded-xl border p-2 ${cardBoxCls}`}
          >
            <span className={`text-[9.5px] font-semibold ${textSecondary}`}>
              Recent Recordings
            </span>
            {recentRecordings.length === 0 ? (
              <p className={`my-auto text-center text-[10px] ${textMuted}`}>
                Recordings stream straight to Videos / Music → GlassIsland
                Recordings
              </p>
            ) : (
              <div className="flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
                {recentRecordings.map((item) => (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[10px] ${rowBoxCls}`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {item.kind === "audio" ? (
                        <Mic
                          className={`h-3 w-3 shrink-0 ${
                            isLight ? "text-rose-600" : "text-rose-300"
                          }`}
                        />
                      ) : (
                        <Video
                          className={`h-3 w-3 shrink-0 ${
                            isLight ? "text-sky-600" : "text-sky-300"
                          }`}
                        />
                      )}
                      <span
                        className={`truncate font-medium ${
                          isLight ? "text-slate-900" : "text-white/90"
                        }`}
                      >
                        {item.fileName}
                      </span>
                      <span className={`shrink-0 font-mono text-[9px] ${textMuted}`}>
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
                        className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded transition-colors ${iconBtnCls}`}
                      >
                        {copiedPathId === item.id ? (
                          <Check
                            className={`h-2.5 w-2.5 ${
                              isLight ? "text-emerald-600" : "text-emerald-300"
                            }`}
                          />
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
                        className={`flex h-5 w-5 cursor-pointer items-center justify-center rounded transition-colors ${iconBtnCls}`}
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
                  className={`flex flex-col gap-1 rounded-xl border px-2.5 py-2 ${
                    isLight
                      ? "border-sky-500/25 bg-sky-500/10"
                      : "border-cyan-400/25 bg-cyan-500/10"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className={`truncate font-semibold ${textPrimary}`}>
                      {dl.file_name}
                    </span>
                    <span
                      className={`shrink-0 font-mono text-[10px] tabular-nums ${
                        isLight ? "text-sky-700" : "text-cyan-200"
                      }`}
                    >
                      {formatFileSize(dl.current_bytes)}
                      {dl.speed_bps > 0
                        ? ` · ${formatDownloadSpeed(dl.speed_bps)}`
                        : ""}
                    </span>
                  </div>
                  <div
                    className={`h-1 w-full overflow-hidden rounded-full ${
                      isLight ? "bg-slate-900/12" : "bg-white/12"
                    }`}
                  >
                    <div className="h-full w-2/3 animate-pulse rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400" />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div
            className={`flex min-h-0 flex-1 flex-col gap-1 overflow-hidden rounded-xl border p-2 ${cardBoxCls}`}
          >
            <div className="flex items-center justify-between">
              <span className={`text-[9.5px] font-semibold ${textSecondary}`}>
                {activeDownloads.length > 0
                  ? "Recent Completed"
                  : "Downloads Monitor"}
              </span>
              {completedDownloads.length > 0 && (
                <button
                  type="button"
                  onClick={clearCompletedDownloads}
                  className={`inline-flex cursor-pointer items-center gap-1 text-[9.5px] transition-colors ${
                    isLight
                      ? "text-slate-500 hover:text-slate-900"
                      : "text-white/50 hover:text-white/85"
                  }`}
                >
                  <Trash2 className="h-2.5 w-2.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {completedDownloads.length === 0 && activeDownloads.length === 0 ? (
              <p className={`my-auto text-center text-[10px] ${textMuted}`}>
                Watching <span className="font-mono">Downloads</span> for active
                browser transfers (.crdownload, .part, .partial)
              </p>
            ) : completedDownloads.length === 0 ? (
              <p className={`my-auto text-center text-[10px] ${textMuted}`}>
                Completed downloads will appear here automatically.
              </p>
            ) : (
              <div className="flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
                {completedDownloads.map((dl) => (
                  <div
                    key={dl.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[10px] ${rowBoxCls}`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <CheckCircle2
                        className={`h-3 w-3 shrink-0 ${
                          isLight ? "text-emerald-600" : "text-emerald-400"
                        }`}
                      />
                      <span
                        className={`truncate font-medium ${
                          isLight ? "text-slate-900" : "text-white/90"
                        }`}
                      >
                        {dl.file_name}
                      </span>
                      <span className={`shrink-0 font-mono text-[9px] ${textMuted}`}>
                        {formatFileSize(dl.current_bytes)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void systemOpenPathInExplorer(dl.file_path)}
                      title="Show in Folder"
                      className={`flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded transition-colors ${iconBtnCls}`}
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
