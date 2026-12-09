import { useEffect, useId, useRef, type RefObject } from "react";
import type { ThemeMode } from "../../store";
import { clampLiquidWaveAmplitude } from "../../utils/weatherLogic";
import type { PillGeometry, PointerState } from "./LiquidGlassRenderer";

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value >= 1 ? 1 : value;
}

function smoothAudioBand(
  current: number,
  target: number,
  attack = 0.24,
  release = 0.08,
): number {
  const safeCurrent = clampUnit(current);
  const safeTarget = clampUnit(target);
  const rate = safeTarget >= safeCurrent ? clampUnit(attack) : clampUnit(release);
  return clampUnit(safeCurrent + (safeTarget - safeCurrent) * rate);
}

function computeAudioEnergyBands(fftBins: Float32Array): {
  bass: number;
  mid: number;
  treble: number;
} {
  const len = fftBins.length;
  if (len === 0) {
    return { bass: 0, mid: 0, treble: 0 };
  }
  const bassEnd = Math.max(1, Math.floor(len * 0.25));
  const midEnd = Math.max(bassEnd + 1, Math.floor(len * 0.65));
  let bassSum = 0;
  let bassCount = 0;
  let midSum = 0;
  let midCount = 0;
  let trebleSum = 0;
  let trebleCount = 0;
  for (let i = 0; i < len; i += 1) {
    const v = clampUnit(fftBins[i] ?? 0);
    if (i < bassEnd) {
      bassSum += v;
      bassCount += 1;
    } else if (i < midEnd) {
      midSum += v;
      midCount += 1;
    } else {
      trebleSum += v;
      trebleCount += 1;
    }
  }
  const bass = bassCount > 0 ? clampUnit(bassSum / bassCount) : 0;
  const mid = midCount > 0 ? clampUnit(midSum / midCount) : bass;
  const treble = trebleCount > 0 ? clampUnit(trebleSum / trebleCount) : mid;
  return { bass, mid, treble };
}

interface LiquidWaveEdgeProps {
  enabled: boolean;
  isPlaying: boolean;
  isHovered: boolean;
  isToastActive: boolean;
  variant?: "expanded" | "compact";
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

/**
 * Converts discrete wave Y samples into a silky Catmull-Rom -> Cubic Bézier closed SVG path.
 */
function buildCatmullRomFillPath(ys: readonly number[], width: number): string {
  const n = ys.length;
  const stepX = width / (n - 1);
  let d = `M 0 0 L 0 ${(ys[0] ?? 0).toFixed(2)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const p0x = Math.max(0, i - 1) * stepX;
    const p0y = ys[Math.max(0, i - 1)] ?? 0;
    const p1x = i * stepX;
    const p1y = ys[i] ?? 0;
    const p2x = (i + 1) * stepX;
    const p2y = ys[i + 1] ?? 0;
    const p3x = Math.min(n - 1, i + 2) * stepX;
    const p3y = ys[Math.min(n - 1, i + 2)] ?? 0;

    const cp1x = p1x + (p2x - p0x) / 6;
    const cp1y = Math.max(0, p1y + (p2y - p0y) / 6);
    const cp2x = p2x - (p3x - p1x) / 6;
    const cp2y = Math.max(0, p2y - (p3y - p1y) / 6);

    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2x.toFixed(2)} ${p2y.toFixed(2)}`;
  }
  return `${d} L ${width} 0 Z`;
}

function buildCatmullRomStrokePath(ys: readonly number[], width: number): string {
  const n = ys.length;
  const stepX = width / (n - 1);
  let d = `M 0 ${(ys[0] ?? 0).toFixed(2)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const p0x = Math.max(0, i - 1) * stepX;
    const p0y = ys[Math.max(0, i - 1)] ?? 0;
    const p1x = i * stepX;
    const p1y = ys[i] ?? 0;
    const p2x = (i + 1) * stepX;
    const p2y = ys[i + 1] ?? 0;
    const p3x = Math.min(n - 1, i + 2) * stepX;
    const p3y = ys[Math.min(n - 1, i + 2)] ?? 0;

    const cp1x = p1x + (p2x - p0x) / 6;
    const cp1y = Math.max(0, p1y + (p2y - p0y) / 6);
    const cp2x = p2x - (p3x - p1x) / 6;
    const cp2y = Math.max(0, p2y - (p3y - p1y) / 6);

    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2x.toFixed(2)} ${p2y.toFixed(2)}`;
  }
  return d;
}

/**
 * Silky Architectural Liquid Wave Edge (`FEAT-3.5.1`).
 * - Smooth Catmull-Rom Cubic Bézier splines with `sin(pi * t)^1.4` edge-taper envelope.
 * - Asymmetric attack/release audio smoothing (`smoothAudioBand`) for liquid inertia.
 * - Dual layered harmonic wave paths (primary gradient body + soft 0.18 phase-offset echo + subtle 0.45 rim).
 * - Supports both `"expanded"` (`6–11px`) and `"compact"` (`2.5–4.5px`) variants with `0%` idle CPU sleep.
 */
export function LiquidWaveEdge({
  enabled,
  isPlaying,
  isHovered,
  isToastActive,
  variant = "expanded",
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
  const bassRef = useRef(0);
  const midRef = useRef(0);
  const trebleRef = useRef(0);
  const pointerPullRef = useRef(0);
  const pointerXRef = useRef(VIEW_WIDTH * 0.5);
  const phaseRef = useRef(0);

  const isCompact = variant === "compact";
  const viewHeight = isCompact ? 8 : 16;
  const maxMainAmp = isCompact ? 3.5 : 10.0;
  const maxEchoAmp = isCompact ? 4.2 : 11.6;

  useEffect(() => {
    const clearPaths = () => {
      echoPathRef.current?.setAttribute("d", "");
      mainFillPathRef.current?.setAttribute("d", "");
      rimStrokePathRef.current?.setAttribute("d", "");
    };

    const activeTarget =
      enabled && (isPlaying || (!isCompact && (isHovered || isToastActive)));
    if (!activeTarget && ampRef.current < 0.06) {
      clearPaths();
      ampRef.current = 0;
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
      const audio = bands
        ? computeAudioEnergyBands(bands)
        : { bass: 0, mid: 0, treble: 0, overall: 0 };

      const targetBass = isPlaying ? Math.max(0.22, audio.bass) : 0;
      const targetMid = isPlaying ? Math.max(0.18, audio.mid) : 0;
      const targetTreble = isPlaying ? Math.max(0.14, audio.treble) : 0;

      bassRef.current = smoothAudioBand(bassRef.current, targetBass, 0.22, 0.075);
      midRef.current = smoothAudioBand(midRef.current, targetMid, 0.22, 0.075);
      trebleRef.current = smoothAudioBand(trebleRef.current, targetTreble, 0.22, 0.075);

      const smoothedEnergy =
        bassRef.current * 0.52 + midRef.current * 0.32 + trebleRef.current * 0.16;

      const rawTargetAmp = !enabled
        ? 0
        : isCompact
          ? isPlaying
            ? 2.2 + smoothedEnergy * 1.3
            : 0
          : (isPlaying ? 5.2 + smoothedEnergy * 4.8 : 0) +
            (isHovered ? 1.6 : 0) +
            (isToastActive ? 2.2 : 0);

      const desiredAmp = clampLiquidWaveAmplitude(rawTargetAmp, maxMainAmp);
      const inertia = 1 - Math.pow(1 - 0.11, dtSec * 60);
      ampRef.current += (desiredAmp - ampRef.current) * inertia;

      if (!activeTarget && ampRef.current < 0.06) {
        ampRef.current = 0;
        bassRef.current = 0;
        midRef.current = 0;
        trebleRef.current = 0;
        clearPaths();
        return;
      }

      phaseRef.current +=
        dtSec * (isPlaying ? 2.1 + smoothedEnergy * 1.7 : 1.25);

      const geom = pillGeometryRef.current;
      const ptr = pointerRef.current;
      const pillLeft = geom.centerX - geom.width * 0.5;
      const relPtrNorm =
        geom.width > 1
          ? Math.max(0, Math.min(1, (ptr.x - pillLeft) / geom.width))
          : 0.5;
      pointerXRef.current +=
        (relPtrNorm * VIEW_WIDTH - pointerXRef.current) * inertia;
      const targetPull = !isCompact && ptr.active && isHovered ? 1 : 0;
      pointerPullRef.current += (targetPull - pointerPullRef.current) * inertia;

      const phase = phaseRef.current;
      const amp = ampRef.current;
      const ptrX = pointerXRef.current;
      const pullStrength = pointerPullRef.current;

      for (let i = 0; i < CONTROL_POINTS; i += 1) {
        const t = i / (CONTROL_POINTS - 1);
        const x = t * VIEW_WIDTH;
        const windowEnv = Math.pow(Math.sin(Math.PI * t), 1.4);

        const h1 = Math.sin(t * Math.PI * 2.2 + phase) * 0.54;
        const h2 = Math.sin(t * Math.PI * 4.2 - phase * 1.2) * 0.30;
        const h3 = Math.cos(t * Math.PI * 6.2 + phase * 1.55) * 0.16;

        const e1 = Math.sin(t * Math.PI * 2.0 - phase * 0.85 + 1.25) * 0.58;
        const e2 = Math.cos(t * Math.PI * 3.8 + phase * 1.1) * 0.32;

        const dx = x - ptrX;
        const magnetic =
          pullStrength > 0.01
            ? Math.exp(-(dx * dx) / (2 * 56 * 56)) * 2.4 * pullStrength
            : 0;

        const mainY = Math.max(
          0,
          (0.48 + (h1 + h2 + h3) * 0.44) * amp + magnetic,
        );
        const echoY = Math.max(
          0,
          (0.46 + (e1 + e2) * 0.44) * (amp * 1.16) + magnetic * 0.65,
        );

        ysMain[i] = clampLiquidWaveAmplitude(mainY * windowEnv, maxMainAmp);
        ysEcho[i] = clampLiquidWaveAmplitude(echoY * windowEnv, maxEchoAmp);
      }

      echoPathRef.current?.setAttribute(
        "d",
        buildCatmullRomFillPath(ysEcho, VIEW_WIDTH),
      );
      mainFillPathRef.current?.setAttribute(
        "d",
        buildCatmullRomFillPath(ysMain, VIEW_WIDTH),
      );
      rimStrokePathRef.current?.setAttribute(
        "d",
        buildCatmullRomStrokePath(ysMain, VIEW_WIDTH),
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
    isCompact,
    maxMainAmp,
    maxEchoAmp,
    bandsRef,
    pointerRef,
    pillGeometryRef,
  ]);

  const insetPx = isCompact
    ? Math.max(12, Math.round(borderRadius * 0.72))
    : Math.max(16, Math.round(borderRadius + 4));
  const isLight = themeMode === "light";

  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${VIEW_WIDTH} ${viewHeight}`}
      preserveAspectRatio="none"
      style={{
        left: `${insetPx}px`,
        right: `${insetPx}px`,
        width: `calc(100% - ${insetPx * 2}px)`,
        height: `${viewHeight}px`,
        bottom: `${-(viewHeight - 2)}px`,
        opacity: enabled ? 1 : 0,
        transition: "opacity 180ms ease",
      }}
      className="pointer-events-none absolute z-[5] overflow-visible"
    >
      <defs>
        <linearGradient id={echoGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop
            offset="0%"
            stopColor={secondaryColor}
            stopOpacity={isLight ? "0.20" : "0.18"}
          />
          <stop offset="68%" stopColor={primaryColor} stopOpacity="0.06" />
          <stop offset="100%" stopColor={primaryColor} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={fillGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop
            offset="0%"
            stopColor={primaryColor}
            stopOpacity={isLight ? "0.34" : "0.42"}
          />
          <stop offset="58%" stopColor={secondaryColor} stopOpacity="0.16" />
          <stop offset="100%" stopColor={secondaryColor} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={strokeGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={primaryColor} stopOpacity="0" />
          <stop offset="22%" stopColor={primaryColor} stopOpacity="0.45" />
          <stop
            offset="50%"
            stopColor="#ffffff"
            stopOpacity={isLight ? "0.62" : "0.42"}
          />
          <stop offset="78%" stopColor={secondaryColor} stopOpacity="0.45" />
          <stop offset="100%" stopColor={secondaryColor} stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Layer 1: Translucent phase-offset harmonic echo crest */}
      <path ref={echoPathRef} fill={`url(#${echoGradId})`} />

      {/* Layer 2: Primary shell fluid wave body */}
      <path ref={mainFillPathRef} fill={`url(#${fillGradId})`} />

      {/* Layer 3: Soft 1px specular accent rim */}
      <path
        ref={rimStrokePathRef}
        fill="none"
        stroke={`url(#${strokeGradId})`}
        strokeWidth={isCompact ? "0.95" : "1.05"}
        strokeLinecap="round"
        style={{
          filter: `drop-shadow(0 1px 4px ${primaryColor}40)`,
        }}
      />
    </svg>
  );
}
