import { useEffect, useRef, useState } from "react";
import { systemGetPetTelemetry } from "../ipc";
import { CURSOR_ACTIVE_WINDOW_MS } from "../utils/petMoodLogic";

const PET_TELEMETRY_POLL_MS = 65;
const CURSOR_MOVE_EPSILON = 0.004;

export interface PetTelemetryState {
  normX: number;
  normY: number;
  distance: number;
  idleMs: number;
  cursorActive: boolean;
}

const DEFAULT_TELEMETRY: PetTelemetryState = {
  normX: 0,
  normY: 0,
  distance: 1,
  idleMs: 0,
  cursorActive: false,
};

/**
 * Zero-waste OS-wide cursor gaze & PC idle telemetry hook (`system_get_pet_telemetry`).
 * Polls at ~15 Hz (`65ms`) ONLY while `enabled` is true (`isPetMode === true`).
 * Zero IPC calls when music is playing, panel is expanded, or `petEnabled === false`.
 */
export function usePetTelemetry(enabled: boolean): PetTelemetryState {
  const [telemetry, setTelemetry] =
    useState<PetTelemetryState>(DEFAULT_TELEMETRY);
  const lastSampleRef = useRef<{ x: number; y: number } | null>(null);
  const lastCursorMoveAtRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled) {
      lastSampleRef.current = null;
      lastCursorMoveAtRef.current = 0;
      setTelemetry(DEFAULT_TELEMETRY);
      return;
    }

    let cancelled = false;
    let inFlight = false;

    const poll = () => {
      if (inFlight) {
        return;
      }
      inFlight = true;
      void systemGetPetTelemetry()
        .then((raw) => {
          if (cancelled) {
            return;
          }
          const nx = Number.isFinite(raw.norm_x) ? raw.norm_x : 0;
          const ny = Number.isFinite(raw.norm_y) ? raw.norm_y : 0;
          const dist = Number.isFinite(raw.distance) ? raw.distance : 1;
          const idleMs = Number.isFinite(raw.idle_ms) ? raw.idle_ms : 0;
          const now = Date.now();

          const prev = lastSampleRef.current;
          if (
            prev !== null &&
            (Math.abs(nx - prev.x) > CURSOR_MOVE_EPSILON ||
              Math.abs(ny - prev.y) > CURSOR_MOVE_EPSILON)
          ) {
            lastCursorMoveAtRef.current = now;
          }
          lastSampleRef.current = { x: nx, y: ny };

          const cursorActive =
            lastCursorMoveAtRef.current > 0 &&
            now - lastCursorMoveAtRef.current < CURSOR_ACTIVE_WINDOW_MS;

          setTelemetry({
            normX: nx,
            normY: ny,
            distance: dist,
            idleMs,
            cursorActive,
          });
        })
        .catch(() => {
          // Non-Tauri browser preview
        })
        .finally(() => {
          inFlight = false;
        });
    };

    poll();
    const id = window.setInterval(poll, PET_TELEMETRY_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [enabled]);

  return telemetry;
}
