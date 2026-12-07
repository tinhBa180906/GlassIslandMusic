import { useEffect, useId, useRef, type RefObject } from "react";
import type { ThemeMode } from "../../store";
import { clampLiquidWaveAmplitude } from "../../utils/weatherLogic";
import type { PillGeometry, PointerState } from "./LiquidGlassRenderer";

interface LiquidWaveEdgeProps {
  enabled: boolean;
  isPlaying: boolean;
  isHovered: boolean;
  isToastActive: boolean;
  borderRadius: number;
  primaryColor: string;
  secondaryColor: string;
  themeMode: ThemeMode;
  bandsRef: RefObject<Float32Array>;
  pointerRef: RefObject<PointerState>;
  pillGeometryRef: RefObject<PillGeometry>;
}

const CONTROL_POINTS = 32;
const VIEW_WIDTH = 400;
const VIEW_HEIGHT = 20;

function buildFluidWavePath(ys: readonly number[], width: number): string {
  const n = ys.length;
  const stepX = width / (n - 1);
  let d = `M 0 0 L 0 ${(ys[0] ?? 0).toFixed(2)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const x0 = i * stepX;
    const y0 = ys[i] ?? 0;
    const x1 = (i + 1) * stepX;
    const y1 = ys[i + 1] ?? 0;
    const midX = (x0 + x1) * 0.5;
    d += ` C ${midX.toFixed(2)} ${y0.toFixed(2)}, ${midX.toFixed(2)} ${y1.toFixed(2)}, ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  return `${d} L ${width} 0 Z`;
}

function buildFluidStrokePath(ys: readonly number[], width: number): string {
  const n = ys.length;
  const stepX = width / (n - 1);
  let d = `M 0 ${(ys[0] ?? 0).toFixed(2)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const x0 = i * stepX;
    const y0 = ys[i] ?? 0;
    const x1 = (i + 1) * stepX;
    const y1 = ys[i + 1] ?? 0;
    const midX = (x0 + x1) * 0.5;
    d += ` C ${midX.toFixed(2)} ${y0.toFixed(2)}, ${midX.toFixed(2)} ${y1.toFixed(2)}, ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  return d;
}

/**
 * Natural Silky Fluid Aura Wave (`FEAT-2.3.0`).
 * - Dual softly phase-shifted translucent liquid waves tapered to 0px inside the bottom
 *   corner radius (`Math.pow(Math.sin(Math.PI * t), 2.2)`) for zero jagged joints.
 * - Spring-damped inertia (`lerp` 0.12) across FFT energy, amplitude, and magnetic pointer pull.
 * - Automatically sleeps at 0% CPU when idle and settled (`amp < 0.08`).
 */
export function LiquidWaveEdge({
  enabled,
  isPlaying,
  isHovered,
  isToastActive,
  borderRadius,
  primaryColor,
  secondaryColor,
  themeMode,
  bandsRef,
  pointerRef,
  pillGeometryRef,
}: LiquidWaveEdgeProps) {
  const fillGradId = useId();
  const echoGradId = useId();
  const strokeGradId = useId();

  const echoPathRef = useRef<SVGPathElement | null>(null);
  const mainFillPathRef = useRef<SVGPathElement | null>(null);
  const rimStrokePathRef = useRef<SVGPathElement | null>(null);

  const ampRef = useRef(0);
  const energyRef = useRef(0);
  const pointerPullRef = useRef(0);
  const pointerXRef = useRef(VIEW_WIDTH * 0.5);
  const phaseRef = useRef(0);

  useEffect(() => {
    const clearPaths = () => {
      echoPathRef.current?.setAttribute("d", "");
      mainFillPathRef.current?.setAttribute("d", "");
      rimStrokePathRef.current?.setAttribute("d", "");
    };

    if (!enabled) {
      clearPaths();
      ampRef.current = 0;
      return;
    }

    const activeTarget = isPlaying || isHovered || isToastActive;
    if (!activeTarget && ampRef.current < 0.08) {
      clearPaths();
      return;
    }

    let rafId: number | null = null;
    let lastTime = performance.now();
    const ysMain = new Array<number>(CONTROL_POINTS).fill(0);
    const ysEcho = new Array<number>(CONTROL_POINTS).fill(0);

    const frame = (now: number) => {
      rafId = null;
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const bands = bandsRef.current;
      let bass = 0;
      let mid = 0;
      let treble = 0;
      if (bands && bands.length >= 16) {
        bass =
          ((bands[0] ?? 0) + (bands[1] ?? 0) + (bands[2] ?? 0) + (bands[3] ?? 0)) *
          0.25;
        mid =
          ((bands[5] ?? 0) + (bands[6] ?? 0) + (bands[7] ?? 0) + (bands[8] ?? 0)) *
          0.25;
        treble = ((bands[11] ?? 0) + (bands[12] ?? 0) + (bands[13] ?? 0)) / 3;
      }

      const rawEnergy = isPlaying
        ? Math.min(1, bass * 1.15 + mid * 0.75 + treble * 0.4 + 0.24)
        : 0;
      // Smooth spring-damped inertia
      const inertia = 1 - Math.pow(1 - 0.12, dtSec * 60);
      energyRef.current += (rawEnergy - energyRef.current) * inertia;

      const desiredAmp = clampLiquidWaveAmplitude(
        (isPlaying ? 3.0 + energyRef.current * 5.8 : 0) +
          (isHovered ? 2.4 : 0) +
          (isToastActive ? 3.2 : 0),
        10,
      );
      ampRef.current += (desiredAmp - ampRef.current) * inertia;

      if (!activeTarget && ampRef.current < 0.08) {
        ampRef.current = 0;
        energyRef.current = 0;
        clearPaths();
        return;
      }

      phaseRef.current += dtSec * (isPlaying ? 2.6 + energyRef.current * 2.0 : 1.5);

      const geom = pillGeometryRef.current;
      const ptr = pointerRef.current;
      const pillLeft = geom.centerX - geom.width * 0.5;
      const relPtrNorm =
        geom.width > 1
          ? Math.max(0, Math.min(1, (ptr.x - pillLeft) / geom.width))
          : 0.5;
      pointerXRef.current += (relPtrNorm * VIEW_WIDTH - pointerXRef.current) * inertia;
      const targetPull = ptr.active && isHovered ? 1 : 0;
      pointerPullRef.current += (targetPull - pointerPullRef.current) * inertia;

      const phase = phaseRef.current;
      const amp = ampRef.current;
      const ptrX = pointerXRef.current;
      const pullStrength = pointerPullRef.current;

      for (let i = 0; i < CONTROL_POINTS; i += 1) {
        const t = i / (CONTROL_POINTS - 1);
        const x = t * VIEW_WIDTH;
        // Smooth bell window tapering cleanly to 0 inside bottom corner radius
        const windowEnv = Math.pow(Math.sin(Math.PI * t), 2.2);

        const h1 = Math.sin(t * Math.PI * 2.5 + phase) * 0.54;
        const h2 = Math.sin(t * Math.PI * 4.5 - phase * 1.25) * 0.30;
        const h3 = Math.cos(t * Math.PI * 6.5 + phase * 1.65) * 0.16;

        const e1 = Math.sin(t * Math.PI * 2.2 - phase * 0.85 + 1.1) * 0.56;
        const e2 = Math.cos(t * Math.PI * 4.0 + phase * 1.15) * 0.34;

        const dx = x - ptrX;
        const magnetic =
          pullStrength > 0.01
            ? Math.exp(-(dx * dx) / (2 * 52 * 52)) * 3.4 * pullStrength
            : 0;

        const mainY = Math.max(0, (0.5 + (h1 + h2 + h3) * 0.5) * amp + magnetic);
        const echoY = Math.max(
          0,
          (0.45 + (e1 + e2) * 0.5) * (amp * 1.18) + magnetic * 0.75,
        );

        ysMain[i] = clampLiquidWaveAmplitude(mainY * windowEnv, 12);
        ysEcho[i] = clampLiquidWaveAmplitude(echoY * windowEnv, 14);
      }

      echoPathRef.current?.setAttribute(
        "d",
        buildFluidWavePath(ysEcho, VIEW_WIDTH),
      );
      mainFillPathRef.current?.setAttribute(
        "d",
        buildFluidWavePath(ysMain, VIEW_WIDTH),
      );
      rimStrokePathRef.current?.setAttribute(
        "d",
        buildFluidStrokePath(ysMain, VIEW_WIDTH),
      );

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

  const insetPx = Math.max(16, Math.round(borderRadius + 6));
  const isLight = themeMode === "light";

  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      preserveAspectRatio="none"
      style={{
        left: `${insetPx}px`,
        right: `${insetPx}px`,
        width: `calc(100% - ${insetPx * 2}px)`,
      }}
      className="pointer-events-none absolute -bottom-[17px] z-[5] h-[20px] overflow-visible"
    >
      <defs>
        <linearGradient id={echoGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop
            offset="0%"
            stopColor={secondaryColor}
            stopOpacity={isLight ? "0.26" : "0.22"}
          />
          <stop offset="70%" stopColor={primaryColor} stopOpacity="0.08" />
          <stop offset="100%" stopColor={primaryColor} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={fillGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop
            offset="0%"
            stopColor={primaryColor}
            stopOpacity={isLight ? "0.34" : "0.38"}
          />
          <stop offset="60%" stopColor={secondaryColor} stopOpacity="0.14" />
          <stop offset="100%" stopColor={secondaryColor} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={strokeGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={primaryColor} stopOpacity="0" />
          <stop offset="22%" stopColor={primaryColor} stopOpacity="0.65" />
          <stop offset="50%" stopColor="#ffffff" stopOpacity={isLight ? "0.85" : "0.55"} />
          <stop offset="78%" stopColor={secondaryColor} stopOpacity="0.65" />
          <stop offset="100%" stopColor={secondaryColor} stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Layer 1: Delicate harmonic echo aura */}
      <path ref={echoPathRef} fill={`url(#${echoGradId})`} />

      {/* Layer 2: Primary translucent fluid wave */}
      <path ref={mainFillPathRef} fill={`url(#${fillGradId})`} />

      {/* Feathered specular fluid rim */}
      <path
        ref={rimStrokePathRef}
        fill="none"
        stroke={`url(#${strokeGradId})`}
        strokeWidth="1.25"
        strokeLinecap="round"
        style={{
          filter: `drop-shadow(0 2px 6px ${primaryColor}55)`,
        }}
      />
    </svg>
  );
}
