import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppWindow,
  Camera,
  Check,
  Clock,
  FolderOpen,
  Pipette,
} from "lucide-react";
import {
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

  const [capturing, setCapturing] = useState(false);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [liveColor, setLiveColor] = useState<SampledColor | null>(null);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const armedClickRef = useRef(false);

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
    [addRecentColor, copyRawText, triggerSplitActivity],
  );

  // Auto-start eyedropper if requested from Command Bar
  useEffect(() => {
    if (eyedropperAutoStart) {
      requestEyedropperAutoStart(false);
      armedClickRef.current = false;
      setPicking(true);
    }
  }, [eyedropperAutoStart, requestEyedropperAutoStart]);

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
          setLiveColor(sample);
          if (!sample.left_button_down) {
            armedClickRef.current = true;
          } else if (armedClickRef.current) {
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
  }, [picking, liveColor, lockColor]);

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

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Capture Actions Row */}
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
            <span>{countdownSec !== null ? `${countdownSec}s...` : "3s Delay"}</span>
          </button>
          <button
            type="button"
            disabled={capturing}
            onClick={() => void runCapture("active_window", 400)}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2.5 text-[10.5px] font-medium text-white/90 hover:bg-white/16 disabled:opacity-45"
          >
            <AppWindow className="h-3 w-3" />
            <span>Window</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void openScreenshotFolder()}
          title="Open Screenshots Folder"
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/8 px-2 text-[10px] text-white/75 hover:bg-white/16 hover:text-white"
        >
          <FolderOpen className="h-3 w-3" />
          <span>Folder</span>
        </button>
      </div>

      {errorMsg && (
        <p className="text-[10px] font-medium text-rose-300">{errorMsg}</p>
      )}

      {/* 2-Column Body: Screenshot Preview + Live Color Eyedropper */}
      <div className="flex min-h-0 flex-1 gap-2.5">
        {/* Left: Last Screenshot Preview */}
        <div className="flex w-[46%] flex-col justify-between rounded-xl border border-white/10 bg-white/[0.04] p-2">
          {lastScreenshot ? (
            <>
              <img
                src={lastScreenshot.thumbnail_data_url}
                alt={lastScreenshot.filename}
                className="h-[88px] w-full rounded-lg object-cover"
              />
              <div className="mt-1 flex items-center justify-between gap-1 text-[9.5px] text-white/70">
                <span className="truncate font-mono">
                  {lastScreenshot.width}×{lastScreenshot.height}
                </span>
                <button
                  type="button"
                  onClick={() => void shelfRevealFile(lastScreenshot.path)}
                  className="cursor-pointer rounded-full bg-white/10 px-2 py-0.5 text-[9px] text-white/85 hover:bg-white/18"
                >
                  Reveal
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-1 text-center text-white/50">
              <Camera className="h-5 w-5 opacity-60" />
              <p className="text-[10px]">Saves PNG &amp; copies to Ctrl+V</p>
            </div>
          )}
        </div>

        {/* Right: Live Screen Color Eyedropper */}
        <div className="flex min-w-0 flex-1 flex-col justify-between rounded-xl border border-white/10 bg-white/[0.04] p-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                armedClickRef.current = false;
                setPicking((p) => !p);
              }}
              style={picking ? { backgroundColor: primaryColor } : undefined}
              className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10px] font-semibold transition-colors ${
                picking
                  ? "text-slate-950"
                  : "bg-white/12 text-white hover:bg-white/20"
              }`}
            >
              <Pipette className="h-3 w-3" />
              <span>{picking ? "Click anywhere..." : "Pick Color"}</span>
            </button>
            {copiedHex && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] text-emerald-300">
                <Check className="h-2.5 w-2.5" />
                {copiedHex}
              </span>
            )}
          </div>

          {liveColor ? (
            <div className="my-1 flex items-center gap-2">
              <span
                style={{ backgroundColor: liveColor.hex }}
                className="h-9 w-9 shrink-0 rounded-lg border border-white/25 shadow-inner"
              />
              <div className="min-w-0 font-mono text-[10px] leading-tight">
                <p className="font-bold text-white">{liveColor.hex}</p>
                <p className="truncate text-white/70">{liveColor.rgb}</p>
                <p className="truncate text-white/55">{liveColor.hsl}</p>
              </div>
            </div>
          ) : (
            <p className="my-1 text-[10px] text-white/55">
              Sample any pixel on screen. Click or press Space to copy HEX.
            </p>
          )}

          {/* Recent Swatches */}
          <div className="flex items-center gap-1">
            {recentColors.length === 0 ? (
              <span className="text-[9px] text-white/40">No recent swatches</span>
            ) : (
              recentColors.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  title={`Copy ${hex}`}
                  onClick={() => void lockColor(hex)}
                  style={{ backgroundColor: hex }}
                  className="h-4 w-4 cursor-pointer rounded-full border border-white/30 transition-transform hover:scale-125"
                />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
