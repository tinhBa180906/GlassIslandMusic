import { useEffect, useId, useRef, type RefObject } from "react";
import type { ThemeMode } from "../../store";
import { clampLiquidWaveAmplitude } from "../../utils/weatherLogic";
import type { PillGeometry, PointerState } from "./LiquidGlassRenderer";

interface LiquidWaveEdgeProps {
  enabled: boolean;
  isPlaying: boolean;
  isHovered: boolean;
  isToastActive: boolean;
  primaryColor: string;
  secondaryColor: string;
  themeMode: ThemeMode;
  bandsRef: RefObject<Float32Array>;
  pointerRef: RefObject<PointerState>;
  pillGeometryRef: RefObject<PillGeometry>;
}

const CONTROL_POINTS = 28;
const VIEW_WIDTH = 400;
const VIEW_HEIGHT = 18;

function buildSmoothWavePaths(
  ys: readonly number[],
  width: number,
): { fillD: string; strokeD: string } {
  const n = ys.length;
  const stepX = width / (n - 1);
  let strokeD = `M 0 ${(ys[0] ?? 0).toFixed(2)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const x0 = i * stepX;
    const y0 = ys[i] ?? 0;
    const x1 = (i + 1) * stepX;
    const y1 = ys[i + 1] ?? 0;
    const midX = (x0 + x1) * 0.5;
    strokeD += ` C ${midX.toFixed(2)} ${y0.toFixed(2)}, ${midX.toFixed(2)} ${y1.toFixed(2)}, ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  const fillD = `M 0 0 L ${width} 0 L ${width} ${(ys[n - 1] ?? 0).toFixed(2)} ${strokeD.replace(/^M\s+0\s+[-0-9.]+/, "")} L 0 0 Z`;
  // Build closed fill cleanly from left to right along stroke then back along y=0
  const closedFillD = `${strokeD} L ${width} 0 L 0 0 Z`;
  return { fillD: closedFillD || fillD, strokeD };
}

/**
 * Organic Liquid-Wave Bottom Border (`FEAT-2.0.0`).
 * - Updates SVG Bézier path strictly via DOM refs inside `requestAnimationFrame` (ZERO React re-renders).
 * - Reacts to FFT bass/mid/treble energy, magnetic cursor X proximity, and toast pulses.
 * - Automatically stops RAF loop when idle and amplitude decays below `0.08` (0% idle CPU).
 */
export function LiquidWaveEdge({
  enabled,
  isPlaying,
  isHovered,
  isToastActive,
  primaryColor,
  secondaryColor,
  themeMode,
  bandsRef,
  pointerRef,
  pillGeometryRef,
}: LiquidWaveEdgeProps) {
  const gradId = useId();
  const fillPathRef = useRef<SVGPathElement | null>(null);
  const strokePathRef = useRef<SVGPathElement | null>(null);
  const ampRef = useRef(0);
  const phaseRef = useRef(0);

  useEffect(() => {
    if (!enabled) {
      if (fillPathRef.current) fillPathRef.current.setAttribute("d", "");
      if (strokePathRef.current) strokePathRef.current.setAttribute("d", "");
      ampRef.current = 0;
      return;
    }

    const activeTarget = isPlaying || isHovered || isToastActive;
    if (!activeTarget && ampRef.current < 0.08) {
      if (fillPathRef.current) fillPathRef.current.setAttribute("d", "");
      if (strokePathRef.current) strokePathRef.current.setAttribute("d", "");
      return;
    }

    let rafId: number | null = null;
    let lastTime = performance.now();
    const ys = new Array<number>(CONTROL_POINTS).fill(0);

    const frame = (now: number) => {
      rafId = null;
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      // Read smoothed FFT energy from shared Float32Array ref
      const bands = bandsRef.current;
      let bass = 0;
      let mid = 0;
      let treble = 0;
      if (bands && bands.length >= 16) {
        bass = ((bands[0] ?? 0) + (bands[1] ?? 0) + (bands[2] ?? 0) + (bands[3] ?? 0)) * 0.25;
        mid = ((bands[5] ?? 0) + (bands[6] ?? 0) + (bands[7] ?? 0) + (bands[8] ?? 0)) * 0.25;
        treble = ((bands[11] ?? 0) + (bands[12] ?? 0) + (bands[13] ?? 0)) / 3;
      }

      const audioEnergy = isPlaying
        ? Math.min(1, bass * 1.1 + mid * 0.8 + treble * 0.5 + 0.28)
        : 0;
      const desiredAmp = clampLiquidWaveAmplitude(
        (isPlaying ? 3.2 + audioEnergy * 5.8 : 0) +
          (isHovered ? 2.6 : 0) +
          (isToastActive ? 3.4 : 0),
        10,
      );

      const lerpK = 1 - Math.exp(-dtSec * 7.5);
      ampRef.current += (desiredAmp - ampRef.current) * lerpK;

      if (!activeTarget && ampRef.current < 0.08) {
        ampRef.current = 0;
        if (fillPathRef.current) fillPathRef.current.setAttribute("d", "");
        if (strokePathRef.current) strokePathRef.current.setAttribute("d", "");
        return;
      }

      phaseRef.current += dtSec * (isPlaying ? 3.6 + audioEnergy * 2.4 : 2.1);

      // Compute normalized cursor X inside pill [0..VIEW_WIDTH]
      const geom = pillGeometryRef.current;
      const ptr = pointerRef.current;
      const pillLeft = geom.centerX - geom.width * 0.5;
      const relPtrNorm =
        geom.width > 1
          ? Math.max(0, Math.min(1, (ptr.x - pillLeft) / geom.width))
          : 0.5;
      const ptrX = relPtrNorm * VIEW_WIDTH;

      const phase = phaseRef.current;
      const amp = ampRef.current;

      for (let i = 0; i < CONTROL_POINTS; i += 1) {
        const t = i / (CONTROL_POINTS - 1);
        const x = t * VIEW_WIDTH;
        // Taper smoothly to 0 at left/right corners so wave never breaks pill radius
        const edgeEnvelope = Math.sin(t * Math.PI);
        const softEnvelope = edgeEnvelope * edgeEnvelope;

        const w1 = Math.sin(t * Math.PI * 3.0 + phase) * 0.52;
        const w2 = Math.sin(t * Math.PI * 5.5 - phase * 1.35) * 0.28;
        const w3 = Math.cos(t * Math.PI * 8.0 + phase * 1.9) * (0.14 + treble * 0.2);

        let magneticPull = 0;
        if (ptr.active && isHovered) {
          const dx = x - ptrX;
          magneticPull = Math.exp(-(dx * dx) / (2 * 44 * 44)) * 3.2;
        }

        const rawY = Math.max(0, (0.52 + (w1 + w2 + w3) * 0.48) * amp + magneticPull);
        ys[i] = clampLiquidWaveAmplitude(rawY * softEnvelope, 11);
      }

      const { fillD, strokeD } = buildSmoothWavePaths(ys, VIEW_WIDTH);
      if (fillPathRef.current) {
        fillPathRef.current.setAttribute("d", fillD);
      }
      if (strokePathRef.current) {
        strokePathRef.current.setAttribute("d", strokeD);
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [
    enabled,
    isPlaying,
    isHovered,
    isToastActive,
    bandsRef,
    pointerRef,
    pillGeometryRef,
  ]);

  if (!enabled) {
    return null;
  }

  const fillColor =
    themeMode === "light"
      ? "rgba(246, 248, 252, 0.86)"
      : "rgba(11, 13, 18, 0.82)";

  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-4 -bottom-[15px] z-[5] h-[18px] w-[calc(100%-32px)] overflow-visible"
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={primaryColor} stopOpacity="0.15" />
          <stop offset="25%" stopColor={primaryColor} stopOpacity="0.9" />
          <stop offset="75%" stopColor={secondaryColor} stopOpacity="0.9" />
          <stop offset="100%" stopColor={secondaryColor} stopOpacity="0.15" />
        </linearGradient>
      </defs>
      <path ref={fillPathRef} fill={fillColor} />
      <path
        ref={strokePathRef}
        fill="none"
        stroke={`url(#${gradId})`}
        strokeWidth="1.6"
        strokeLinecap="round"
        style={{
          filter: `drop-shadow(0 2px 6px ${primaryColor}80)`,
        }}
      />
    </svg>
  );
}

/**
 * Subtle top-edge concave notch fillets so the Island feels organically anchored to the top bezel.
 */
export function ConcaveNotchFillets({
  themeMode,
  visible,
}: {
  themeMode: ThemeMode;
  visible: boolean;
}) {
  if (!visible) {
    return null;
  }
  const fill =
    themeMode === "light"
      ? "rgba(246, 248, 252, 0.72)"
      : "rgba(11, 13, 18, 0.72)";
  return (
    <>
      <svg
        aria-hidden="true"
        viewBox="0 0 12 12"
        className="pointer-events-none absolute -left-[10px] top-0 h-[10px] w-[10px] opacity-85"
      >
        <path d="M12 0 L0 0 C6.5 0 12 4.5 12 12 Z" fill={fill} />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 12 12"
        className="pointer-events-none absolute -right-[10px] top-0 h-[10px] w-[10px] opacity-85"
      >
        <path d="M0 0 L12 0 C5.5 0 0 4.5 0 12 Z" fill={fill} />
      </svg>
    </>
  );
}
