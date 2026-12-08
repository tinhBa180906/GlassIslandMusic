import { create } from "zustand";
import {
  getHudBehaviorSpec,
  prependNotificationItem,
  shouldDisplayHudEvent,
  type NotchHudKind,
  type NotificationFeedItem,
} from "../utils/hudLogic";
import { useUiStore } from "./uiStore";

export const EVENT_NOTCH_HUD = "notch:hud-event";

export interface NotchHudPayload {
  kind: NotchHudKind;
  id?: number;
  title: string;
  detail?: string | null;
  appName?: string | null;
  body?: string | null;
  timestampMs?: number | null;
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
  notifications: NotificationFeedItem[];
  unreadCount: number;
  pushHudEvent: (payload: NotchHudPayload) => void;
  clearHud: () => void;
  markAllNotificationsRead: () => void;
  dismissNotification: (id: number) => void;
  clearAllNotifications: () => void;
}

let hudSeq = 0;
let hudDismissTimer: ReturnType<typeof setTimeout> | null = null;

export const useHudStore = create<HudStoreState>((set) => ({
  activeHud: null,
  notifications: [],
  unreadCount: 0,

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

    set((state) => {
      let nextNotifications = state.notifications;
      let nextUnread = state.unreadCount;

      if (payload.kind === "notification") {
        const notifId = payload.id ?? nextId;
        const alreadyExists = state.notifications.some((n) => n.id === notifId);
        const item: NotificationFeedItem = {
          id: notifId,
          appName: payload.appName?.trim() || "Windows",
          title: payload.title?.trim() || payload.appName?.trim() || "Notification",
          body: payload.body?.trim() || payload.detail?.trim() || "",
          timestampMs: payload.timestampMs ?? Date.now(),
        };
        nextNotifications = prependNotificationItem(state.notifications, item, 30);
        if (!alreadyExists) {
          nextUnread = Math.min(99, state.unreadCount + 1);
        }
      }

      return {
        notifications: nextNotifications,
        unreadCount: nextUnread,
        activeHud: {
          ...payload,
          id: nextId,
          triggeredAt: Date.now(),
        },
      };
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

  markAllNotificationsRead: () => set({ unreadCount: 0 }),

  dismissNotification: (id) =>
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    })),

  clearAllNotifications: () => set({ notifications: [], unreadCount: 0 }),
}));

/**
 * Convenience helper for triggering bespoke notch micro-HUDs from any panel or action.
 */
export function pushNotchHudEvent(payload: NotchHudPayload): void {
  useHudStore.getState().pushHudEvent(payload);
}
