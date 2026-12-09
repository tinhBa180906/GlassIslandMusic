import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import {
  downloadsGetState,
  type DownloadItem,
  type DownloadsSnapshot,
} from "../ipc";

interface DownloadStoreState {
  active: DownloadItem[];
  recentCompleted: DownloadItem[];
  initialized: boolean;
  setSnapshot: (snapshot: DownloadsSnapshot) => void;
  clearCompleted: () => void;
}

export const useDownloadStore = create<DownloadStoreState>((set) => ({
  active: [],
  recentCompleted: [],
  initialized: false,

  setSnapshot: (snapshot) =>
    set({
      active: snapshot.active,
      recentCompleted: snapshot.recent_completed,
      initialized: true,
    }),

  clearCompleted: () => set({ recentCompleted: [] }),
}));

let downloadListenerStarted = false;

/**
 * Hydrates and subscribes to backend `downloads:state` events once per window lifecycle.
 */
export function initDownloadStoreListener(): void {
  if (downloadListenerStarted || typeof window === "undefined") {
    return;
  }
  downloadListenerStarted = true;

  void downloadsGetState()
    .then((snap) => useDownloadStore.getState().setSnapshot(snap))
    .catch(() => {
      // Browser dev mode without Tauri runtime
    });

  void listen<DownloadsSnapshot>("downloads:state", (event) => {
    if (event.payload) {
      useDownloadStore.getState().setSnapshot(event.payload);
    }
  }).catch(() => {});
}
