import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";

interface EcoGlassLayerProps {
  dominantColor: string;
  accentColor: string;
  borderRadius: number;
  isPeek?: boolean;
  transparentSurface?: boolean;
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
  isPeek = false,
  transparentSurface = false,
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

  const radiusStyle = `${borderRadius}px`;

  if (transparentSurface) {
    return (
      <div
        style={{
          borderRadius: radiusStyle,
          boxShadow: isPeek
            ? "0 2px 8px rgba(0, 0, 0, 0.32)"
            : "0 16px 38px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.22)",
        }}
        className="relative h-full w-full overflow-hidden bg-transparent text-white"
      >
        {/* Soft, slow-morphing Ambient Album Aura (900ms transition, zero FFT strobing) */}
        {!isPeek && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              borderRadius: radiusStyle,
              background: `radial-gradient(115% 95% at 14% 16%, ${dominantColor}2e 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}22 0%, transparent 62%)`,
              transition: "background 900ms ease-out, opacity 900ms ease-out",
            }}
          />
        )}
        {/* Prismatic top-edge glass specular highlight */}
        {!isPeek && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 top-0 h-[1px]"
            style={{
              background:
                "linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.38) 32%, rgba(255, 255, 255, 0.56) 50%, rgba(255, 255, 255, 0.32) 68%, transparent 100%)",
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
        backgroundColor: isPeek ? "rgba(18, 22, 34, 0.86)" : "rgba(15, 18, 28, 0.84)",
        boxShadow: isPeek
          ? "0 2px 8px rgba(0, 0, 0, 0.42)"
          : "0 14px 36px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.16)",
      }}
      className="eco-glass-shell relative h-full w-full overflow-hidden text-white"
    >
      {/* Ambient Album Aura (900ms smooth cross-fade, zero strobing) */}
      {!isPeek && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            borderRadius: radiusStyle,
            background: `radial-gradient(120% 95% at 14% 14%, ${dominantColor}36 0%, transparent 62%), radial-gradient(95% 90% at 88% 88%, ${accentColor}28 0%, transparent 60%)`,
            transition: "background 900ms ease-out, opacity 900ms ease-out",
          }}
        />
      )}
      {!isPeek && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-0 h-[1px]"
          style={{
            background:
              "linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.34) 32%, rgba(255, 255, 255, 0.5) 50%, rgba(255, 255, 255, 0.28) 68%, transparent 100%)",
          }}
        />
      )}

      {/* Permanent subtle 1px glass bezel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          borderRadius: radiusStyle,
          border: "1px solid rgba(255, 255, 255, 0.16)",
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

      {/* Interactive Island Content */}
      <div className="relative z-10 h-full w-full">{children}</div>
    </div>
  );
}
