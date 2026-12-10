import { useCallback, useEffect, useRef, type RefObject } from "react";
import { updateIslandBounds } from "../ipc";
import type { VisibleIslandState } from "../store";
import type { IslandBounds } from "../types";

const WINDOW_MAX_WIDTH = 600;
const WINDOW_MAX_HEIGHT = 360;

// Reachable top-center hit area for the thin 80x4 PEEK bar so Win32 click-through allows hover wake.
const PEEK_HIT_BOUNDS: Omit<IslandBounds, "needs_focus"> = {
  x: (WINDOW_MAX_WIDTH - 112) / 2,
  y: 0,
  width: 112,
  height: 16,
};

function clampBounds(raw: IslandBounds): IslandBounds {
  const x = Math.max(0, Math.min(WINDOW_MAX_WIDTH, raw.x));
  const y = Math.max(0, Math.min(WINDOW_MAX_HEIGHT, raw.y));
  const width = Math.max(0, Math.min(WINDOW_MAX_WIDTH - x, raw.width));
  const height = Math.max(0, Math.min(WINDOW_MAX_HEIGHT - y, raw.height));
  return {
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    width: Math.round(width * 10) / 10,
    height: Math.round(height * 10) / 10,
    needs_focus: raw.needs_focus,
  };
}

interface LastSentSnapshot {
  bounds: IslandBounds;
  state: VisibleIslandState;
}

export function useIslandBounds(
  containerRef: RefObject<HTMLElement | null>,
  islandState: VisibleIslandState,
  needsFocus: boolean,
  forceEmptyBounds = false,
): () => void {
  const lastSentRef = useRef<LastSentSnapshot | null>(null);
  const rafRef = useRef<number | null>(null);

  const sendBoundsImmediate = useCallback(() => {
    let nextBounds: IslandBounds;
    if (forceEmptyBounds) {
      nextBounds = { x: 0, y: 0, width: 0, height: 0, needs_focus: false };
    } else if (islandState === "PEEK") {
      nextBounds = clampBounds({
        ...PEEK_HIT_BOUNDS,
        needs_focus: false,
      });
    } else {
      const el = containerRef.current;
      if (!el) {
        return;
      }
      const rect = el.getBoundingClientRect();
      nextBounds = clampBounds({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        needs_focus: needsFocus,
      });
    }

    const prev = lastSentRef.current;
    if (
      prev &&
      prev.state === islandState &&
      prev.bounds.needs_focus === nextBounds.needs_focus &&
      Math.abs(prev.bounds.x - nextBounds.x) < 1 &&
      Math.abs(prev.bounds.y - nextBounds.y) < 1 &&
      Math.abs(prev.bounds.width - nextBounds.width) < 1 &&
      Math.abs(prev.bounds.height - nextBounds.height) < 1
    ) {
      return;
    }

    lastSentRef.current = { bounds: nextBounds, state: islandState };
    updateIslandBounds(nextBounds).catch(() => {
      // Running in browser dev mode without Tauri runtime
    });
  }, [containerRef, islandState, needsFocus, forceEmptyBounds]);

  const scheduleSync = useCallback(() => {
    if (rafRef.current !== null) {
      return;
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      sendBoundsImmediate();
    });
  }, [sendBoundsImmediate]);

  useEffect(() => {
    sendBoundsImmediate();
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      scheduleSync();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [containerRef, scheduleSync, sendBoundsImmediate]);

  return scheduleSync;
}
