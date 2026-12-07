import { memo, useEffect, useRef, type RefObject } from "react";
import { useAdaptiveContrast } from "../../hooks/useAdaptiveContrast";
import {
  subscribeDxgiChannel,
  subscribeEvent,
  type DxgiSubscribeStatus,
} from "../../ipc";
import type { SplitBlobUniforms } from "../island/splitPillLogic";
import {
  LiquidGlassRenderer,
  type LiquidGlassColors,
  type PillGeometry,
  type PointerState,
} from "./LiquidGlassRenderer";

const LOGICAL_WIDTH = 600;
const LOGICAL_HEIGHT = 360;

interface LiquidGlassCanvasProps {
  enabled: boolean;
  dimmed?: boolean;
  geometryRef: RefObject<PillGeometry>;
  splitGeometryRef: RefObject<SplitBlobUniforms>;
  pointerRef: RefObject<PointerState>;
  colorsRef: RefObject<LiquidGlassColors>;
  onFirstFrameReady?: () => void;
  onSubscriptionStatus?: (status: DxgiSubscribeStatus) => void;
  onFallbackRequested?: () => void;
}

/**
 * Full-window `560x280` transparent WebGL2 canvas positioned behind Island controls (`z-0`).
 * - Memoized so 250ms playback state ticks NEVER re-render or recreate the WebGL2 context.
 * - ZERO `useState` updates inside `requestAnimationFrame` or DXGI frame callbacks.
 * - Automatically pauses RAF on `document.hidden` and unsubscribes DXGI on Eco Mode / unmount.
 * - Handles `webglcontextlost` gracefully by requesting Eco Mode fallback.
 */
export const LiquidGlassCanvas = memo(function LiquidGlassCanvas({
  enabled,
  dimmed = false,
  geometryRef,
  splitGeometryRef,
  pointerRef,
  colorsRef,
  onFirstFrameReady,
  onSubscriptionStatus,
  onFallbackRequested,
}: LiquidGlassCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const contrast = useAdaptiveContrast();

  const onFirstFrameRef = useRef(onFirstFrameReady);
  const onStatusRef = useRef(onSubscriptionStatus);
  const onFallbackRef = useRef(onFallbackRequested);
  onFirstFrameRef.current = onFirstFrameReady;
  onStatusRef.current = onSubscriptionStatus;
  onFallbackRef.current = onFallbackRequested;

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    let renderer: LiquidGlassRenderer | null = null;
    try {
      renderer = new LiquidGlassRenderer(canvas);
      renderer.resize(LOGICAL_WIDTH, LOGICAL_HEIGHT, window.devicePixelRatio || 1);
    } catch {
      onFallbackRef.current?.();
      return;
    }

    let disposed = false;
    let firstFrameNotified = false;
    let rafId: number | null = null;
    let lastTickMs = performance.now();
    let unsubscribeDxgi: (() => void) | null = null;
    let unlistenSystemEvent: (() => void) | null = null;

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      onFallbackRef.current?.();
    };

    const handleContextRestored = () => {
      renderer?.resize(LOGICAL_WIDTH, LOGICAL_HEIGHT, window.devicePixelRatio || 1);
    };

    const handleResize = () => {
      renderer?.resize(LOGICAL_WIDTH, LOGICAL_HEIGHT, window.devicePixelRatio || 1);
    };

    const tick = (nowMs: number) => {
      rafId = null;
      if (disposed || document.hidden) {
        return;
      }

      const dtMs = Math.min(100, Math.max(0, nowMs - lastTickMs));
      lastTickMs = nowMs;
      const smoothed = contrast.step(dtMs);

      renderer?.render(
        nowMs,
        geometryRef.current,
        splitGeometryRef.current,
        pointerRef.current,
        colorsRef.current,
        smoothed,
      );

      rafId = window.requestAnimationFrame(tick);
    };

    const startRaf = () => {
      if (!disposed && !document.hidden && rafId === null) {
        lastTickMs = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else {
        startRaf();
      }
    };

    canvas.addEventListener("webglcontextlost", handleContextLost);
    canvas.addEventListener("webglcontextrestored", handleContextRestored);
    window.addEventListener("resize", handleResize);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    subscribeEvent("island:system_event", () => {
      if (!disposed) {
        renderer?.resize(
          LOGICAL_WIDTH,
          LOGICAL_HEIGHT,
          window.devicePixelRatio || 1,
        );
      }
    })
      .then((unlisten) => {
        if (disposed) {
          unlisten();
          return;
        }
        unlistenSystemEvent = unlisten;
      })
      .catch(() => {
        // Non-Tauri browser preview environment
      });

    subscribeDxgiChannel((frame) => {
      if (disposed) {
        return;
      }
      renderer?.uploadFrame(frame);
      contrast.updateLuminance(frame.avgLuminance);
      if (!firstFrameNotified) {
        firstFrameNotified = true;
        onFirstFrameRef.current?.();
      }
    })
      .then((sub) => {
        if (disposed) {
          sub.unsubscribe();
          return;
        }
        unsubscribeDxgi = sub.unsubscribe;
        onStatusRef.current?.(sub.status);
        if (!sub.status.supported || !sub.status.active) {
          onFallbackRef.current?.();
        }
      })
      .catch(() => {
        if (!disposed) {
          onFallbackRef.current?.();
        }
      });

    startRaf();

    return () => {
      disposed = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (unsubscribeDxgi) {
        unsubscribeDxgi();
        unsubscribeDxgi = null;
      }
      if (unlistenSystemEvent) {
        unlistenSystemEvent();
        unlistenSystemEvent = null;
      }
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      renderer?.dispose();
    };
  }, [colorsRef, contrast, enabled, geometryRef, pointerRef, splitGeometryRef]);

  if (!enabled) {
    return null;
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        opacity: dimmed ? 0.14 : 1,
        transition: "opacity 150ms ease",
      }}
      className="pointer-events-none fixed inset-0 z-0 h-[360px] w-[600px]"
    />
  );
});
