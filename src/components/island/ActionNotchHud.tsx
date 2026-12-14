import {
  ArrowBigUpDash,
  Battery,
  BellRing,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  FolderInput,
  Hash,
  Headphones,
  Leaf,
  Mic,
  MicOff,
  Pipette,
  Plane,
  Rocket,
  Speaker,
  Sun,
  SunDim,
  SunMedium,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from "lucide-react";
import type { ActiveNotchHud } from "../../store";
import {
  isHeadphoneAudioDevice,
  truncateClipboardPreview,
} from "../../utils/hudLogic";
import { CircularRingGauge } from "./CircularRingGauge";

interface ActionNotchHudProps {
  hud: ActiveNotchHud;
  onExpand: () => void;
  onOpenNotifications?: () => void;
}

/**
 * Action-tailored Compact Notch Micro-HUD with animated Circular Progress Ring OSD
 * for Volume, Brightness, Power, Clipboard Copy, Caps Lock, Num Lock, Airplane Mode,
 * Battery Saver, Audio Output, Network, Windows Toast Notifications, Capture, Eyedropper,
 * File Shelf drops, and App Launch.
 */
export function ActionNotchHud({
  hud,
  onExpand,
  onOpenNotifications,
}: ActionNotchHudProps) {
  if (hud.kind === "volume") {
    const val = Math.max(0, Math.min(100, Math.round(hud.value ?? 0)));
    const isMuted = Boolean(hud.muted) || val === 0;
    const color = isMuted ? "#FB7185" : "#38BDF8";

    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2.5 px-3"
      >
        <div className="flex items-center gap-2">
          {isMuted ? (
            <VolumeX className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          ) : val < 45 ? (
            <Volume1 className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          ) : (
            <Volume2 className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          )}
          <span className="text-[11px] font-semibold tracking-tight text-white">
            {isMuted ? "Muted" : "Volume"}
          </span>
        </div>

        <div className="flex flex-1 items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
            <div
              style={{
                width: `${isMuted ? 0 : val}%`,
                backgroundColor: color,
                transition: "width 140ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              className="h-full rounded-full"
            />
          </div>
          <span className="w-7 text-right font-mono text-[10px] font-semibold tabular-nums text-white/90">
            {isMuted ? "0%" : `${val}%`}
          </span>
        </div>

        <CircularRingGauge
          percent={isMuted ? 0 : val}
          size={22}
          strokeWidth={2.5}
          color={color}
        />
      </div>
    );
  }

  if (hud.kind === "brightness") {
    const val = Math.max(0, Math.min(100, Math.round(hud.value ?? 0)));
    const color = "#FBBF24";

    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2.5 px-3"
      >
        <div className="flex items-center gap-2">
          {val < 30 ? (
            <SunDim className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          ) : val < 70 ? (
            <SunMedium className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          ) : (
            <Sun className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          )}
          <span className="text-[11px] font-semibold tracking-tight text-white">
            Brightness
          </span>
        </div>

        <div className="flex flex-1 items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
            <div
              style={{
                width: `${val}%`,
                backgroundColor: color,
                transition: "width 140ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              className="h-full rounded-full"
            />
          </div>
          <span className="w-7 text-right font-mono text-[10px] font-semibold tabular-nums text-white/90">
            {val}%
          </span>
        </div>

        <CircularRingGauge
          percent={val}
          size={22}
          strokeWidth={2.5}
          color={color}
        />
      </div>
    );
  }

  if (hud.kind === "power") {
    const val = Math.max(0, Math.min(100, Math.round(hud.value ?? 100)));
    const charging = Boolean(hud.active);
    const color = charging ? "#34D399" : val <= 20 ? "#FB7185" : "#FBBF24";

    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2.5 px-3"
      >
        <div className="flex items-center gap-2">
          {charging ? (
            <Zap className="h-3.5 w-3.5 shrink-0 fill-current" style={{ color }} />
          ) : (
            <Battery className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          )}
          <span className="text-[11px] font-semibold tracking-tight text-white">
            {hud.title}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10.5px] font-semibold tabular-nums text-white/90">
            {val}%
          </span>
          <CircularRingGauge
            percent={val}
            size={22}
            strokeWidth={2.5}
            color={color}
          />
        </div>
      </div>
    );
  }

  if (hud.kind === "copy") {
    const snippet = hud.detail ? truncateClipboardPreview(hud.detail, 26) : null;
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex shrink-0 items-center gap-1.5">
          <ClipboardCheck className="h-3.5 w-3.5 text-emerald-400" />
          <span className="text-[11px] font-semibold text-white">Copied</span>
        </div>
        {snippet && (
          <span className="min-w-0 truncate rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-white/80">
            {snippet}
          </span>
        )}
      </div>
    );
  }

  if (hud.kind === "capslock" || hud.kind === "numlock") {
    const isOn = Boolean(hud.active);
    const isNumLock = hud.kind === "numlock";
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex items-center gap-1.5">
          {isNumLock ? (
            <Hash
              className={`h-3.5 w-3.5 ${isOn ? "text-sky-300" : "text-white/50"}`}
            />
          ) : (
            <ArrowBigUpDash
              className={`h-3.5 w-3.5 ${isOn ? "text-sky-300" : "text-white/50"}`}
            />
          )}
          <span className="text-[11px] font-semibold text-white">
            {isNumLock ? "Num Lock" : "Caps Lock"}
          </span>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider ${
            isOn
              ? "bg-sky-400/25 text-sky-200 ring-1 ring-sky-400/40"
              : "bg-white/10 text-white/55"
          }`}
        >
          {isOn ? "ON" : "OFF"}
        </span>
      </div>
    );
  }

  if (hud.kind === "airplane") {
    const isOn = Boolean(hud.active);
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex items-center gap-1.5">
          <Plane
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: isOn ? "#38BDF8" : "rgba(226, 232, 240, 0.55)" }}
          />
          <span className="text-[11px] font-semibold text-white">
            Airplane Mode
          </span>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider ${
            isOn
              ? "bg-sky-400/25 text-sky-200 ring-1 ring-sky-400/45"
              : "bg-white/10 text-white/55"
          }`}
        >
          {isOn ? "ON" : "OFF"}
        </span>
      </div>
    );
  }

  if (hud.kind === "battery_saver") {
    const isOn = Boolean(hud.active);
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex items-center gap-1.5">
          <Leaf
            className={`h-3.5 w-3.5 shrink-0 ${
              isOn ? "text-emerald-300" : "text-amber-200/70"
            }`}
          />
          <span className="text-[11px] font-semibold text-white">
            Battery Saver
          </span>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider ${
            isOn
              ? "bg-emerald-400/25 text-emerald-200 ring-1 ring-emerald-400/40"
              : "bg-white/10 text-white/55"
          }`}
        >
          {isOn ? "ON" : "OFF"}
        </span>
      </div>
    );
  }

  if (hud.kind === "audio_device") {
    const deviceLabel = hud.detail?.trim() || "Audio Output";
    const isHeadphone = isHeadphoneAudioDevice(deviceLabel);
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex shrink-0 items-center gap-1.5">
          {isHeadphone ? (
            <Headphones className="h-3.5 w-3.5 text-sky-300" />
          ) : (
            <Speaker className="h-3.5 w-3.5 text-sky-300" />
          )}
          <span className="text-[11px] font-semibold text-white">
            Audio Output
          </span>
        </div>
        <span className="min-w-0 truncate rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/85">
          {deviceLabel}
        </span>
      </div>
    );
  }

  if (hud.kind === "network") {
    const connected = Boolean(hud.active);
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex items-center gap-1.5">
          {connected ? (
            <Wifi className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
          ) : (
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          )}
          <span className="truncate text-[11px] font-semibold text-white">
            {hud.title}
          </span>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[9.5px] font-semibold ${
            connected
              ? "bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-400/35"
              : "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/35"
          }`}
        >
          {hud.detail ?? (connected ? "Online" : "Offline")}
        </span>
      </div>
    );
  }

  if (hud.kind === "notification") {
    const appLabel = hud.appName?.trim() || "Windows";
    const headline =
      hud.title && hud.title.toLowerCase() !== appLabel.toLowerCase()
        ? `${appLabel} · ${hud.title}`
        : appLabel;
    const preview = hud.body?.trim() || hud.detail?.trim() || "";
    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          if (onOpenNotifications) {
            onOpenNotifications();
          } else {
            onExpand();
          }
        }}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center gap-2 px-3"
      >
        <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-sky-300/35 bg-gradient-to-br from-sky-400/25 to-indigo-400/30 shadow-[0_0_10px_rgba(56,189,248,0.3)]">
          <BellRing className="h-3 w-3 text-sky-200" strokeWidth={2} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center leading-tight">
          <span className="truncate text-[10.5px] font-semibold text-white">
            {headline}
          </span>
          {preview && (
            <span className="truncate text-[9.5px] text-white/68">
              {preview}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (hud.kind === "eyedropper") {
    const hex = hud.accent_hex ?? hud.detail ?? "#38BDF8";
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex items-center gap-1.5">
          <Pipette className="h-3.5 w-3.5 text-white/90" />
          <span className="text-[11px] font-semibold text-white">
            Color Picked
          </span>
        </div>
        <div className="flex items-center gap-1.5 rounded-full bg-white/10 px-2 py-0.5">
          <span
            aria-hidden="true"
            style={{ backgroundColor: hex }}
            className="h-2.5 w-2.5 rounded-full ring-1 ring-white/40"
          />
          <span className="font-mono text-[10px] font-semibold text-white">
            {hex}
          </span>
        </div>
      </div>
    );
  }

  if (hud.kind === "download_done") {
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex shrink-0 items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
          <span className="text-[11px] font-semibold text-white">
            {hud.title || "Download Complete"}
          </span>
        </div>
        {hud.detail && (
          <span className="min-w-0 truncate rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
            {hud.detail}
          </span>
        )}
      </div>
    );
  }

  if (hud.kind === "mic_mute") {
    const isMuted = Boolean(hud.muted);
    const color = isMuted ? "#FB7185" : "#30D158";
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
      >
        <div className="flex items-center gap-2">
          {isMuted ? (
            <MicOff className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          ) : (
            <Mic className="h-3.5 w-3.5 shrink-0" style={{ color }} />
          )}
          <span className="text-[11px] font-semibold text-white">
            {hud.title}
          </span>
        </div>
        <span
          style={{
            backgroundColor: `${color}22`,
            color,
          }}
          className="rounded-full px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wide uppercase"
        >
          {isMuted ? "Muted" : "Live"}
        </span>
      </div>
    );
  }

  if (hud.kind === "capture") {
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-center gap-2 px-3"
      >
        <Camera className="h-3.5 w-3.5 text-sky-300" />
        <span className="truncate text-[11px] font-semibold text-white">
          {hud.detail ? hud.detail : hud.title}
        </span>
      </div>
    );
  }

  if (hud.kind === "shelf") {
    return (
      <div
        onClick={onExpand}
        className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-center gap-2 px-3"
      >
        <FolderInput className="h-3.5 w-3.5 text-violet-300" />
        <span className="text-[11px] font-semibold text-white">
          {hud.title}
        </span>
      </div>
    );
  }

  return (
    <div
      onClick={onExpand}
      className="track-meta-enter flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
    >
      <div className="flex shrink-0 items-center gap-1.5">
        <Rocket className="h-3.5 w-3.5 text-sky-300" />
        <span className="text-[11px] font-semibold text-white">Launching</span>
      </div>
      <span className="min-w-0 truncate text-[10.5px] font-medium text-white/80">
        {hud.detail ?? hud.title}
      </span>
    </div>
  );
}
