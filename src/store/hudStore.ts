import { create } from "zustand";
import {
  getHudBehaviorSpec,
  shouldDisplayHudEvent,
  type NotchHudKind,
} from "../utils/hudLogic";
import { useUiStore } from "./uiStore";

export const EVENT_NOTCH_HUD = "notch:hud-event";

export interface NotchHudPayload {
  kind: NotchHudKind;
  title: string;
  detail?: string | null;
  value?: number | null;
  active?: boolean | null;
  muted?: boolean | null;
  accent_hex?: string | null;
}

export interface ActiveNotchHud extends NotchHudPayload {
  id: number;
  triggeredAt: number;
}

interface HudStoreState {
  activeHud: ActiveNotchHud | null;
  pushHudEvent: (payload: NotchHudPayload) => void;
  clearHud: () => void;
}

let hudSeq = 0;
let hudDismissTimer: ReturnType<typeof setTimeout> | null = null;

export const useHudStore = create<HudStoreState>((set) => ({
  activeHud: null,

  pushHudEvent: (payload) => {
    const prefs = useUiStore.getState().hudPrefs;
    if (!shouldDisplayHudEvent(payload.kind, prefs)) {
      return;
    }
    hudSeq += 1;
    const nextId = hudSeq;
    const spec = getHudBehaviorSpec(payload.kind);

    if (hudDismissTimer !== null) {
      clearTimeout(hudDismissTimer);
      hudDismissTimer = null;
    }

    set({
      activeHud: {
        ...payload,
        id: nextId,
        triggeredAt: Date.now(),
      },
    });

    hudDismissTimer = setTimeout(() => {
      hudDismissTimer = null;
      set((state) =>
        state.activeHud && state.activeHud.id === nextId
          ? { activeHud: null }
          : state,
      );
    }, spec.durationMs);
  },

  clearHud: () => {
    if (hudDismissTimer !== null) {
      clearTimeout(hudDismissTimer);
      hudDismissTimer = null;
    }
    set({ activeHud: null });
  },
}));

/**
 * Convenience helper for triggering bespoke notch micro-HUDs from any panel or action.
 */
export function pushNotchHudEvent(payload: NotchHudPayload): void {
  useHudStore.getState().pushHudEvent(payload);
}
