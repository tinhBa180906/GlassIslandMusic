import { useEffect, useRef, type RefObject } from "react";
import { animate, useMotionValue } from "motion/react";
import {
  AlertTriangle,
  Heart,
  Info,
  Leaf,
  ListPlus,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { VisibleIslandState } from "../../store";
import type { PillGeometry } from "../glass/LiquidGlassRenderer";
import {
  computeSplitPillGeometry,
  interpolateSplitBlob,
  SPLIT_PILL_DIAMETER,
  WINDOW_HEIGHT_PX,
  WINDOW_WIDTH_PX,
  type SplitActivityEvent,
  type SplitBlobUniforms,
} from "./splitPillLogic";

const SPLIT_SPRING = {
  type: "spring" as const,
  stiffness: 420,
  damping: 26,
  mass: 0.85,
};

export function SplitPillIcon({
  activity,
  compact = false,
}: {
  activity: SplitActivityEvent;
  compact?: boolean;
}) {
  const iconClass = compact ? "h-3 w-3" : "h-4 w-4";
  const style = { color: activity.accentHex };

  switch (activity.kind) {
    case "TRACK_CHANGE":
      return <SkipForward className={iconClass} style={style} strokeWidth={2} />;
    case "VOLUME":
      return (
        <div className="flex flex-col items-center justify-center leading-none">
          <Volume2
            className={compact ? "h-2.5 w-2.5" : "h-3.5 w-3.5"}
            style={style}
            strokeWidth={2}
          />
          {!compact && activity.label && (
            <span className="mt-0.5 font-mono text-[8px] font-semibold text-white/95">
              {activity.label}
            </span>
          )}
        </div>
      );
    case "MUTE":
      return <VolumeX className={iconClass} style={style} strokeWidth={2} />;
    case "LIKE":
      return (
        <Heart
          className={`${iconClass} fill-current`}
          style={style}
          strokeWidth={1.8}
        />
      );
    case "UNLIKE":
      return <Heart className={iconClass} style={style} strokeWidth={1.8} />;
    case "QUEUE_ADD":
      return <ListPlus className={iconClass} style={style} strokeWidth={2} />;
    case "GLASS_ECO":
      return <Leaf className={iconClass} style={style} strokeWidth={2} />;
    case "GLASS_LIQUID":
      return <Sparkles className={iconClass} style={style} strokeWidth={2} />;
    case "ERROR":
      return (
        <AlertTriangle className={iconClass} style={style} strokeWidth={2} />
      );
    case "INFO":
      return <Info className={iconClass} style={style} strokeWidth={2} />;
  }
}

interface SplitPillProps {
  islandState: VisibleIslandState;
  activity: SplitActivityEvent | null;
  useLiquidSdf: boolean;
  pillGeometryRef: RefObject<PillGeometry>;
  splitGeometryRef: RefObject<SplitBlobUniforms>;
}

/**
 * Detached `36x36` Split Activity Pill (`FR-A05`).
 * - Liquid Mode: drives `splitGeometryRef` at 60 FPS for WebGL2 SDF `smin` smooth union,
 *   rendering only the razor-sharp unblurred icon overlay.
 * - Eco Mode: renders an SVG Gooey (`feGaussianBlur` + `feColorMatrix`) silhouette layer
 *   strictly behind a separate unblurred crisp icon + border layer.
 * - Zero React `useState` updates during spring animation frames; strictly `pointer-events-none`.
 */
export function SplitPill({
  islandState,
  activity,
  useLiquidSdf,
  pillGeometryRef,
  splitGeometryRef,
}: SplitPillProps) {
  const progressMv = useMotionValue(0);
  const iconWrapRef = useRef<HTMLDivElement | null>(null);
  const ecoAnchorRef = useRef<SVGCircleElement | null>(null);
  const ecoBlobRef = useRef<SVGCircleElement | null>(null);
  const ecoSvgRef = useRef<SVGSVGElement | null>(null);
  const lastActivityRef = useRef<SplitActivityEvent | null>(null);

  if (activity) {
    lastActivityRef.current = activity;
  }

  const targetGeom = computeSplitPillGeometry(
    islandState,
    pillGeometryRef.current,
  );
  const shouldDetach = Boolean(activity) && targetGeom.mode === "DETACHED";

  // Sync MotionValue -> WebGL2 uniform ref + Eco SVG + crisp icon transform at 60 FPS (0 re-renders)
  useEffect(() => {
    const applyFrame = (p: number) => {
      const clamped = Math.max(0, Math.min(1, p));
      const main = pillGeometryRef.current;
      const geom = computeSplitPillGeometry(islandState, main);
      const mainRightX = main.centerX + main.width * 0.5;
      const blob = interpolateSplitBlob(
        mainRightX,
        geom.centerX,
        geom.centerY,
        geom.radius,
        geom.mode === "DETACHED" ? clamped : 0,
      );

      // Update WebGL2 SDF uniform ref
      const dst = splitGeometryRef.current;
      dst.active = blob.active;
      dst.centerX = blob.centerX;
      dst.centerY = blob.centerY;
      dst.radius = blob.radius;

      // Update Eco SVG Gooey silhouette refs (blurred background only)
      if (ecoSvgRef.current) {
        ecoSvgRef.current.style.opacity = blob.active > 0.01 ? "1" : "0";
      }
      if (ecoAnchorRef.current) {
        ecoAnchorRef.current.setAttribute(
          "cx",
          (mainRightX - 10).toFixed(2),
        );
        ecoAnchorRef.current.setAttribute("cy", blob.centerY.toFixed(2));
        ecoAnchorRef.current.setAttribute(
          "r",
          (14 * Math.min(1, blob.active * 2.5)).toFixed(2),
        );
      }
      if (ecoBlobRef.current) {
        ecoBlobRef.current.setAttribute("cx", blob.centerX.toFixed(2));
        ecoBlobRef.current.setAttribute("cy", blob.centerY.toFixed(2));
        ecoBlobRef.current.setAttribute(
          "r",
          (blob.radius * Math.min(1, blob.active * 1.45)).toFixed(2),
        );
      }

      // Update crisp unblurred foreground icon overlay
      if (iconWrapRef.current) {
        const iconOpacity = Math.max(0, Math.min(1, (blob.active - 0.18) / 0.55));
        const iconScale = 0.65 + 0.35 * blob.active;
        const left = blob.centerX - SPLIT_PILL_DIAMETER * 0.5;
        const top = blob.centerY - SPLIT_PILL_DIAMETER * 0.5;
        iconWrapRef.current.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0) scale(${iconScale.toFixed(3)})`;
        iconWrapRef.current.style.opacity = iconOpacity.toFixed(3);
      }
    };

    applyFrame(progressMv.get());
    const unsub = progressMv.on("change", applyFrame);
    return () => {
      unsub();
    };
  }, [islandState, pillGeometryRef, progressMv, splitGeometryRef]);

  // Trigger spring detach (0 -> 1) or merge (1 -> 0) when activity/state changes
  useEffect(() => {
    const controls = animate(progressMv, shouldDetach ? 1 : 0, SPLIT_SPRING);
    return () => {
      controls.stop();
    };
  }, [shouldDetach, progressMv]);

  // Reset WebGL2 split uniform on unmount
  useEffect(() => {
    return () => {
      splitGeometryRef.current.active = 0;
    };
  }, [splitGeometryRef]);

  const renderedActivity = activity ?? lastActivityRef.current;

  return (
    <>
      {/* Eco Mode SVG Gooey Silhouette Layer (strictly behind unblurred foreground icon) */}
      {!useLiquidSdf && (
        <svg
          ref={ecoSvgRef}
          aria-hidden="true"
          viewBox={`0 0 ${WINDOW_WIDTH_PX} ${WINDOW_HEIGHT_PX}`}
          style={{ opacity: 0 }}
          className="pointer-events-none fixed inset-0 z-[5] h-[280px] w-[560px]"
        >
          <defs>
            <filter id="eco-gooey-filter">
              <feGaussianBlur
                in="SourceGraphic"
                stdDeviation="6"
                result="blur"
              />
              <feColorMatrix
                in="blur"
                mode="matrix"
                values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9"
                result="goo"
              />
            </filter>
          </defs>
          <g filter="url(#eco-gooey-filter)">
            <circle
              ref={ecoAnchorRef}
              cx={380}
              cy={24}
              r={0}
              fill="rgba(15, 18, 28, 0.94)"
            />
            <circle
              ref={ecoBlobRef}
              cx={380}
              cy={24}
              r={0}
              fill="rgba(15, 18, 28, 0.94)"
            />
          </g>
        </svg>
      )}

      {/* Unblurred Razor-Sharp Foreground Icon Layer */}
      <div
        ref={iconWrapRef}
        aria-hidden="true"
        style={{
          width: `${SPLIT_PILL_DIAMETER}px`,
          height: `${SPLIT_PILL_DIAMETER}px`,
          opacity: 0,
          transform: "translate3d(380px, 6px, 0) scale(0.65)",
        }}
        className={`pointer-events-none fixed top-0 left-0 z-20 flex items-center justify-center rounded-full ${
          useLiquidSdf
            ? "bg-transparent"
            : "border border-white/15 bg-transparent shadow-lg"
        }`}
      >
        {renderedActivity && <SplitPillIcon activity={renderedActivity} />}
      </div>
    </>
  );
}

/**
 * Compact inline activity micro-pill rendered inside `ExtendedView`'s header bar
 * so notifications stay visible in `EXTENDED (480x260)` with zero window-edge clipping.
 */
export function InlineSplitPillBadge({
  activity,
}: {
  activity: SplitActivityEvent | null;
}) {
  if (!activity) {
    return null;
  }

  return (
    <span
      className="inline-flex max-w-[116px] shrink-0 items-center gap-1 rounded-full border border-white/15 bg-white/12 px-2 py-0.5 text-[10px] font-medium text-white/95"
      title={activity.label ?? activity.kind}
    >
      <SplitPillIcon activity={activity} compact />
      {activity.label && (
        <span className="truncate">{activity.label}</span>
      )}
    </span>
  );
}
