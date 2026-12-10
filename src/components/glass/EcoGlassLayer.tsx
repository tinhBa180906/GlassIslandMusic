import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  DOCKED_FILLET_RADIUS_PX,
  buildDockedNotchClipPathForEdge,
  buildDockedNotchRimPathForEdge,
  isSideDockEdge,
  type DockEdge,
} from "../../utils/notchBehavior";
import {
  DEFAULT_APPEARANCE_CONFIG,
  computeNotchSurfaceAppearance,
  type AppearanceConfig,
  type EffectiveAccentPalette,
} from "../../utils/themeSurfaceLogic";

interface EcoGlassLayerProps {
  dominantColor: string;
  accentColor: string;
  borderRadius: number;
  width?: number;
  height?: number;
  docked?: boolean;
  dockEdge?: DockEdge;
  showDockedFillets?: boolean;
  isPeek?: boolean;
  isCompact?: boolean;
  transparentSurface?: boolean;
  themeMode?: "dark" | "light";
  appearanceConfig?: AppearanceConfig;
  effectivePalette?: EffectiveAccentPalette;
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
  dockEdge = "top",
  showDockedFillets = false,
  isPeek = false,
  isCompact = false,
  transparentSurface = false,
  themeMode = "dark",
  appearanceConfig = DEFAULT_APPEARANCE_CONFIG,
  effectivePalette,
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
    ? dockEdge === "bottom"
      ? `${borderRadius}px ${borderRadius}px 0px 0px`
      : dockEdge === "left"
        ? `0px ${borderRadius}px ${borderRadius}px 0px`
        : dockEdge === "right"
          ? `${borderRadius}px 0px 0px ${borderRadius}px`
          : `0px 0px ${borderRadius}px ${borderRadius}px`
    : `${borderRadius}px`;
  const resolvedPalette: EffectiveAccentPalette = effectivePalette ?? {
    primary: dominantColor,
    secondary: accentColor,
    glowRgba: "rgba(56, 189, 248, 0.35)",
    textAccent: dominantColor,
    isActiveGlow: true,
  };
  const surface = computeNotchSurfaceAppearance(
    appearanceConfig,
    themeMode,
    resolvedPalette,
    transparentSurface,
    isPeek,
    isCompact,
  );
  const isLight = !surface.effectiveIsDark;
  const isPitchBlack = appearanceConfig.surfaceStyle === "pitch_black";
  const themeClass = isLight ? "island-theme-light" : "island-theme-dark";
  const combinedBloom =
    surface.primaryBloomGradient === "none"
      ? "none"
      : surface.secondaryBloomGradient === "none"
        ? surface.primaryBloomGradient
        : `${surface.primaryBloomGradient}, ${surface.secondaryBloomGradient}`;

  // Unified zero-seam 4-Edge Docked Notch silhouette (ONE surface, ONE clip-path, ONE rim path)
  if (unifiedDockedSilhouette) {
    const f = DOCKED_FILLET_RADIUS_PX;
    const liveW = measuredSize.w > 1 ? measuredSize.w : width;
    const liveH = measuredSize.h > 1 ? measuredSize.h : height;
    const isSide = isSideDockEdge(dockEdge);
    const totalW = isSide ? liveW : liveW + 2 * f;
    const totalH = isSide ? liveH + 2 * f : liveH;
    const offsetLeft = isSide ? 0 : -f;
    const offsetTop = isSide ? -f : 0;
    const clipPathStr = buildDockedNotchClipPathForEdge(
      dockEdge,
      liveW,
      liveH,
      borderRadius,
      f,
    );
    const rimPathStr = buildDockedNotchRimPathForEdge(
      dockEdge,
      liveW,
      liveH,
      borderRadius,
      f,
    );

    return (
      <div
        ref={surfaceRef}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className={`${themeClass} relative h-full w-full overflow-visible ${
          isLight ? "text-slate-900" : "text-white"
        }`}
      >
        {/* Single unified clipped surface spanning outward fillets (zero seam!) */}
        <div
          aria-hidden="true"
          style={{
            left: `${offsetLeft}px`,
            top: `${offsetTop}px`,
            width: `${totalW}px`,
            height: `${totalH}px`,
            backgroundColor: surface.bodyBackground,
            backdropFilter: surface.backdropFilter,
            WebkitBackdropFilter: surface.backdropFilter,
            clipPath: `path('${clipPathStr}')`,
            WebkitClipPath: `path('${clipPathStr}')`,
            boxShadow: isLight
              ? "inset 0 1px 0 rgba(255, 255, 255, 0.85)"
              : undefined,
            filter: isLight
              ? "drop-shadow(0 12px 24px rgba(15, 23, 42, 0.12))"
              : undefined,
            transition: "background-color 320ms ease",
          }}
          className="pointer-events-none absolute z-0"
        >
          {/* Smooth GPU-composited Dual-Tone Ambient Music Bloom strictly inside clipped shell */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background: combinedBloom,
              opacity: surface.glowOpacity > 0 ? 1 : 0,
              transition: "background 650ms ease, opacity 650ms ease",
            }}
          />

          {/* Subtle colored bottom aura line when rimStyle === "music_glow" */}
          {surface.bottomAuraLine && (
            <div
              aria-hidden="true"
              style={{ background: surface.bottomAuraLine }}
              className="pointer-events-none absolute inset-x-4 bottom-0 h-[1.5px] opacity-90 transition-opacity duration-500"
            />
          )}
        </div>

        {/* Continuous 1px outer rim strictly along curved contour (zero vertical seams) */}
        {!transparentSurface && surface.rimStroke && (
          <svg
            aria-hidden="true"
            width={totalW}
            height={totalH}
            viewBox={`0 0 ${totalW} ${totalH}`}
            style={{ left: `${offsetLeft}px`, top: `${offsetTop}px` }}
            className="pointer-events-none absolute z-20 overflow-visible"
          >
            <path
              d={rimPathStr}
              fill="none"
              stroke={surface.rimStroke}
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
          backgroundColor: surface.bodyBackground,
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
              background: combinedBloom,
              opacity: surface.glowOpacity > 0 ? 1 : 0,
              transition: "background 650ms ease, opacity 650ms ease",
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
        backgroundColor: surface.bodyBackground,
        backdropFilter: surface.backdropFilter,
        WebkitBackdropFilter: surface.backdropFilter,
        boxShadow: isPeek
          ? isLight
            ? "0 2px 6px rgba(15, 23, 42, 0.16)"
            : "0 2px 6px rgba(0, 0, 0, 0.40)"
          : isLight
            ? docked
              ? "0 12px 32px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.85)"
              : "0 12px 32px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.85)"
            : isPitchBlack
              ? "0 12px 28px -6px rgba(0, 0, 0, 0.72)"
              : docked
                ? "0 10px 22px -6px rgba(0, 0, 0, 0.42)"
                : "0 10px 22px -6px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.18)",
        transition: "background-color 320ms ease",
      }}
      className={`${isPitchBlack ? "" : "eco-glass-shell"} ${themeClass} relative h-full w-full overflow-hidden ${
        isLight ? "text-slate-900" : "text-white"
      }`}
    >
      {!isPeek && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            borderRadius: radiusStyle,
            background: combinedBloom,
            opacity: surface.glowOpacity > 0 ? 1 : 0,
            transition: "background 650ms ease, opacity 650ms ease",
          }}
        />
      )}
      {!isPeek && !docked && !isPitchBlack && (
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

      {/* Subtle colored bottom aura line when rimStyle === "music_glow" */}
      {!isPeek && surface.bottomAuraLine && (
        <div
          aria-hidden="true"
          style={{ background: surface.bottomAuraLine }}
          className="pointer-events-none absolute inset-x-4 bottom-0 h-[1.5px] opacity-90 transition-opacity duration-500"
        />
      )}

      {/* Configurable 1px outer bezel */}
      {surface.rimStroke && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            borderRadius: radiusStyle,
            border: `1px solid ${surface.rimStroke}`,
            borderTop: docked ? "none" : undefined,
          }}
        />
      )}

      {/* Cursor-tracking Specular Rim Light (FR-B02, glass modes only) */}
      {!isPeek && !isPitchBlack && (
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
