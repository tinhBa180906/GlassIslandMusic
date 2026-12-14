import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import {
  privacyGetState,
  privacySetMicMute,
  privacyToggleMicMute,
  type PrivacyStateSnapshot,
} from "../ipc";

const EVENT_PRIVACY_STATE = "privacy:state";

interface PrivacyStoreState extends PrivacyStateSnapshot {
  applySnapshot: (snap: PrivacyStateSnapshot) => void;
  toggleMicMute: () => Promise<void>;
  setMicMute: (muted: boolean) => Promise<void>;
}

export const usePrivacyStore = create<PrivacyStoreState>((set) => ({
  micActive: false,
  cameraActive: false,
  micMuted: false,
  micSupported: false,
  micApps: [],
  cameraApps: [],

  applySnapshot: (snap) => set({ ...snap }),

  toggleMicMute: async () => {
    try {
      const snap = await privacyToggleMicMute();
      set({ ...snap });
    } catch {
      // Ignore in non-Tauri preview
    }
  },

  setMicMute: async (muted) => {
    try {
      const snap = await privacySetMicMute(muted);
      set({ ...snap });
    } catch {
      // Ignore in non-Tauri preview
    }
  },
}));

let initialized = false;

export function initPrivacyStoreListener(): void {
  if (initialized) return;
  initialized = true;

  void privacyGetState()
    .then((snap) => usePrivacyStore.getState().applySnapshot(snap))
    .catch(() => {});

  void listen<PrivacyStateSnapshot>(EVENT_PRIVACY_STATE, (event) => {
    if (event.payload) {
      usePrivacyStore.getState().applySnapshot(event.payload);
    }
  }).catch(() => {});
}
