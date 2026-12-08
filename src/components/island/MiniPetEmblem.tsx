import type { ThemeMode } from "../../store";
import { computePetEyeColors } from "../../utils/petMoodLogic";

interface MiniPetEmblemProps {
  primaryColor?: string;
  secondaryColor?: string;
  themeMode?: ThemeMode;
  active?: boolean;
  className?: string;
}

/**
 * Crisp 18x12px minimalist pet emblem (2 glowing palette-tinted pill eyes + tiny specular dots)
 * matching `IdlePetFace` seamlessly across CompactView, TopStatusHeader, and ControlCenterPanel.
 */
export function MiniPetEmblem({
  primaryColor = "#7DD3FC",
  secondaryColor = "#C4B5FD",
  themeMode = "dark",
  active = true,
  className = "",
}: MiniPetEmblemProps) {
  const colors = computePetEyeColors(
    { primary: primaryColor, secondary: secondaryColor },
    themeMode,
  );
  const eyeFill = active ? colors.eyeFill : "rgba(255, 255, 255, 0.35)";

  return (
    <svg
      width="18"
      height="12"
      viewBox="0 0 18 12"
      aria-hidden="true"
      className={`shrink-0 overflow-visible ${className}`}
    >
      <rect
        x="0.5"
        y="0.5"
        width="17"
        height="11"
        rx="5.5"
        fill={
          themeMode === "light"
            ? "rgba(15, 23, 42, 0.08)"
            : "rgba(255, 255, 255, 0.09)"
        }
        stroke={
          active
            ? themeMode === "light"
              ? "rgba(15, 23, 42, 0.16)"
              : "rgba(255, 255, 255, 0.18)"
            : "rgba(255, 255, 255, 0.10)"
        }
        strokeWidth="0.8"
      />
      <g
        style={
          active
            ? { filter: `drop-shadow(0 0 2.5px ${colors.eyeGlow})` }
            : undefined
        }
      >
        <rect x="4.2" y="3.1" width="3.1" height="5.8" rx="1.55" fill={eyeFill} />
        {active && <circle cx="5.2" cy="4.5" r="0.65" fill="#FFFFFF" opacity="0.92" />}
        <rect x="10.7" y="3.1" width="3.1" height="5.8" rx="1.55" fill={eyeFill} />
        {active && <circle cx="11.7" cy="4.5" r="0.65" fill="#FFFFFF" opacity="0.92" />}
      </g>
    </svg>
  );
}
