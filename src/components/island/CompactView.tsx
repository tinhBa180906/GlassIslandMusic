import { useEffect, useRef, type RefObject } from "react";
import {
  ArrowDown,
  Battery,
  BatteryCharging,
  Bell,
  Calendar,
  Cpu,
  Download,
  GitBranch,
  Mic,
  Sparkles,
  Square,
  StickyNote,
  Terminal,
  Timer,
  Upload,
  Video,
} from "lucide-react";
import type { LiveClockSnapshot } from "../../hooks/useLiveClock";
import type { PetTelemetryState } from "../../hooks/usePetTelemetry";
import type {
  DownloadItem,
  LiveActivityIconKind,
  LiveActivityItem,
  PrivacyStateSnapshot,
  SystemMediaState,
} from "../../ipc";
import type {
  ActiveNotchHud,
  RecordingKind,
  RecordingStatus,
  ThemeMode,
  TimerStatus,
} from "../../store";
import {
  formatDownloadSpeed,
  formatFileSize,
  formatRecordingDuration,
} from "../../utils/captureShelfLogic";
import {
  formatCompactCountdown,
  resolveActiveIdleWidgets,
  resolveCompactPrivacyDots,
  type CompactDisplayMode,
  type IdleWidgetKind,
} from "../../utils/idleDisplayLogic";
import {
  computeVinylProgressRingMetrics,
  getSourceAccentColor,
} from "../../utils/mediaSyncLogic";
import { interpolatePlaybackPositionMs } from "../panels/lyricsSync";
import { FftVisualizer } from "../player/FftVisualizer";
import { ActionNotchHud } from "./ActionNotchHud";
import { HelloIntroView } from "./HelloIntroView";
import { IdlePetFace } from "./IdlePetFace";
import { MiniPetEmblem } from "./MiniPetEmblem";
import { ScrollingLyricText } from "./ScrollingLyricText";
import { VinylArtwork } from "./VinylArtwork";

export interface CompactLiveTimerBadge {
  kind: "COUNTDOWN" | "STOPWATCH";
  label: string;
}

export interface CompactIdleBatteryInfo {
  percent: number;
  isCharging: boolean;
}

interface CompactViewProps {
  compactMode: CompactDisplayMode;
  helloIntroRunKey?: number;
  media: SystemMediaState;
  isPlaying: boolean;
  visualizerEnabled?: boolean;
  primaryColor: string;
  secondaryColor: string;
  ringColor?: string;
  ringGlowRgba?: string;
  clock: LiveClockSnapshot;
  weatherBadge?: string | null;
  petEnabled?: boolean;
  isTucked?: boolean;
  petTelemetry?: PetTelemetryState;
  isHovered?: boolean;
  themeMode?: ThemeMode;
  liveLyricLine: string | null;
  liveLyricDurationMs?: number | null;
  liveTimerBadge?: CompactLiveTimerBadge | null;
  timerDurationMs?: number;
  timerRemainingMs?: number;
  timerStatus?: TimerStatus;
  timerLabel?: string;
  idleWidgets?: readonly IdleWidgetKind[];
  idleNoteText?: string;
  idleShowSeconds?: boolean;
  idleBattery?: CompactIdleBatteryInfo | null;
  recordingStatus?: RecordingStatus;
  recordingKind?: RecordingKind | null;
  recordingElapsedMs?: number;
  activeDownload?: DownloadItem | null;
  activeLiveActivity?: LiveActivityItem | null;
  privacyState?: PrivacyStateSnapshot | null;
  privacyIndicatorEnabled?: boolean;
  systemNotice: string | null;
  activeHud?: ActiveNotchHud | null;
  bandsRef: RefObject<Float32Array>;
  hasLiveSignalRef: RefObject<boolean>;
  onExpand: () => void;
  onStopRecording?: () => void;
  onOpenCaptureStudio?: () => void;
  onOpenTimer?: () => void;
  onOpenNotifications?: () => void;
}

function renderLiveActivityIcon(icon: LiveActivityIconKind, color: string) {
  const cls = "h-3 w-3 shrink-0";
  switch (icon) {
    case "git":
      return <GitBranch className={cls} style={{ color }} />;
    case "upload":
      return <Upload className={cls} style={{ color }} />;
    case "download":
      return <Download className={cls} style={{ color }} />;
    case "calendar":
      return <Calendar className={cls} style={{ color }} />;
    case "cpu":
      return <Cpu className={cls} style={{ color }} />;
    case "sparkles":
      return <Sparkles className={cls} style={{ color }} />;
    case "bell":
      return <Bell className={cls} style={{ color }} />;
    default:
      return <Terminal className={cls} style={{ color }} />;
  }
}

function PrivacyDotsBadge({
  privacy,
  enabled,
}: {
  privacy: PrivacyStateSnapshot | null;
  enabled: boolean;
}) {
  const dots = resolveCompactPrivacyDots({
    privacyIndicatorEnabled: enabled,
    cameraActive: Boolean(privacy?.cameraActive),
    micActive: Boolean(privacy?.micActive),
    micMuted: Boolean(privacy?.micMuted),
  });
  if (!dots.hasAnyDot) {
    return null;
  }
  const tooltipParts: string[] = [];
  if (dots.showCameraDot) {
    tooltipParts.push(
      `Camera: ${privacy?.cameraApps.join(", ") || "Active"}`,
    );
  }
  if (dots.showMicDot) {
    tooltipParts.push(`Mic: ${privacy?.micApps.join(", ") || "Active"}`);
  }
  return (
    <span
      title={tooltipParts.join(" · ")}
      aria-label={tooltipParts.join(", ")}
      className="inline-flex shrink-0 items-center gap-1"
    >
      {dots.showCameraDot && (
        <span className="h-2 w-2 rounded-full bg-[#30D158] shadow-[0_0_6px_rgba(48,209,88,0.85)]" />
      )}
      {dots.showMicDot && (
        <span className="h-2 w-2 rounded-full bg-[#FF9F0A] shadow-[0_0_6px_rgba(255,159,10,0.85)]" />
      )}
    </span>
  );
}

export function CompactView({
  compactMode,
  helloIntroRunKey = 0,
  media,
  isPlaying,
  visualizerEnabled = true,
  primaryColor,
  secondaryColor,
  ringColor,
  ringGlowRgba = "rgba(56, 189, 248, 0.42)",
  clock,
  weatherBadge = null,
  petEnabled = true,
  isTucked = false,
  petTelemetry = {
    normX: 0,
    normY: 0,
    distance: 1,
    idleMs: 0,
    cursorActive: false,
  },
  isHovered = false,
  themeMode = "dark",
  liveLyricLine,
  liveLyricDurationMs = null,
  liveTimerBadge = null,
  timerDurationMs = 0,
  timerRemainingMs = 0,
  timerStatus = "IDLE",
  timerLabel = "",
  idleWidgets = [],
  idleNoteText = "",
  idleShowSeconds = false,
  idleBattery = null,
  recordingStatus = "idle",
  recordingKind = null,
  recordingElapsedMs = 0,
  activeDownload = null,
  activeLiveActivity = null,
  privacyState = null,
  privacyIndicatorEnabled = true,
  systemNotice,
  activeHud = null,
  bandsRef,
  hasLiveSignalRef,
  onExpand,
  onStopRecording,
  onOpenCaptureStudio,
  onOpenTimer,
  onOpenNotifications,
}: CompactViewProps) {
  const artGradient = `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`;
  const hasTrack = media.has_active_session && Boolean(media.title.trim());
  const sourceColor = getSourceAccentColor(media.source_name);
  const showingLyricTicker = Boolean(
    liveLyricLine && isPlaying && !systemNotice,
  );

  const isLight = themeMode === "light";

  const privacyDots = resolveCompactPrivacyDots({
    privacyIndicatorEnabled,
    cameraActive: Boolean(privacyState?.cameraActive),
    micActive: Boolean(privacyState?.micActive),
    micMuted: Boolean(privacyState?.micMuted),
  });
  const hasPrivacyDot = privacyDots.hasAnyDot;

  // Smart Auto-Tuck Micro-Notch (132x10px) OR Slim Idle Horizontal Line (132x8 / 120x6 when Pet & Widgets are OFF)
  if (isTucked || (compactMode === "thin_line" && !hasPrivacyDot)) {
    return (
      <div
        onClick={onExpand}
        className={`flex h-full w-full cursor-pointer items-center justify-center gap-1.5 ${
          isLight ? "bg-slate-900/[0.06]" : ""
        }`}
      >
        <span
          aria-hidden="true"
          style={{
            backgroundColor: isPlaying
              ? primaryColor
              : isLight
                ? "rgba(30, 41, 59, 0.72)"
                : "rgba(241, 245, 249, 0.42)",
            boxShadow: isPlaying
              ? `0 0 8px ${primaryColor}AA`
              : isLight
                ? "0 0 0 1px rgba(255, 255, 255, 0.65)"
                : undefined,
          }}
          className={`h-[3px] w-[42px] rounded-full transition-colors duration-300 ${
            isPlaying ? "animate-pulse" : ""
          }`}
        />
        {isTucked && hasPrivacyDot && (
          <PrivacyDotsBadge
            privacy={privacyState}
            enabled={privacyIndicatorEnabled}
          />
        )}
      </div>
    );
  }

  // Privacy-only micro-pill when thin_line is active but Camera or Mic is in use (NEVER hide privacy dots!)
  if (compactMode === "thin_line" && hasPrivacyDot) {
    return (
      <div
        onClick={onExpand}
        className="flex h-full w-full cursor-pointer items-center justify-center gap-2 px-3"
      >
        <PrivacyDotsBadge
          privacy={privacyState}
          enabled={privacyIndicatorEnabled}
        />
        <span
          className={`font-mono text-[9.5px] font-semibold uppercase tracking-wide ${
            isLight ? "text-slate-800" : "text-white/85"
          }`}
        >
          {privacyDots.showCameraDot && privacyDots.showMicDot
            ? "Cam · Mic"
            : privacyDots.showCameraDot
              ? "Camera"
              : "Mic Live"}
        </span>
      </div>
    );
  }

  // Action-Tailored Contextual Micro-HUD (Volume/Brightness Circular Ring, Notifications, Copy, etc.)
  if (activeHud) {
    return (
      <ActionNotchHud
        hud={activeHud}
        onExpand={onExpand}
        onOpenNotifications={onOpenNotifications}
      />
    );
  }

  // Apple-style calligraphic cursive "hello" startup greeting (`FEAT-3.7.2`)
  if (compactMode === "hello") {
    return (
      <div
        onClick={onExpand}
        className="flex h-full w-full cursor-pointer items-center justify-center"
      >
        <HelloIntroView
          key={helloIntroRunKey}
          isLight={isLight}
          accentColor={primaryColor}
        />
      </div>
    );
  }

  // Live Screen / Voice Recording Indicator with 1-click Stop button
  if (recordingStatus === "recording" || recordingStatus === "paused") {
    const isPaused = recordingStatus === "paused";
    return (
      <div
        onClick={() => (onOpenCaptureStudio ? onOpenCaptureStudio() : onExpand())}
        className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.85)] ${
              isPaused ? "opacity-55" : "animate-pulse"
            }`}
          />
          {recordingKind === "audio" ? (
            <Mic
              className={`h-3 w-3 shrink-0 ${
                isLight ? "text-rose-600" : "text-rose-300"
              }`}
            />
          ) : (
            <Video
              className={`h-3 w-3 shrink-0 ${
                isLight ? "text-rose-600" : "text-rose-300"
              }`}
            />
          )}
          <span
            className={`font-mono text-[10.5px] font-bold tracking-wide ${
              isLight ? "text-rose-600" : "text-rose-200"
            }`}
          >
            {isPaused ? "PAUSED" : "REC"}
          </span>
          <span
            className={`font-mono text-[11px] font-semibold tabular-nums ${
              isLight ? "text-slate-900" : "text-white"
            }`}
          >
            {formatRecordingDuration(recordingElapsedMs)}
          </span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onStopRecording?.();
          }}
          aria-label="Stop Recording"
          className={`inline-flex h-5 cursor-pointer items-center gap-1 rounded-full px-2 text-[9.5px] font-semibold text-white transition-colors active:scale-95 ${
            isLight
              ? "bg-rose-600 hover:bg-rose-700"
              : "bg-rose-500/85 hover:bg-rose-500"
          }`}
        >
          <Square className="h-2.5 w-2.5 fill-current" />
          <span>Stop</span>
        </button>
      </div>
    );
  }

  // Local Live Activity Pill (`FEAT-3.8.0`: HTTP/WS/CLI pushed tasks & progress)
  if (compactMode === "live_activity" && activeLiveActivity) {
    const stateAccent =
      activeLiveActivity.state === "success"
        ? "#30D158"
        : activeLiveActivity.state === "warning"
          ? "#FF9F0A"
          : activeLiveActivity.state === "error"
            ? "#FB7185"
            : activeLiveActivity.accentColor ?? primaryColor;
    const hasProgress =
      typeof activeLiveActivity.progress === "number" &&
      Number.isFinite(activeLiveActivity.progress);
    const pct = hasProgress
      ? Math.max(0, Math.min(100, Math.round(activeLiveActivity.progress ?? 0)))
      : null;
    const rightBadge =
      activeLiveActivity.statusText ??
      (pct !== null ? `${pct}%` : activeLiveActivity.state === "success" ? "Done" : null);

    return (
      <div
        onClick={() =>
          onOpenNotifications ? onOpenNotifications() : onExpand()
        }
        className="relative flex h-full w-full cursor-pointer items-center justify-between gap-2 overflow-hidden px-3"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {renderLiveActivityIcon(activeLiveActivity.icon, stateAccent)}
          <span
            className={`truncate text-[10.5px] font-semibold ${
              isLight ? "text-slate-900" : "text-white"
            }`}
          >
            {activeLiveActivity.title}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {rightBadge && (
            <span
              style={{ color: stateAccent }}
              className="font-mono text-[9.5px] font-semibold tabular-nums"
            >
              {rightBadge}
            </span>
          )}
          <PrivacyDotsBadge
            privacy={privacyState}
            enabled={privacyIndicatorEnabled}
          />
        </div>
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-3 bottom-0 h-[2px] overflow-hidden rounded-full ${
            isLight ? "bg-slate-900/10" : "bg-white/12"
          }`}
        >
          <div
            style={{
              width: pct !== null ? `${pct}%` : "48%",
              backgroundColor: stateAccent,
              transition: "width 200ms ease",
            }}
            className={`h-full rounded-full ${pct === null ? "animate-pulse" : ""}`}
          />
        </div>
      </div>
    );
  }

  // Live Download Progress Pill with animated bottom shimmer bar
  if (activeDownload) {
    return (
      <div
        onClick={() => (onOpenCaptureStudio ? onOpenCaptureStudio() : onExpand())}
        className="relative flex h-full w-full cursor-pointer items-center justify-between gap-2 overflow-hidden px-3"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <ArrowDown
            className={`h-3 w-3 shrink-0 animate-bounce ${
              isLight ? "text-sky-600" : "text-cyan-300"
            }`}
          />
          <span
            className={`truncate text-[10.5px] font-semibold ${
              isLight ? "text-slate-900" : "text-white"
            }`}
          >
            {activeDownload.file_name}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[9.5px] tabular-nums">
          <span className={isLight ? "text-slate-600" : "text-white/75"}>
            {formatFileSize(activeDownload.current_bytes)}
          </span>
          {activeDownload.speed_bps > 0 && (
            <span className={isLight ? "text-emerald-700" : "text-emerald-300"}>
              {formatDownloadSpeed(activeDownload.speed_bps)}
            </span>
          )}
          <PrivacyDotsBadge
            privacy={privacyState}
            enabled={privacyIndicatorEnabled}
          />
        </div>
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-3 bottom-0 h-[2px] overflow-hidden rounded-full ${
            isLight ? "bg-slate-900/10" : "bg-white/10"
          }`}
        >
          <div className="h-full w-1/2 animate-pulse rounded-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-cyan-300" />
        </div>
      </div>
    );
  }

  // Active Countdown Timer Pill (running or paused — ALWAYS visible on Docked Notch & Floating Pill!)
  if (compactMode === "timer") {
    const formatted = formatCompactCountdown(timerRemainingMs);
    const isPaused = timerStatus === "PAUSED";
    const frac =
      timerDurationMs > 0
        ? Math.max(0, Math.min(1, timerRemainingMs / timerDurationMs))
        : 0;
    const r = 9.5;
    const circ = 2 * Math.PI * r;
    const dashOffset = circ * (1 - frac);
    const accent = formatted.isUrgent ? "#FB7185" : primaryColor;

    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          onOpenTimer?.();
        }}
        className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex min-w-0 items-center gap-2">
          <div className="relative flex h-[22px] w-[22px] shrink-0 items-center justify-center">
            <svg
              width="22"
              height="22"
              viewBox="0 0 22 22"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -rotate-90"
            >
              <circle
                cx="11"
                cy="11"
                r={r}
                fill="none"
                stroke={isLight ? "rgba(15,23,42,0.14)" : "rgba(255,255,255,0.16)"}
                strokeWidth="2"
              />
              <circle
                cx="11"
                cy="11"
                r={r}
                fill="none"
                stroke={accent}
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={circ}
                strokeDashoffset={dashOffset}
                style={{ transition: "stroke-dashoffset 220ms linear" }}
              />
            </svg>
            <Timer
              className={`h-2.5 w-2.5 ${formatted.isUrgent && !isPaused ? "animate-pulse" : ""}`}
              style={{ color: accent }}
              strokeWidth={2.2}
            />
          </div>
          {timerLabel.trim() && (
            <span
              className={`truncate text-[10.5px] font-medium ${
                isLight ? "text-slate-700" : "text-white/75"
              }`}
            >
              {timerLabel.trim()}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isPaused && (
            <span
              className={`rounded-full px-1.5 py-0.2 font-mono text-[8.5px] font-bold tracking-wider ${
                isLight
                  ? "bg-slate-900/[0.08] text-slate-700"
                  : "bg-amber-400/20 text-amber-300"
              }`}
            >
              PAUSED
            </span>
          )}
          <span
            className={`font-mono text-[12px] font-bold tracking-tight tabular-nums ${
              formatted.isUrgent
                ? isLight
                  ? "animate-pulse text-rose-600"
                  : "animate-pulse text-rose-400"
                : isLight
                  ? "text-slate-900"
                  : "text-white"
            }`}
          >
            {formatted.text}
          </span>
          <PrivacyDotsBadge
            privacy={privacyState}
            enabled={privacyIndicatorEnabled}
          />
        </div>
      </div>
    );
  }

  // Custom Idle Info Widgets Strip (Clock, Weather, Custom Note, Battery)
  if (compactMode === "custom_idle") {
    const activeWidgets = resolveActiveIdleWidgets(idleWidgets, idleNoteText);
    const dividerClass = isLight ? "bg-slate-900/15" : "bg-white/15";

    return (
      <div
        onClick={onExpand}
        className="flex h-full w-full cursor-pointer items-center justify-center gap-2 px-3"
      >
        <div className="flex min-w-0 flex-1 items-center justify-center gap-2 overflow-hidden">
          {activeWidgets.map((kind, idx) => (
            <div key={kind} className="flex min-w-0 items-center gap-2">
              {idx > 0 && (
                <span
                  aria-hidden="true"
                  className={`h-3 w-[1px] shrink-0 ${dividerClass}`}
                />
              )}
              {kind === "clock" && (
                <div className="flex shrink-0 items-center gap-1.5 font-mono tabular-nums">
                  <span
                    className={`text-[11px] font-semibold ${
                      isLight ? "text-slate-900" : "text-white/95"
                    }`}
                  >
                    {idleShowSeconds ? clock.timeWithSeconds : clock.time}
                  </span>
                  <span
                    className={`text-[9.5px] font-medium ${
                      isLight ? "text-slate-600" : "text-white/55"
                    }`}
                  >
                    {clock.dateCompact}
                  </span>
                </div>
              )}
              {kind === "weather" && (
                <span
                  className={`shrink-0 font-mono text-[10.5px] font-medium tabular-nums ${
                    isLight ? "text-slate-800" : "text-white/85"
                  }`}
                >
                  {weatherBadge ?? "☁ --°"}
                </span>
              )}
              {kind === "note" && (
                <div className="flex min-w-0 max-w-[136px] items-center gap-1">
                  <StickyNote
                    className="h-3 w-3 shrink-0"
                    style={{ color: primaryColor }}
                    strokeWidth={2}
                  />
                  <ScrollingLyricText
                    text={idleNoteText.trim()}
                    className={`text-[10.5px] font-medium ${
                      isLight ? "text-slate-800" : "text-white/90"
                    }`}
                  />
                </div>
              )}
              {kind === "system" && (
                <div className="flex shrink-0 items-center gap-1 font-mono text-[10px] font-semibold tabular-nums">
                  {idleBattery?.isCharging ? (
                    <BatteryCharging
                      className={`h-3.5 w-3.5 ${
                        isLight ? "text-emerald-600" : "text-emerald-400"
                      }`}
                    />
                  ) : (
                    <Battery
                      className={`h-3.5 w-3.5 ${
                        isLight ? "text-slate-700" : "text-white/75"
                      }`}
                    />
                  )}
                  <span
                    className={
                      idleBattery?.isCharging
                        ? isLight
                          ? "text-emerald-700"
                          : "text-emerald-300"
                        : isLight
                          ? "text-slate-800"
                          : "text-white/85"
                    }
                  >
                    {idleBattery ? `${idleBattery.percent}%` : "--%"}
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {petEnabled && (
            <MiniPetEmblem
              primaryColor={primaryColor}
              secondaryColor={secondaryColor}
              themeMode={themeMode}
              active={isHovered}
            />
          )}
          <PrivacyDotsBadge
            privacy={privacyState}
            enabled={privacyIndicatorEnabled}
          />
        </div>
      </div>
    );
  }

  // Paused-Mode Cute Minimalist Pet Face (cursor eye-tracking!) + iOS Privacy Dots
  if (compactMode === "pet") {
    return (
      <div
        onClick={onExpand}
        className="relative flex h-full w-full cursor-pointer items-center justify-center px-3"
      >
        <IdlePetFace
          primaryColor={primaryColor}
          secondaryColor={secondaryColor}
          themeMode={themeMode}
          telemetry={petTelemetry}
        />
        {hasPrivacyDot && (
          <div className="absolute right-3 flex items-center">
            <PrivacyDotsBadge
              privacy={privacyState}
              enabled={privacyIndicatorEnabled}
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      onClick={onExpand}
      className="relative flex h-full w-full cursor-pointer items-center justify-between gap-2 overflow-hidden px-3"
    >
      {/* Left: Spinning Mini Vinyl + Concentric Progress Ring + Source Dot + Lyric/Track */}
      <div className="relative z-10 flex min-w-0 flex-1 items-center gap-2">
        <CompactVinylWithProgressRing
          media={media}
          hasTrack={hasTrack}
          isPlaying={isPlaying}
          primaryColor={primaryColor}
          ringColor={ringColor ?? primaryColor}
          ringGlowRgba={ringGlowRgba}
          artGradient={artGradient}
          themeMode={themeMode}
        />
        {hasTrack && (
          <span
            aria-hidden="true"
            title={media.source_name}
            style={{ backgroundColor: sourceColor }}
            className="h-1.5 w-1.5 shrink-0 rounded-full"
          />
        )}

        {showingLyricTicker && liveLyricLine ? (
          <ScrollingLyricText
            text={liveLyricLine}
            lineDurationMs={liveLyricDurationMs}
            className={`text-[11px] font-medium tracking-tight ${
              isLight ? "text-slate-900" : "text-white"
            }`}
          />
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {systemNotice ? (
              <span
                className={`truncate text-[11px] font-medium tracking-tight ${
                  isLight ? "text-slate-900" : "text-white/95"
                }`}
              >
                {systemNotice}
              </span>
            ) : hasTrack ? (
              <span
                key={media.track_key || "idle"}
                className={`track-meta-enter truncate text-[11px] font-medium tracking-tight ${
                  isLight ? "text-slate-900" : "text-white/95"
                }`}
              >
                {media.title}
                {media.artist ? (
                  <span className={isLight ? "text-slate-600" : "text-white/60"}>
                    {" "}
                    · {media.artist}
                  </span>
                ) : null}
              </span>
            ) : (
              <>
                <span
                  className={`shrink-0 font-mono text-[10px] font-semibold tabular-nums ${
                    isLight ? "text-slate-800" : "text-white/80"
                  }`}
                >
                  {clock.time}
                </span>
                {weatherBadge && (
                  <span
                    className={`shrink-0 font-mono text-[10px] font-medium tabular-nums ${
                      isLight ? "text-slate-700" : "text-white/80"
                    }`}
                  >
                    {weatherBadge}
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Right: Minimalist Pet Emblem + Live Background Timer Pill + Selected Visualizer Indicator */}
      <div className="relative z-10 flex shrink-0 items-center gap-1.5">
        {petEnabled && !liveTimerBadge && (
          <MiniPetEmblem
            primaryColor={primaryColor}
            secondaryColor={secondaryColor}
            themeMode={themeMode}
            active={isPlaying || isHovered}
          />
        )}
        {liveTimerBadge && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTimer?.();
            }}
            title={
              liveTimerBadge.kind === "COUNTDOWN"
                ? "Open Countdown Timer"
                : "Open Stopwatch"
            }
            className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums transition-colors ${
              isLight
                ? "border-slate-900/12 bg-slate-900/[0.07] text-slate-900 hover:bg-slate-900/[0.12]"
                : "border-white/15 bg-white/12 text-white hover:bg-white/22"
            }`}
          >
            <span aria-hidden="true">
              {liveTimerBadge.kind === "COUNTDOWN" ? "⏳" : "⏱"}
            </span>
            <span>{liveTimerBadge.label}</span>
          </button>
        )}
        <PrivacyDotsBadge
          privacy={privacyState}
          enabled={privacyIndicatorEnabled}
        />
        {visualizerEnabled && isPlaying && (
          <FftVisualizer
            variant="compact"
            colorHex={primaryColor}
            secondaryColorHex={secondaryColor}
            isPlaying={isPlaying}
            bandsRef={bandsRef}
            hasLiveSignalRef={hasLiveSignalRef}
          />
        )}
      </div>
    </div>
  );
}

const COMPACT_RING_RADIUS = 12.5;

function CompactVinylWithProgressRing({
  media,
  hasTrack,
  isPlaying,
  primaryColor,
  ringColor,
  ringGlowRgba,
  artGradient,
  themeMode,
}: {
  media: SystemMediaState;
  hasTrack: boolean;
  isPlaying: boolean;
  primaryColor: string;
  ringColor: string;
  ringGlowRgba: string;
  artGradient: string;
  themeMode: ThemeMode;
}) {
  const arcRef = useRef<SVGCircleElement | null>(null);
  const anchorRef = useRef({
    baseMs: media.position_ms,
    syncedAtPerfMs: typeof performance !== "undefined" ? performance.now() : 0,
    durationMs: media.duration_ms,
  });

  const showRing = hasTrack && media.duration_ms > 0;
  const initialMetrics = computeVinylProgressRingMetrics(
    media.position_ms,
    media.duration_ms,
    COMPACT_RING_RADIUS,
  );

  // Sync anchor immediately on track change, seek, or GSMTC tick (zero backward lag)
  useEffect(() => {
    const nowPerf = typeof performance !== "undefined" ? performance.now() : 0;
    anchorRef.current = {
      baseMs: media.position_ms,
      syncedAtPerfMs: nowPerf,
      durationMs: media.duration_ms,
    };
    if (arcRef.current && showRing) {
      const m = computeVinylProgressRingMetrics(
        media.position_ms,
        media.duration_ms,
        COMPACT_RING_RADIUS,
      );
      arcRef.current.style.strokeDashoffset = `${m.strokeDashoffset}`;
    }
  }, [media.position_ms, media.duration_ms, media.track_key, showRing]);

  // Lightweight RAF loop ONLY while playing with known duration (0% idle CPU when paused/hidden)
  useEffect(() => {
    if (!showRing || !isPlaying) {
      return;
    }
    let rafId = 0;
    const tick = () => {
      const anchor = anchorRef.current;
      const nowPerf = performance.now();
      const liveMs = interpolatePlaybackPositionMs(
        anchor.baseMs,
        anchor.syncedAtPerfMs,
        nowPerf,
        true,
        anchor.durationMs,
      );
      if (arcRef.current) {
        const m = computeVinylProgressRingMetrics(
          liveMs,
          anchor.durationMs,
          COMPACT_RING_RADIUS,
        );
        arcRef.current.style.strokeDashoffset = `${m.strokeDashoffset}`;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [showRing, isPlaying, media.track_key]);

  const railStroke =
    themeMode === "light"
      ? "rgba(15, 23, 42, 0.16)"
      : "rgba(255, 255, 255, 0.16)";

  return (
    <div className="relative flex h-[28px] w-[28px] shrink-0 items-center justify-center">
      {showRing && (
        <svg
          width="28"
          height="28"
          viewBox="0 0 28 28"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -rotate-90"
        >
          <circle
            cx="14"
            cy="14"
            r={COMPACT_RING_RADIUS}
            fill="none"
            stroke={railStroke}
            strokeWidth="2"
          />
          <circle
            key={media.track_key || "idle"}
            ref={arcRef}
            cx="14"
            cy="14"
            r={COMPACT_RING_RADIUS}
            fill="none"
            stroke={ringColor}
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={initialMetrics.circumference}
            strokeDashoffset={initialMetrics.strokeDashoffset}
            style={{
              transition: "none",
              filter: `drop-shadow(0 0 3px ${ringGlowRgba})`,
            }}
          />
        </svg>
      )}
      <div
        className={`flex items-center justify-center ${
          showRing ? "scale-[0.83]" : ""
        }`}
      >
        <VinylArtwork
          size="compact"
          artworkUrl={media.artwork_data_url}
          title={hasTrack ? media.title : "GlassIsland"}
          dominantColor={primaryColor}
          artGradient={artGradient}
          isPlaying={isPlaying}
          isBuffering={false}
        />
      </div>
    </div>
  );
}
