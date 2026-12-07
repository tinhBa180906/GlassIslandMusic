import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import { computeGlassSurfaceTokens } from "../../utils/notchBehavior";

interface EcoGlassLayerProps {
  dominantColor: string;
  accentColor: string;
  borderRadius: number;
  docked?: boolean;
  showDockedFillets?: boolean;
  isPeek?: boolean;
  transparentSurface?: boolean;
  themeMode?: "dark" | "light";
  children: ReactNode;
}

/**
 * Eco Glass Surface Layer (`FR-B02`, `FR-B04`, `FR-B05`, `NFR-06`).
 * - Renders smoked dark glass with WCAG 2.1 AA contrast over both `#FFFFFF` and `#000000` desktops.
 * - Updates cursor-tracking Specular Rim Light strictly via DOM ref + CSS custom properties in RAF
 *   (ZERO React `useState` updates on `pointermove`).
 * - Cross-fades Ambient Glow smoothly over `600ms` when dominant album colors change.
 */
export function EcoGlassLayer({
  dominantColor,
  accentColor,
  borderRadius,
  docked = false,
  showDockedFillets = false,
  isPeek = false,
  transparentSurface = false,
  themeMode = "dark",
  children,
}: EcoGlassLayerProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const pendingPointRef = useRef<{ x: number; y: number; opacity: number } | null>(null);
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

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
  const dockedBorderMask =
    docked && showDockedFillets
      ? "linear-gradient(to bottom, transparent 0px, transparent 11px, #000 14px)"
      : undefined;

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
        className={`${themeClass} relative h-full w-full overflow-hidden ${isLight ? "text-slate-900" : "text-white"}`}
      >
        {/* Vivid dual-tone Album Gradient Wash over obsidian/light scrim (900ms smooth transition) */}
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
        {/* Prismatic top-edge glass specular highlight (floating mode only) */}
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
      className={`eco-glass-shell ${themeClass} relative h-full w-full overflow-hidden ${isLight ? "text-slate-900" : "text-white"}`}
    >
      {/* Rich Dual-Tone Album Gradient Wash (900ms smooth cross-fade, zero strobing) */}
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

      {/* Permanent subtle 1px glass bezel (masked below concave ears in Docked mode for zero seam) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          borderRadius: radiusStyle,
          border: isLight
            ? "1px solid rgba(15, 23, 42, 0.12)"
            : "1px solid rgba(255, 255, 255, 0.16)",
          borderTop: docked ? "none" : undefined,
          maskImage: dockedBorderMask,
          WebkitMaskImage: dockedBorderMask,
        }}
      />

      {/* Cursor-tracking Specular Rim Light (FR-B02, 1.5px masked border sheen) */}
      {!isPeek && (
        <div
          aria-hidden="true"
          className="eco-specular-rim pointer-events-none absolute inset-0"
          style={{
            borderRadius: radiusStyle,
            maskImage: dockedBorderMask,
            WebkitMaskImage: dockedBorderMask,
          }}
        />
      )}

      {/* Interactive Island Content */}
      <div className="relative z-10 h-full w-full">{children}</div>
    </div>
  );
}
