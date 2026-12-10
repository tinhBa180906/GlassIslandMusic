import { useId } from "react";
import { motion } from "motion/react";
import { HELLO_INTRO_DURATION_MS } from "../../utils/idleDisplayLogic";

interface HelloIntroViewProps {
  isLight: boolean;
  accentColor?: string;
}

/**
 * Continuous calligraphic cursive "hello" path inspired by Apple's macOS/iOS welcome screen.
 * Centered cleanly in `viewBox="0 0 220 68"` with smooth ascender loops (h, l, l) and finishing flourish.
 */
const HELLO_CURSIVE_PATH =
  "M 32 50 " +
  "C 42 46, 56 26, 54 14 " +
  "C 52 9, 44 12, 43 22 " +
  "L 38 52 " +
  "C 42 40, 52 33, 59 35 " +
  "C 64 37, 61 50, 66 52 " +
  "C 72 54, 83 45, 88 37 " +
  "C 91 32, 84 30, 79 34 " +
  "C 73 39, 75 52, 85 52 " +
  "C 95 52, 111 26, 110 14 " +
  "C 109 9, 102 12, 101 22 " +
  "C 99 34, 98 51, 106 52 " +
  "C 115 53, 131 26, 130 14 " +
  "C 129 9, 122 12, 121 22 " +
  "C 119 34, 118 51, 127 52 " +
  "C 135 53, 143 44, 147 37 " +
  "C 152 31, 163 32, 165 40 " +
  "C 167 48, 158 54, 150 52 " +
  "C 143 50, 144 37, 153 34 " +
  "C 162 31, 166 43, 174 42 " +
  "C 180 41, 185 37, 189 34";

/**
 * Apple-style handwritten cursive "hello" startup greeting (`FEAT-3.7.2`).
 * - Write-on stroke over `1.75s`, subtle shimmer hold `~0.65s`, smooth fade-out `~0.45s`.
 * - Adapts stroke gradient cleanly between Obsidian Dark and Porcelain Light surfaces.
 * - Unmounts completely once `HELLO_INTRO_DURATION_MS` (`2900ms`) completes (`0%` idle CPU).
 */
export function HelloIntroView({
  isLight,
  accentColor = "#38BDF8",
}: HelloIntroViewProps) {
  const gradId = useId();
  const totalSec = HELLO_INTRO_DURATION_MS / 1000;

  return (
    <motion.div
      aria-label="Hello"
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: [0, 1, 1, 0], scale: [0.96, 1, 1, 0.985] }}
      transition={{
        duration: totalSec,
        times: [0, 0.08, 0.84, 1],
        ease: "easeInOut",
      }}
      className="flex h-full w-full items-center justify-center px-3"
    >
      <svg
        viewBox="0 0 220 68"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-[28px] w-auto overflow-visible"
        style={{
          filter: isLight
            ? "drop-shadow(0 1px 2px rgba(15, 23, 42, 0.14))"
            : "drop-shadow(0 0 8px rgba(255, 255, 255, 0.35))",
        }}
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
            {isLight ? (
              <>
                <stop offset="0%" stopColor="#0F172A" />
                <stop offset="65%" stopColor="#1E293B" />
                <stop offset="100%" stopColor={accentColor} />
              </>
            ) : (
              <>
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="62%" stopColor="#E2E8F0" />
                <stop offset="100%" stopColor={accentColor} />
              </>
            )}
          </linearGradient>
        </defs>
        <motion.path
          d={HELLO_CURSIVE_PATH}
          stroke={`url(#${gradId})`}
          strokeWidth={4.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0, opacity: 0.92 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{
            pathLength: {
              duration: 1.75,
              ease: [0.32, 0.04, 0.22, 1],
            },
            opacity: { duration: 0.25 },
          }}
        />
      </svg>
    </motion.div>
  );
}
