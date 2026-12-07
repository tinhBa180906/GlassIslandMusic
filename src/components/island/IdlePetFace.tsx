import { useEffect, useState } from "react";
import type { PetTelemetryState } from "../../hooks/usePetTelemetry";
import type { ThemeMode } from "../../store";
import {
  SLEEPY_IDLE_THRESHOLD_MS,
  computeCursorGazeOffset,
  computePetEyeColors,
  isPetCloseProximity,
  pickNextPetMood,
  type PetMood,
} from "../../utils/petMoodLogic";

interface IdlePetFaceProps {
  primaryColor: string;
  secondaryColor: string;
  themeMode: ThemeMode;
  telemetry: PetTelemetryState;
}

const GAZE_POSITIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [-4.2, 0.3],
  [0, -0.8],
  [4.2, 0.3],
  [-2.6, -0.6],
  [2.6, 0.5],
];

/**
 * Adorable minimalist paused-mode pet face rendered centered inside the Compact pill
 * whenever music is not playing.
 * - Tracks the user's cursor smoothly across the entire Windows desktop (`system_get_pet_telemetry`).
 * - Perks up with brighter rosy cheeks & waving paw when the cursor glides close to the notch.
 * - Seamlessly blends back into autonomous eye darting, micro-blinks, winking & smiling when
 *   the cursor rests, and transitions to cozy `sleepy` (`- -` + `z`) after 45s of PC idle.
 * - Strictly GPU-composited (`transform`, `opacity`) and `pointer-events-none`.
 */
export function IdlePetFace({
  primaryColor,
  secondaryColor,
  themeMode,
  telemetry,
}: IdlePetFaceProps) {
  const [autonomousMood, setAutonomousMood] = useState<PetMood>("look_around");
  const [blinking, setBlinking] = useState(false);
  const [gazeIdx, setGazeIdx] = useState(0);

  const colors = computePetEyeColors(
    { primary: primaryColor, secondary: secondaryColor },
    themeMode,
  );

  const isSleepy = telemetry.idleMs >= SLEEPY_IDLE_THRESHOLD_MS;
  const isTrackingCursor = !isSleepy && telemetry.cursorActive;
  const isCloseProximity =
    !isSleepy && isPetCloseProximity(telemetry.distance, telemetry.cursorActive);

  // Rotate autonomous moods every ~5.6s when cursor is resting and PC is awake
  useEffect(() => {
    if (isSleepy || isTrackingCursor) {
      return;
    }
    let step = 1;
    const id = window.setInterval(() => {
      step += 1;
      setAutonomousMood((prev) => pickNextPetMood(prev, telemetry.idleMs, step));
    }, 5600);
    return () => window.clearInterval(id);
  }, [isSleepy, isTrackingCursor, telemetry.idleMs]);

  // Organic autonomous eye darting when cursor is resting
  useEffect(() => {
    if (isSleepy || isTrackingCursor || autonomousMood === "happy") {
      setGazeIdx(0);
      return;
    }
    const id = window.setInterval(() => {
      setGazeIdx((prev) => (prev + 1) % GAZE_POSITIONS.length);
    }, 2100);
    return () => window.clearInterval(id);
  }, [isSleepy, isTrackingCursor, autonomousMood]);

  // Effective displayed mood:
  // - Sleepy after 45s of PC idle
  // - Close proximity delight -> playful wave with tracking eyes
  // - Active cursor tracking -> attentive open tracking eyes
  // - Resting cursor -> autonomous rotating cute moods
  const effectiveMood: PetMood = isSleepy
    ? "sleepy"
    : isCloseProximity
      ? "wave"
      : isTrackingCursor
        ? "look_around"
        : autonomousMood;

  // Natural micro-blinks every 2.6-4.6s whenever eyes are open
  useEffect(() => {
    if (effectiveMood === "sleepy" || effectiveMood === "happy") {
      setBlinking(false);
      return;
    }
    let nextTimer: number | null = null;
    let blinkTimer: number | null = null;

    const schedule = () => {
      const delay = 2600 + Math.floor(Math.random() * 2000);
      nextTimer = window.setTimeout(() => {
        setBlinking(true);
        blinkTimer = window.setTimeout(() => {
          setBlinking(false);
          schedule();
        }, 140);
      }, delay);
    };

    schedule();
    return () => {
      if (nextTimer !== null) window.clearTimeout(nextTimer);
      if (blinkTimer !== null) window.clearTimeout(blinkTimer);
    };
  }, [effectiveMood]);

  const cursorGaze = computeCursorGazeOffset(telemetry.normX, telemetry.normY);
  const [autoGx, autoGy] = GAZE_POSITIONS[gazeIdx] ?? [0, 0];

  const gx = isSleepy ? 0 : isTrackingCursor ? cursorGaze.gx : autoGx;
  const gy = isSleepy ? 0 : isTrackingCursor ? cursorGaze.gy : autoGy;
  const tiltDeg = isSleepy
    ? 0
    : isTrackingCursor
      ? cursorGaze.tiltDeg
      : effectiveMood === "wink"
        ? -4
        : effectiveMood === "curious"
          ? 3.5
          : 0;

  const eyeTransition = isTrackingCursor
    ? "transform 110ms cubic-bezier(0.22, 1, 0.36, 1)"
    : "transform 460ms cubic-bezier(0.22, 1, 0.36, 1)";

  const headTransition = isTrackingCursor
    ? "transform 150ms cubic-bezier(0.22, 1, 0.36, 1)"
    : "transform 420ms cubic-bezier(0.22, 1, 0.36, 1)";

  const blushOpacity = isCloseProximity
    ? 0.94
    : effectiveMood === "happy" ||
        effectiveMood === "wave" ||
        effectiveMood === "wink"
      ? 0.85
      : 0.48;

  const glintShiftX = isTrackingCursor ? gx * 0.14 : 0;
  const glintShiftY = isTrackingCursor ? gy * 0.14 : 0;

  return (
    <div className="track-meta-enter pointer-events-none flex h-full w-full items-center justify-center">
      <svg
        viewBox="0 0 132 32"
        aria-hidden="true"
        className="pointer-events-none h-[30px] w-[132px] overflow-visible"
      >
        <g
          style={{
            transform: `rotate(${tiltDeg}deg)`,
            transformOrigin: "66px 16px",
            transition: headTransition,
          }}
        >
          {/* Soft rosy cheek blushes */}
          <ellipse
            cx="40"
            cy="21.5"
            rx="5.5"
            ry="2.6"
            fill={colors.blushFill}
            style={{
              opacity: blushOpacity,
              transition: "opacity 260ms ease",
            }}
          />
          <ellipse
            cx="92"
            cy="21.5"
            rx="5.5"
            ry="2.6"
            fill={colors.blushFill}
            style={{
              opacity: blushOpacity,
              transition: "opacity 260ms ease",
            }}
          />

          {/* Eyes Group with silky OS-wide cursor gaze / autonomous eye darting */}
          <g
            style={{
              transform: `translate(${gx}px, ${gy}px)`,
              transition: eyeTransition,
              filter: `drop-shadow(0 0 6px ${colors.eyeGlow})`,
            }}
          >
            {effectiveMood === "happy" ? (
              <>
                <path
                  d="M44 17.5 Q50.5 10 57 17.5"
                  fill="none"
                  stroke={colors.eyeFill}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                <path
                  d="M75 17.5 Q81.5 10 88 17.5"
                  fill="none"
                  stroke={colors.eyeFill}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
              </>
            ) : effectiveMood === "sleepy" ? (
              <>
                <path
                  d="M44 16.5 Q50.5 19.5 57 16.5"
                  fill="none"
                  stroke={colors.eyeFill}
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  opacity="0.82"
                />
                <path
                  d="M75 16.5 Q81.5 19.5 88 16.5"
                  fill="none"
                  stroke={colors.eyeFill}
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  opacity="0.82"
                />
              </>
            ) : blinking ? (
              <>
                <rect
                  x="44"
                  y="15"
                  width="13"
                  height="2.6"
                  rx="1.3"
                  fill={colors.eyeFill}
                />
                <rect
                  x="75"
                  y="15"
                  width="13"
                  height="2.6"
                  rx="1.3"
                  fill={colors.eyeFill}
                />
              </>
            ) : (
              <>
                {/* Left Pill/Oval Eye */}
                <rect
                  x="45.5"
                  y={effectiveMood === "curious" ? "7.5" : "9"}
                  width="10.5"
                  height={effectiveMood === "curious" ? "15" : "13.5"}
                  rx="5.25"
                  fill={colors.eyeFill}
                />
                <circle
                  cx={49 + glintShiftX}
                  cy={12.2 + glintShiftY}
                  r="1.8"
                  fill="#FFFFFF"
                  opacity="0.94"
                />

                {/* Right Eye (wink curve in wink mode, bright pill otherwise) */}
                {effectiveMood === "wink" ? (
                  <path
                    d="M75.5 16 Q81.5 11.5 87.5 16"
                    fill="none"
                    stroke={colors.eyeFill}
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                ) : (
                  <>
                    <rect
                      x="76"
                      y="9"
                      width="10.5"
                      height="13.5"
                      rx="5.25"
                      fill={colors.eyeFill}
                    />
                    <circle
                      cx={79.5 + glintShiftX}
                      cy={12.2 + glintShiftY}
                      r="1.8"
                      fill="#FFFFFF"
                      opacity="0.94"
                    />
                  </>
                )}
              </>
            )}
          </g>

          {/* Subtle cute mouth */}
          {effectiveMood === "curious" ? (
            <circle
              cx="66"
              cy="22"
              r="1.8"
              fill="none"
              stroke={colors.eyeFill}
              strokeWidth="1.5"
              opacity="0.85"
            />
          ) : effectiveMood === "happy" ||
            effectiveMood === "wave" ||
            effectiveMood === "wink" ? (
            <path
              d="M61.5 21 Q63.8 23.6 66 21 Q68.2 23.6 70.5 21"
              fill="none"
              stroke={colors.eyeFill}
              strokeWidth="1.7"
              strokeLinecap="round"
              opacity="0.88"
            />
          ) : null}

          {/* Adorable waving tiny paw in wave / close-proximity mood */}
          {effectiveMood === "wave" && (
            <g className="pet-paw-wave">
              <circle cx="110" cy="18" r="4.6" fill={colors.pawFill} />
              <circle cx="107.2" cy="13.2" r="1.5" fill={colors.pawFill} />
              <circle cx="110.2" cy="12.2" r="1.5" fill={colors.pawFill} />
              <circle cx="113.2" cy="13.4" r="1.5" fill={colors.pawFill} />
            </g>
          )}

          {/* Tiny floating z sparkle in sleepy mood */}
          {effectiveMood === "sleepy" && (
            <text
              x="104"
              y="13"
              fill={colors.eyeFill}
              fontSize="9"
              fontWeight="700"
              className="pet-z-float"
            >
              z
            </text>
          )}
        </g>
      </svg>
    </div>
  );
}
