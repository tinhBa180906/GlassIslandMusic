import { useEffect, useRef, useState } from "react";
import {
  systemGetNotchEnvironment,
  windowSetGhostMode,
  type NotchEnvironment,
} from "../ipc";
import type { NotchStyle, VisibleIslandState } from "../store";
import {
  shouldActivateGhostDodge,
  shouldAutoTuckNotch,
} from "../utils/notchBehavior";

const NOTCH_ENV_POLL_MS = 120;

interface UseNotchBehaviorOptions {
  notchStyle: NotchStyle;
  smartAutoTuck: boolean;
  autoSilentBarOnMaximized?: boolean;
  ghostClickThrough: boolean;
  islandState: VisibleIslandState;
  isHovered: boolean;
  hasActiveToast: boolean;
  hasActiveCountdown?: boolean;
  isDragging?: boolean;
  pointerDownInsideIsland: boolean;
}

export interface NotchBehaviorState {
  isTucked: boolean;
  isGhostDodge: boolean;
  cursorAtTopReveal: boolean;
  foregroundMaximized: boolean;
}

const DEFAULT_ENV: NotchEnvironment = {
  foreground_maximized: false,
  alt_held: false,
  left_button_held: false,
  cursor_at_top_reveal: false,
};

/**
 * Zero-waste Win32 Notch Environment polling hook (`120ms`).
 * - Polls `system_get_notch_environment()` ONLY when
 *   `islandState === "COMPACT" && (notchStyle === "docked" || ghostClickThrough)`.
 * - Syncs Win32 `window_set_ghost_mode` with deduplication and always resets to `false`
 *   when leaving COMPACT or unmounting.
 */
export function useNotchBehavior({
  notchStyle,
  smartAutoTuck,
  autoSilentBarOnMaximized = true,
  ghostClickThrough,
  islandState,
  isHovered,
  hasActiveToast,
  hasActiveCountdown = false,
  isDragging = false,
  pointerDownInsideIsland,
}: UseNotchBehaviorOptions): NotchBehaviorState {
  const [env, setEnv] = useState<NotchEnvironment>(DEFAULT_ENV);
  const [altHeldMs, setAltHeldMs] = useState(0);
  const [leftButtonHeldMs, setLeftButtonHeldMs] = useState(0);
  const altHeldSinceRef = useRef<number | null>(null);
  const leftButtonHeldSinceRef = useRef<number | null>(null);
  const lastGhostSyncedRef = useRef<boolean>(false);

  const shouldPoll =
    islandState === "COMPACT" &&
    (autoSilentBarOnMaximized || smartAutoTuck || ghostClickThrough);

  useEffect(() => {
    if (!shouldPoll) {
      altHeldSinceRef.current = null;
      leftButtonHeldSinceRef.current = null;
      setAltHeldMs(0);
      setLeftButtonHeldMs(0);
      setEnv(DEFAULT_ENV);
      return;
    }

    let cancelled = false;
    let inFlight = false;

    const poll = () => {
      if (inFlight) {
        return;
      }
      inFlight = true;
      void systemGetNotchEnvironment()
        .then((next) => {
          if (cancelled) {
            return;
          }
          const now = Date.now();
          if (next.alt_held) {
            if (altHeldSinceRef.current === null) {
              altHeldSinceRef.current = now;
            }
            setAltHeldMs(now - altHeldSinceRef.current);
          } else {
            altHeldSinceRef.current = null;
            setAltHeldMs(0);
          }
          if (next.left_button_held) {
            if (leftButtonHeldSinceRef.current === null) {
              leftButtonHeldSinceRef.current = now;
            }
            setLeftButtonHeldMs(now - leftButtonHeldSinceRef.current);
          } else {
            leftButtonHeldSinceRef.current = null;
            setLeftButtonHeldMs(0);
          }
          setEnv(next);
        })
        .catch(() => {
          // Non-Tauri browser preview
        })
        .finally(() => {
          inFlight = false;
        });
    };

    poll();
    const id = window.setInterval(poll, NOTCH_ENV_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [shouldPoll]);

  const isGhostDodge =
    !isDragging &&
    shouldActivateGhostDodge({
      ghostClickThrough,
      islandState,
      altHeldMs,
      leftButtonHeldMs,
      pointerDownInsideIsland,
    });

  const isTucked = shouldAutoTuckNotch({
    notchStyle,
    smartAutoTuck,
    autoSilentBarOnMaximized,
    islandState,
    foregroundMaximized: env.foreground_maximized,
    isHovered,
    cursorAtTopReveal: env.cursor_at_top_reveal,
    hasActiveToast,
    hasActiveCountdown,
    isDragging,
  });

  // Deduplicated Win32 ghost click-through sync
  useEffect(() => {
    if (lastGhostSyncedRef.current === isGhostDodge) {
      return;
    }
    lastGhostSyncedRef.current = isGhostDodge;
    void windowSetGhostMode(isGhostDodge).catch(() => {});
  }, [isGhostDodge]);

  // Always reset Win32 ghost mode on unmount
  useEffect(() => {
    return () => {
      if (lastGhostSyncedRef.current) {
        lastGhostSyncedRef.current = false;
        void windowSetGhostMode(false).catch(() => {});
      }
    };
  }, []);

  return {
    isTucked,
    isGhostDodge,
    cursorAtTopReveal: env.cursor_at_top_reveal,
    foregroundMaximized: env.foreground_maximized,
  };
}
