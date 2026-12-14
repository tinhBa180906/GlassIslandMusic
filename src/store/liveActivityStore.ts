import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import {
  liveActivitiesClearAll,
  liveActivitiesDismiss,
  liveActivitiesGetState,
  liveActivitiesSetEnabled,
  liveActivitiesUpsert,
  type LiveActivitiesStateSnapshot,
  type LiveActivityItem,
  type LiveActivityUpsertPayload,
} from "../ipc";

const EVENT_LIVE_ACTIVITIES_STATE = "live-activities:state";

interface LiveActivityStoreState {
  enabled: boolean;
  running: boolean;
  port: number;
  endpointHttp: string;
  endpointWs: string;
  error: string | null;
  items: LiveActivityItem[];

  applySnapshot: (snap: LiveActivitiesStateSnapshot) => void;
  setEnabled: (enabled: boolean) => Promise<void>;
  upsertActivity: (payload: LiveActivityUpsertPayload) => Promise<void>;
  dismissActivity: (id: string) => Promise<void>;
  clearAll: () => Promise<void>;
}

export const useLiveActivityStore = create<LiveActivityStoreState>((set) => ({
  enabled: true,
  running: false,
  port: 17845,
  endpointHttp: "http://127.0.0.1:17845",
  endpointWs: "ws://127.0.0.1:17845/v1/ws",
  error: null,
  items: [],

  applySnapshot: (snap) =>
    set({
      enabled: snap.enabled,
      running: snap.running,
      port: snap.port,
      endpointHttp: snap.endpointHttp,
      endpointWs: snap.endpointWs,
      error: snap.error,
      items: snap.items,
    }),

  setEnabled: async (enabled) => {
    try {
      const snap = await liveActivitiesSetEnabled(enabled);
      set({
        enabled: snap.enabled,
        running: snap.running,
        port: snap.port,
        endpointHttp: snap.endpointHttp,
        endpointWs: snap.endpointWs,
        error: snap.error,
        items: snap.items,
      });
    } catch {
      set({ enabled });
    }
  },

  upsertActivity: async (payload) => {
    try {
      await liveActivitiesUpsert(payload);
    } catch {
      // Ignore in non-Tauri preview
    }
  },

  dismissActivity: async (id) => {
    set((s) => ({ items: s.items.filter((it) => it.id !== id) }));
    try {
      await liveActivitiesDismiss(id);
    } catch {
      // Ignore in non-Tauri preview
    }
  },

  clearAll: async () => {
    set({ items: [] });
    try {
      await liveActivitiesClearAll();
    } catch {
      // Ignore in non-Tauri preview
    }
  },
}));

let initialized = false;

export function initLiveActivityStoreListener(): void {
  if (initialized) return;
  initialized = true;

  void liveActivitiesGetState()
    .then((snap) => useLiveActivityStore.getState().applySnapshot(snap))
    .catch(() => {});

  void listen<LiveActivitiesStateSnapshot>(
    EVENT_LIVE_ACTIVITIES_STATE,
    (event) => {
      if (event.payload) {
        useLiveActivityStore.getState().applySnapshot(event.payload);
      }
    },
  ).catch(() => {});
}
