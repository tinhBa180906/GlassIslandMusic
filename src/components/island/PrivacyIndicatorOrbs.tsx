import type { ThemeMode } from "../../store";

interface MicroDotProps {
  variant: "camera" | "mic";
  sizeClass: string;
  isLight: boolean;
}

function PrivacyMicroDot({ variant, sizeClass, isLight }: MicroDotProps) {
  const isCamera = variant === "camera";
  const backgroundColor = isCamera
    ? isLight
      ? "#248A3D"
      : "#30D158"
    : isLight
      ? "#D97706"
      : "#FF9F0A";

  const boxShadow = isLight
    ? undefined
    : isCamera
      ? "0 0 6px rgba(48, 209, 88, 0.42)"
      : "0 0 6px rgba(255, 159, 10, 0.42)";

  const lightRingClass = isLight
    ? isCamera
      ? "ring-1 ring-emerald-900/10"
      : "ring-1 ring-amber-900/10"
    : "";

  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor, boxShadow }}
      className={`block shrink-0 rounded-full transition-opacity duration-200 ${sizeClass} ${lightRingClass}`}
    />
  );
}

export interface PrivacyIndicatorOrbsProps {
  showCamera: boolean;
  showMic: boolean;
  cameraApps?: readonly string[];
  micApps?: readonly string[];
  themeMode?: ThemeMode;
  size?: "compact" | "header" | "preview";
}

/**
 * Minimal, flat, Apple-grade privacy micro-dots (`HOTFIX-3.8.6`):
 * - Compact / thin-line / tucked: `6px × 6px` (`h-1.5 w-1.5`)
 * - Expanded header & Settings swatch: `7px × 7px` (`h-[7px] w-[7px]`)
 * - Static crisp micro-dots with calm glow (0% idle GPU cost) and `pointer-events-none` on compact.
 */
export function PrivacyIndicatorOrbs({
  showCamera,
  showMic,
  cameraApps = [],
  micApps = [],
  themeMode = "dark",
  size = "compact",
}: PrivacyIndicatorOrbsProps) {
  if (!showCamera && !showMic) {
    return null;
  }

  const isLight = themeMode === "light";
  const sizeClass = size === "compact" ? "h-1.5 w-1.5" : "h-[7px] w-[7px]";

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
      className={`inline-flex shrink-0 items-center gap-1.5 transition-opacity duration-200 ${
        size === "compact" ? "pointer-events-none" : ""
      }`}
    >
      {showCamera && (
        <PrivacyMicroDot
          variant="camera"
          sizeClass={sizeClass}
          isLight={isLight}
        />
      )}
      {showMic && (
        <PrivacyMicroDot variant="mic" sizeClass={sizeClass} isLight={isLight} />
      )}
    </span>
  );
}
