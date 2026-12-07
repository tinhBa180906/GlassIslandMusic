import { useEffect, useState } from "react";
import type { ThemeMode } from "../../store";

interface NotchCompanionFaceProps {
  isPlaying: boolean;
  isHovered: boolean;
  accentColor: string;
  themeMode: ThemeMode;
}

/**
 * Minimalist interactive cat companion rendered inside the Compact pill.
 * - Blinks gently every 3.5-5.5s while idle.
 * - Turns eyes into happy `^ ^` curves when music is playing!
 */
export function NotchCompanionFace({
  isPlaying,
  isHovered,
  accentColor,
  themeMode,
}: NotchCompanionFaceProps) {
  const [blinking, setBlinking] = useState(false);

  useEffect(() => {
    if (isPlaying) {
      setBlinking(false);
      return;
    }
    let blinkTimeout: number | null = null;
    let nextTimeout: number | null = null;

    const scheduleBlink = () => {
      const delay = 3500 + Math.floor(Math.random() * 2000);
      nextTimeout = window.setTimeout(() => {
        setBlinking(true);
        blinkTimeout = window.setTimeout(() => {
          setBlinking(false);
          scheduleBlink();
        }, 150);
      }, delay);
    };

    scheduleBlink();
    return () => {
      if (blinkTimeout !== null) window.clearTimeout(blinkTimeout);
      if (nextTimeout !== null) window.clearTimeout(nextTimeout);
    };
  }, [isPlaying]);

  const strokeColor = themeMode === "light" ? "#0f172a" : "#ffffff";
  const gazeX = isHovered ? 0.9 : 0;

  return (
    <svg
      viewBox="0 0 24 20"
      aria-hidden="true"
      className="h-4 w-5 shrink-0 select-none"
    >
      {/* Minimalist cat ears & head silhouette */}
      <path
        d="M4 8 L5.5 2.5 L9.5 6.2 Q12 5.5 14.5 6.2 L18.5 2.5 L20 8 Q21 15 12 16.5 Q3 15 4 8 Z"
        fill={themeMode === "light" ? "rgba(15,23,42,0.10)" : "rgba(255,255,255,0.14)"}
        stroke={strokeColor}
        strokeOpacity="0.6"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Eyes: happy ^ ^ when playing, blink line when blinking, dot eyes when chill */}
      {isPlaying ? (
        <>
          <path
            d="M7.5 10.8 Q9 8.8 10.5 10.8"
            fill="none"
            stroke={accentColor}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M13.5 10.8 Q15 8.8 16.5 10.8"
            fill="none"
            stroke={accentColor}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      ) : blinking ? (
        <>
          <line
            x1="7.8"
            y1="10.4"
            x2="10.2"
            y2="10.4"
            stroke={strokeColor}
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <line
            x1="13.8"
            y1="10.4"
            x2="16.2"
            y2="10.4"
            stroke={strokeColor}
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          <circle cx={9 + gazeX} cy="10.2" r="1.2" fill={strokeColor} />
          <circle cx={15 + gazeX} cy="10.2" r="1.2" fill={strokeColor} />
        </>
      )}
      {/* Tiny nose */}
      <circle cx="12" cy="12.6" r="0.8" fill={accentColor} />
    </svg>
  );
}

/**
 * Playful tiny swinging legs dangling beneath the Compact notch pill when playing or hovered.
 * Strictly `pointer-events-none` and bounded within 12px below the pill.
 */
export function NotchCompanionLegs({
  visible,
  accentColor,
  themeMode,
}: {
  visible: boolean;
  accentColor: string;
  themeMode: ThemeMode;
}) {
  if (!visible) {
    return null;
  }
  const legFill = themeMode === "light" ? "#1e293b" : "#e2e8f0";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute -bottom-[11px] left-1/2 z-[6] flex -translate-x-1/2 items-start gap-2.5"
    >
      <div className="pet-leg-left flex flex-col items-center">
        <span
          style={{ backgroundColor: legFill }}
          className="block h-[8px] w-[3px] rounded-full opacity-90"
        />
        <span
          style={{ backgroundColor: accentColor }}
          className="-mt-[1px] block h-[3px] w-[5px] rounded-full"
        />
      </div>
      <div className="pet-leg-right flex flex-col items-center">
        <span
          style={{ backgroundColor: legFill }}
          className="block h-[8px] w-[3px] rounded-full opacity-90"
        />
        <span
          style={{ backgroundColor: accentColor }}
          className="-mt-[1px] block h-[3px] w-[5px] rounded-full"
        />
      </div>
    </div>
  );
}
