import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppWindow,
  Camera,
  Check,
  Clipboard,
  Clock,
  Copy,
  FileImage,
  FolderOpen,
  Loader2,
  Pipette,
  ScanText,
  X,
} from "lucide-react";
import {
  captureOcrClipboard,
  captureOcrFile,
  captureOcrPickImage,
  captureScreenshot,
  eyedropperSampleCursor,
  openScreenshotFolder,
  shelfRevealFile,
} from "../../ipc";
import {
  pushNotchHudEvent,
  useProductivityV2Store,
  useShelfStore,
  useUiStore,
} from "../../store";
import type { SampledColor } from "../../types";

interface CapturePanelProps {
  primaryColor: string;
}

/**
 * Screen Capture, Native Offline WinRT OCR (Copy Text from Image),
 * and Persistent Eyedropper (`eyedropperActive` suspends notch auto-collapse!).
 */
export function CapturePanel({ primaryColor }: CapturePanelProps) {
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

  const [capturing, setCapturing] = useState(false);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [liveColor, setLiveColor] = useState<SampledColor | null>(null);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrText, setOcrText] = useState<string | null>(null);
  const [ocrCopied, setOcrCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const armedAtRef = useRef<number>(0);
  const releasedOnceRef = useRef(false);

  // Cleanup eyedropper lock if panel unmounts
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

  // 60ms lightweight Win32 cursor color sampling loop ONLY while picking
  useEffect(() => {
    if (!picking) {
      return;
    }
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
          if (Date.now() < armedAtRef.current) {
            return;
          }
          if (!sample.left_button_down) {
            releasedOnceRef.current = true;
          } else if (releasedOnceRef.current) {
            cancelled = true;
            void lockColor(sample.hex);
          }
        })
        .catch(() => {
          // Ignore transient sampling errors
        });
    }, 60);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [picking, liveColor, lockColor, setPicking]);

  const runCapture = async (
    mode: "fullscreen" | "active_window",
    delayMs: number,
  ) => {
    setCapturing(true);
    setErrorMsg(null);
    if (delayMs >= 3000) {
      setCountdownSec(3);
      window.setTimeout(() => setCountdownSec(2), 1000);
      window.setTimeout(() => setCountdownSec(1), 2000);
    }
    try {
      const shot = await captureScreenshot(mode, delayMs);
      setLastScreenshot(shot);
      pushNotchHudEvent({
        kind: "capture",
        title: "Screenshot Saved",
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Screenshot failed");
    } finally {
      setCapturing(false);
      setCountdownSec(null);
    }
  };

  const handleOcrResult = (text: string) => {
    const cleaned = text.trim();
    if (!cleaned) {
      setOcrText("");
      setErrorMsg("No readable text detected in image");
      return;
    }
    setOcrText(cleaned);
    pushNotchHudEvent({
      kind: "copy",
      title: "OCR Copied",
      detail: cleaned.slice(0, 28),
    });
  };

  const runOcrShot = async () => {
    setOcrBusy(true);
    setErrorMsg(null);
    try {
      let targetPath = lastScreenshot?.path;
      if (!targetPath) {
        const shot = await captureScreenshot("fullscreen", 0);
        setLastScreenshot(shot);
        targetPath = shot.path;
      }
      const text = await captureOcrFile(targetPath);
      handleOcrResult(text);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "OCR failed");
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

  return (
    <div className="flex h-full flex-col gap-2 pb-4">
      {/* Row 1: Screenshot + Persistent Pick Color */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={capturing}
            onClick={() => void runCapture("fullscreen", 0)}
            style={{ backgroundColor: primaryColor }}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10.5px] font-semibold text-slate-950 transition-transform active:scale-95 disabled:opacity-45"
          >
            <Camera className="h-3 w-3" />
            <span>Fullscreen</span>
          </button>
          <button
            type="button"
            disabled={capturing}
            onClick={() => void runCapture("fullscreen", 3000)}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2.5 text-[10.5px] font-medium text-white/90 hover:bg-white/16 disabled:opacity-45"
          >
            <Clock className="h-3 w-3" />
            <span>
              {countdownSec !== null ? `${countdownSec}s...` : "3s Delay"}
            </span>
          </button>
          <button
            type="button"
            disabled={capturing}
            onClick={() => void runCapture("active_window", 0)}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2.5 text-[10.5px] font-medium text-white/90 hover:bg-white/16 disabled:opacity-45"
          >
            <AppWindow className="h-3 w-3" />
            <span>Window</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (picking) {
                setPicking(false);
              } else {
                startPicking();
              }
            }}
            className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10.5px] font-semibold transition-colors ${
              picking
                ? "bg-rose-500 text-white"
                : "bg-white/14 text-white hover:bg-white/22"
            }`}
          >
            <Pipette className="h-3 w-3" />
            <span>{picking ? "Stop" : "Pick Color"}</span>
          </button>
          <button
            type="button"
            onClick={() => void openScreenshotFolder()}
            title="Open Screenshots Folder"
            aria-label="Open Screenshots Folder"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/18 hover:text-white"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Row 2: Native Offline WinRT OCR Bar (Copy Text from Image) */}
      <div className="flex items-center justify-between gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.035] px-2.5 py-1.5">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-white/85">
          {ocrBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" />
          ) : (
            <ScanText className="h-3.5 w-3.5 text-sky-300" />
          )}
          <span>Copy Text (OCR)</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={ocrBusy}
            onClick={() => void runOcrShot()}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2 text-[10px] font-medium text-white/90 hover:bg-white/18 disabled:opacity-45"
          >
            <Camera className="h-2.5 w-2.5" />
            <span>OCR Shot</span>
          </button>
          <button
            type="button"
            disabled={ocrBusy}
            onClick={() => void runOcrClipboard()}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2 text-[10px] font-medium text-white/90 hover:bg-white/18 disabled:opacity-45"
          >
            <Clipboard className="h-2.5 w-2.5" />
            <span>OCR Clipboard</span>
          </button>
          <button
            type="button"
            disabled={ocrBusy}
            onClick={() => void runOcrPickImage()}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2 text-[10px] font-medium text-white/90 hover:bg-white/18 disabled:opacity-45"
          >
            <FileImage className="h-2.5 w-2.5" />
            <span>OCR Image...</span>
          </button>
        </div>
      </div>

      {/* Live Persistent Eyedropper Readout */}
      {picking && (
        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-white/20 bg-white/[0.08] px-3 py-2">
          <div className="flex items-center gap-2.5">
            <span
              style={{ backgroundColor: liveColor?.hex ?? "#38BDF8" }}
              className="h-7 w-7 shrink-0 rounded-full border-2 border-white/85 shadow-md"
            />
            <div className="min-w-0">
              <p className="font-mono text-xs font-bold text-white">
                {liveColor?.hex ?? "Sampling..."}
              </p>
              <p className="truncate font-mono text-[9.5px] text-white/75">
                {liveColor
                  ? `${liveColor.rgb} · ${liveColor.hsl}`
                  : "Move cursor anywhere across desktop"}
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-white/14 px-2 py-0.5 text-[9px] font-medium text-white/90">
            Click or Space · Esc to cancel
          </span>
        </div>
      )}

      {errorMsg && (
        <p className="truncate text-[10px] text-rose-300">{errorMsg}</p>
      )}

      {/* Extracted OCR Result Card OR Latest Screenshot Preview */}
      {ocrText !== null && ocrText.length > 0 ? (
        <div className="flex min-h-0 flex-1 flex-col gap-1 rounded-xl border border-white/12 bg-white/[0.04] p-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[9.5px] font-medium text-white/65">
              Extracted {ocrText.length} chars · {lineCount} line
              {lineCount === 1 ? "" : "s"} (copied to clipboard)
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
              title="Reveal screenshot in Explorer"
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
            <div className="flex h-full w-44 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/15 bg-white/[0.02] text-center text-[10px] text-white/50">
              <Camera className="h-4 w-4 opacity-60" />
              <span>Screenshots save &amp; copy</span>
            </div>
          )}

          {/* Recent Eyedropper Swatches */}
          <div className="flex h-full min-w-0 flex-1 flex-col justify-between rounded-xl border border-white/10 bg-white/[0.03] p-2">
            <span className="text-[9.5px] font-semibold text-white/70">
              Recent Colors
            </span>
            {recentColors.length === 0 ? (
              <p className="my-auto text-[10px] text-white/45">
                Click <strong>Pick Color</strong> to sample any pixel on screen.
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
  );
}
