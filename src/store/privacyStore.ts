import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { privacyGetState, type PrivacyStateSnapshot } from "../ipc";

const EVENT_PRIVACY_STATE = "privacy:state";

interface PrivacyStoreState extends PrivacyStateSnapshot {
  applySnapshot: (snap: PrivacyStateSnapshot) => void;
}

export const usePrivacyStore = create<PrivacyStoreState>((set) => ({
  micActive: false,
  cameraActive: false,
  micApps: [],
  cameraApps: [],

  applySnapshot: (snap) => set({ ...snap }),
}));

let listenerAttached = false;

export function initPrivacyStoreListener(): void {
  // Always hydrate fresh live state immediately on mount (survives StrictMode & Settings window open)
  void privacyGetState()
    .then((snap) => usePrivacyStore.getState().applySnapshot(snap))
    .catch(() => {});

  if (listenerAttached) return;
  listenerAttached = true;

  void listen<PrivacyStateSnapshot>(EVENT_PRIVACY_STATE, (event) => {
    if (event.payload) {
      usePrivacyStore.getState().applySnapshot(event.payload);
    }
  }).catch(() => {
    listenerAttached = false;
  });
}
