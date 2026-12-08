import { computeRingStrokeDash } from "../../utils/hudLogic";

interface CircularRingGaugeProps {
  percent: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  trackColor?: string;
  glow?: boolean;
  centerLabel?: string;
}

/**
 * Reusable GPU-smooth SVG circular progress ring gauge.
 * Shared across the Compact Volume/Brightness/Power OSD HUDs and the PC System Monitor panel.
 */
export function CircularRingGauge({
  percent,
  size = 24,
  strokeWidth = 2.6,
  color = "#38BDF8",
  trackColor = "rgba(255, 255, 255, 0.16)",
  glow = true,
  centerLabel,
}: CircularRingGaugeProps) {
  const half = size / 2;
  const radius = Math.max(2, half - strokeWidth / 2 - 0.5);
  const { circumference, dashOffset } = computeRingStrokeDash(percent, radius);

  return (
    <div
      style={{ width: size, height: size }}
      className="relative inline-flex shrink-0 items-center justify-center"
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
        className="-rotate-90 overflow-visible"
      >
        <circle
          cx={half}
          cy={half}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={strokeWidth}
        />
        <circle
          cx={half}
          cy={half}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{
            transition:
              "stroke-dashoffset 140ms cubic-bezier(0.22, 1, 0.36, 1), stroke 180ms ease",
            filter: glow ? `drop-shadow(0 0 4px ${color}99)` : undefined,
          }}
        />
      </svg>
      {centerLabel !== undefined && (
        <span className="pointer-events-none absolute font-mono text-[9.5px] font-bold tabular-nums text-white">
          {centerLabel}
        </span>
      )}
    </div>
  );
}
