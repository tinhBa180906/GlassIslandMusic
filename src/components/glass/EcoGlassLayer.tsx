import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  DOCKED_FILLET_RADIUS_PX,
  buildDockedNotchClipPath,
  buildDockedNotchRimPath,
  computeGlassSurfaceTokens,
} from "../../utils/notchBehavior";

interface EcoGlassLayerProps {
  dominantColor: string;
  accentColor: string;
  borderRadius: number;
  width?: number;
  height?: number;
  docked?: boolean;
  showDockedFillets?: boolean;
  isPeek?: boolean;
  transparentSurface?: boolean;
  themeMode?: "dark" | "light";
  children: ReactNode;
}

/**
 * Glass Surface Layer (`FR-B02`, `FR-B04`, `FR-B05`, `NFR-06`).
 * - In Docked Notch mode with concave fillets, renders ONE SINGLE unified silhouette using
 *   CSS `clip-path: path(...)` spanning `[-F .. W + F]` so there is literally ONE surface,
 *   ONE `backdrop-filter`, ONE album gradient wash, and ONE continuous curved outer rim
 *   (mathematically eliminating any subpixel/blur seam between ears and notch body).
 * - In Floating / Tucked / Peek modes, renders the standard rounded pill shell.
 */
export function EcoGlassLayer({
  dominantColor,
  accentColor,
  borderRadius,
  width = 256,
  height = 38,
  docked = false,
  showDockedFillets = false,
  isPeek = false,
  transparentSurface = false,
  themeMode = "dark",
  children,
}: EcoGlassLayerProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const pendingPointRef = useRef<{
    x: number;
    y: number;
    opacity: number;
  } | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const [measuredSize, setMeasuredSize] = useState<{ w: number; h: number }>({
    w: width,
    h: height,
  });

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

  const unifiedDockedSilhouette = docked && showDockedFillets && !isPeek;

  // Track live animated box dimensions via ResizeObserver when unified SVG clip-path is active
  useEffect(() => {
    if (!unifiedDockedSilhouette) {
      return;
    }
    const node = surfaceRef.current;
    if (!node) {
      return;
    }
    const sync = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 1 && rect.height > 1) {
        setMeasuredSize((prev) =>
          Math.abs(prev.w - rect.width) < 0.25 &&
          Math.abs(prev.h - rect.height) < 0.25
            ? prev
            : { w: rect.width, h: rect.height },
        );
      }
    };
    sync();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, [unifiedDockedSilhouette, width, height]);

  const flushSpecularVars = () => {
    rafIdRef.current = null;
    const node = surfaceRef.current;
    const point = pendingPointRef.current;
    if (!node || !point) {
      return;
    }
    node.style.setProperty("--specular-x", `${point.x.toFixed(1)}px`);
    node.style.setProperty("--specular-y", `${point.y.toFixed(1)}px`);
    node.style.setProperty("--specular-opacity", `${point.opacity}`);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const node = surfaceRef.current;
    if (!node) {
      return;
    }
    const rect = node.getBoundingClientRect();
    pendingPointRef.current = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      opacity: 1,
    };
    if (rafIdRef.current === null) {
      rafIdRef.current = window.requestAnimationFrame(flushSpecularVars);
    }
  };

  const handlePointerLeave = () => {
    pendingPointRef.current = { x: 0, y: 0, opacity: 0 };
    if (rafIdRef.current === null) {
      rafIdRef.current = window.requestAnimationFrame(flushSpecularVars);
    }
  };

  const radiusStyle = docked
    ? `0px 0px ${borderRadius}px ${borderRadius}px`
    : `${borderRadius}px`;
  const isLight = themeMode === "light";
  const themeClass = isLight ? "island-theme-light" : "island-theme-dark";
  const surfaceTokens = computeGlassSurfaceTokens(
    themeMode,
    transparentSurface,
    isPeek,
    dominantColor,
    accentColor,
  );

  // Unified zero-seam Docked Notch silhouette (ONE surface, ONE backdrop-filter, ONE rim path)
  if (unifiedDockedSilhouette) {
    const f = DOCKED_FILLET_RADIUS_PX;
    const liveW = measuredSize.w > 1 ? measuredSize.w : width;
    const liveH = measuredSize.h > 1 ? measuredSize.h : height;
    const totalW = liveW + 2 * f;
    const clipPathStr = buildDockedNotchClipPath(liveW, liveH, borderRadius, f);
    const rimPathStr = buildDockedNotchRimPath(liveW, liveH, borderRadius, f);
    const backdropFilter = transparentSurface
      ? undefined
      : "blur(20px) saturate(150%)";
    const rimStroke = isLight
      ? "rgba(15, 23, 42, 0.14)"
      : "rgba(255, 255, 255, 0.17)";

    return (
      <div
        ref={surfaceRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className={`${themeClass} relative h-full w-full overflow-visible ${
          isLight ? "text-slate-900" : "text-white"
        }`}
      >
        {/* Single unified clipped glass surface spanning [-F .. W + F] */}
        <div
          aria-hidden="true"
          style={{
            left: `-${f}px`,
            top: 0,
            width: `${totalW}px`,
            height: `${liveH}px`,
            backgroundColor: surfaceTokens.baseBackground,
            backdropFilter,
            WebkitBackdropFilter: backdropFilter,
            clipPath: `path('${clipPathStr}')`,
            WebkitClipPath: `path('${clipPathStr}')`,
          }}
          className="pointer-events-none absolute z-0"
        >
          {/* Single continuous Dual-Tone Album Gradient Wash across body + concave ears */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background: isLight
                ? transparentSurface
                  ? `radial-gradient(115% 95% at 14% 16%, ${dominantColor}34 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}2c 0%, transparent 64%)`
                  : `radial-gradient(120% 95% at 14% 14%, ${dominantColor}36 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}2a 0%, transparent 62%)`
                : transparentSurface
                  ? `radial-gradient(115% 95% at 14% 16%, ${dominantColor}5c 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}4a 0%, transparent 64%)`
                  : `radial-gradient(120% 95% at 14% 14%, ${dominantColor}62 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}4c 0%, transparent 62%)`,
              transition: "background 900ms ease-out, opacity 900ms ease-out",
            }}
          />
        </div>

        {/* Continuous 1px outer glass rim strictly along curved contour (zero vertical seams) */}
        {!transparentSurface && (
          <svg
            aria-hidden="true"
            width={totalW}
            height={liveH}
            viewBox={`0 0 ${totalW} ${liveH}`}
            style={{ left: `-${f}px`, top: 0 }}
            className="pointer-events-none absolute z-20 overflow-visible"
          >
            <path
              d={rimPathStr}
              fill="none"
              stroke={rimStroke}
              strokeWidth="1"
            />
          </svg>
        )}

        {/* Interactive Island Content clipped cleanly to body bounds */}
        <div
          style={{ borderRadius: radiusStyle }}
          className="relative z-10 h-full w-full overflow-hidden"
        >
          {children}
        </div>
      </div>
    );
  }

  if (transparentSurface) {
    return (
      <div
        style={{
          borderRadius: radiusStyle,
          backgroundColor: surfaceTokens.baseBackground,
          boxShadow: isPeek
            ? isLight
              ? "0 2px 6px rgba(15, 23, 42, 0.18)"
              : "0 2px 6px rgba(0, 0, 0, 0.34)"
            : docked
              ? isLight
                ? "0 10px 22px -6px rgba(15, 23, 42, 0.18)"
                : "0 10px 22px -6px rgba(0, 0, 0, 0.40)"
              : isLight
                ? "0 10px 22px -6px rgba(15, 23, 42, 0.20), inset 0 1px 0 rgba(255, 255, 255, 0.90)"
                : "0 10px 22px -6px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.24)",
        }}
        className={`${themeClass} relative h-full w-full overflow-hidden ${
          isLight ? "text-slate-900" : "text-white"
        }`}
      >
        {!isPeek && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              borderRadius: radiusStyle,
              background: isLight
                ? `radial-gradient(115% 95% at 14% 16%, ${dominantColor}34 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}2c 0%, transparent 64%)`
                : `radial-gradient(115% 95% at 14% 16%, ${dominantColor}5c 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}4a 0%, transparent 64%)`,
              transition: "background 900ms ease-out, opacity 900ms ease-out",
            }}
          />
        )}
        {!isPeek && !docked && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 top-0 h-[1px]"
            style={{
              background: isLight
                ? "linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.85) 32%, rgba(255, 255, 255, 1) 50%, rgba(255, 255, 255, 0.8) 68%, transparent 100%)"
                : "linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.42) 32%, rgba(255, 255, 255, 0.62) 50%, rgba(255, 255, 255, 0.36) 68%, transparent 100%)",
            }}
          />
        )}
        <div className="relative z-10 h-full w-full">{children}</div>
      </div>
    );
  }

  return (
    <div
      ref={surfaceRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={{
        borderRadius: radiusStyle,
        backgroundColor: surfaceTokens.baseBackground,
        boxShadow: isPeek
          ? isLight
            ? "0 2px 6px rgba(15, 23, 42, 0.2)"
            : "0 2px 6px rgba(0, 0, 0, 0.40)"
          : docked
            ? isLight
              ? "0 10px 22px -6px rgba(15, 23, 42, 0.20)"
              : "0 10px 22px -6px rgba(0, 0, 0, 0.42)"
            : isLight
              ? "0 10px 22px -6px rgba(15, 23, 42, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.92)"
              : "0 10px 22px -6px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.18)",
      }}
      className={`eco-glass-shell ${themeClass} relative h-full w-full overflow-hidden ${
        isLight ? "text-slate-900" : "text-white"
      }`}
    >
      {!isPeek && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            borderRadius: radiusStyle,
            background: isLight
              ? `radial-gradient(120% 95% at 14% 14%, ${dominantColor}36 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}2a 0%, transparent 62%)`
              : `radial-gradient(120% 95% at 14% 14%, ${dominantColor}62 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}4c 0%, transparent 62%)`,
            transition: "background 900ms ease-out, opacity 900ms ease-out",
          }}
        />
      )}
      {!isPeek && !docked && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-0 h-[1px]"
          style={{
            background: isLight
              ? "linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.8) 32%, rgba(255, 255, 255, 0.98) 50%, rgba(255, 255, 255, 0.78) 68%, transparent 100%)"
              : "linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.34) 32%, rgba(255, 255, 255, 0.5) 50%, rgba(255, 255, 255, 0.28) 68%, transparent 100%)",
          }}
        />
      )}

      {/* Permanent subtle 1px glass bezel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          borderRadius: radiusStyle,
          border: isLight
            ? "1px solid rgba(15, 23, 42, 0.12)"
            : "1px solid rgba(255, 255, 255, 0.16)",
          borderTop: docked ? "none" : undefined,
        }}
      />

      {/* Cursor-tracking Specular Rim Light (FR-B02, 1.5px masked border sheen) */}
      {!isPeek && (
        <div
          aria-hidden="true"
          className="eco-specular-rim pointer-events-none absolute inset-0"
          style={{ borderRadius: radiusStyle }}
        />
      )}

      <div className="relative z-10 h-full w-full">{children}</div>
    </div>
  );
}
