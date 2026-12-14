import type { ThemeMode } from "../../store";

interface OpticalGemOrbProps {
  variant: "camera" | "mic";
  sizePx: number;
  isLight: boolean;
}

function OpticalGemOrb({ variant, sizePx, isLight }: OpticalGemOrbProps) {
  const isCamera = variant === "camera";
  const background = isCamera
    ? isLight
      ? "radial-gradient(circle at 32% 28%, #D1FAE5 0%, #34D399 26%, #059669 68%, #065F46 100%)"
      : "radial-gradient(circle at 32% 28%, #ECFDF5 0%, #6EE7B7 24%, #10B981 62%, #047857 100%)"
    : isLight
      ? "radial-gradient(circle at 32% 28%, #FEF3C7 0%, #F59E0B 26%, #EA580C 68%, #9A3412 100%)"
      : "radial-gradient(circle at 32% 28%, #FFFBEB 0%, #FCD34D 22%, #F97316 64%, #C2410C 100%)";

  const boxShadow = isCamera
    ? isLight
      ? "inset 0 1px 1px rgba(255,255,255,0.75), 0 0 0 0.75px rgba(6,95,70,0.22), 0 0 5px rgba(5,150,105,0.38)"
      : "inset 0 1px 1px rgba(255,255,255,0.75), 0 0 0 0.75px rgba(255,255,255,0.32), 0 0 6px rgba(16,185,129,0.65), 0 0 14px rgba(52,211,153,0.32)"
    : isLight
      ? "inset 0 1px 1px rgba(255,255,255,0.75), 0 0 0 0.75px rgba(154,52,18,0.22), 0 0 5px rgba(234,88,12,0.38)"
      : "inset 0 1px 1px rgba(255,255,255,0.75), 0 0 0 0.75px rgba(255,255,255,0.32), 0 0 6px rgba(249,115,22,0.68), 0 0 14px rgba(251,191,36,0.32)";

  const auraBg = isCamera
    ? isLight
      ? "radial-gradient(circle, rgba(5,150,105,0.32) 0%, transparent 72%)"
      : "radial-gradient(circle, rgba(52,211,153,0.48) 0%, transparent 72%)"
    : isLight
      ? "radial-gradient(circle, rgba(234,88,12,0.32) 0%, transparent 72%)"
      : "radial-gradient(circle, rgba(251,191,36,0.48) 0%, transparent 72%)";

  return (
    <span
      aria-hidden="true"
      style={{ width: sizePx, height: sizePx }}
      className="relative inline-flex shrink-0 items-center justify-center"
    >
      <span
        style={{
          width: sizePx + 8,
          height: sizePx + 8,
          background: auraBg,
        }}
        className="glass-orb-aura pointer-events-none absolute rounded-full"
      />
      <span
        style={{
          width: sizePx,
          height: sizePx,
          background,
          boxShadow,
        }}
        className="relative block rounded-full"
      />
    </span>
  );
}

export interface PrivacyIndicatorOrbsProps {
  showCamera: boolean;
  showMic: boolean;
  cameraApps?: readonly string[];
  micApps?: readonly string[];
  themeMode?: ThemeMode;
  size?: "compact" | "header" | "preview";
  wrapCapsule?: boolean;
}

/**
 * Multi-layered Optical Glass Gem Orbs (`HOTFIX-3.8.5`):
 * - Camera: Emerald-Jade Aurora Crystal
 * - Microphone: Warm Amber-Coral Crystal
 * Renders strictly nothing when both `showCamera` and `showMic` are false.
 */
export function PrivacyIndicatorOrbs({
  showCamera,
  showMic,
  cameraApps = [],
  micApps = [],
  themeMode = "dark",
  size = "compact",
  wrapCapsule = false,
}: PrivacyIndicatorOrbsProps) {
  if (!showCamera && !showMic) {
    return null;
  }

  const isLight = themeMode === "light";
  const sizePx = size === "header" ? 8.5 : 9;
  const bothActive = showCamera && showMic;
  const useCapsule = wrapCapsule || bothActive;

  const tooltipParts: string[] = [];
  if (showCamera) {
    tooltipParts.push(`Camera: ${cameraApps.join(", ") || "Active"}`);
  }
  if (showMic) {
    tooltipParts.push(`Mic: ${micApps.join(", ") || "Active"}`);
  }
  const title = tooltipParts.join(" · ");

  return (
    <span
      title={title}
      aria-label={tooltipParts.join(", ")}
      className={
        useCapsule
          ? `inline-flex shrink-0 items-center gap-1.5 rounded-full border px-1.5 py-0.5 ${
              isLight
                ? "border-slate-900/10 bg-white/65 shadow-sm"
                : "border-white/15 bg-white/[0.06]"
            }`
          : "inline-flex shrink-0 items-center gap-1.5"
      }
    >
      {showCamera && (
        <OpticalGemOrb variant="camera" sizePx={sizePx} isLight={isLight} />
      )}
      {showMic && (
        <OpticalGemOrb variant="mic" sizePx={sizePx} isLight={isLight} />
      )}
    </span>
  );
}
