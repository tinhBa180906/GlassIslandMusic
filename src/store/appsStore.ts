import { create } from "zustand";
import {
  launcherExtractIcon,
  launcherOpenApp,
  launcherPickApp,
  launcherScanInstalledApps,
} from "../ipc";
import type { DiscoveredApp } from "../types";
import {
  cleanAppDisplayName,
  dedupePinnedApps,
  reorderPinnedApp,
  type PinnedApp,
} from "../utils/appsLogic";
import { useUiStore } from "./uiStore";

const APPS_STORAGE_KEY = "glassisland.apps.pinned.v1";

function loadPinnedApps(): PinnedApp[] {
  try {
    const raw = window.localStorage.getItem(APPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PinnedApp[]) : [];
  } catch {
    return [];
  }
}

function persistPinnedApps(apps: PinnedApp[]): void {
  try {
    window.localStorage.setItem(APPS_STORAGE_KEY, JSON.stringify(apps));
  } catch {
    // Ignore storage errors
  }
}

interface AppsStoreState {
  pinnedApps: PinnedApp[];
  installedApps: DiscoveredApp[];
  scanningInstalled: boolean;

  browseAndPinApp: () => Promise<boolean>;
  scanInstalledApps: () => Promise<void>;
  pinDiscoveredApp: (app: DiscoveredApp) => Promise<void>;
  removePinnedApp: (id: string) => void;
  movePinnedApp: (id: string, direction: -1 | 1) => void;
  launchApp: (app: PinnedApp) => Promise<boolean>;
}

export const useAppsStore = create<AppsStoreState>((set, get) => ({
  pinnedApps: loadPinnedApps(),
  installedApps: [],
  scanningInstalled: false,

  browseAndPinApp: async () => {
    try {
      const picked = await launcherPickApp();
      if (!picked) return false;
      const nextItem: PinnedApp = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: cleanAppDisplayName(picked.name),
        path: picked.path,
        iconDataUrl: picked.icon_data_url,
        addedAt: Date.now(),
      };
      const next = dedupePinnedApps(get().pinnedApps, nextItem);
      persistPinnedApps(next);
      set({ pinnedApps: next });
      return true;
    } catch {
      return false;
    }
  },

  scanInstalledApps: async () => {
    if (get().scanningInstalled) return;
    set({ scanningInstalled: true });
    try {
      const apps = await launcherScanInstalledApps();
      set({ installedApps: apps, scanningInstalled: false });
    } catch {
      set({ scanningInstalled: false });
    }
  },

  pinDiscoveredApp: async (app) => {
    const iconDataUrl = await launcherExtractIcon(app.path).catch(() => null);
    const nextItem: PinnedApp = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanAppDisplayName(app.name),
      path: app.path,
      iconDataUrl,
      addedAt: Date.now(),
    };
    const next = dedupePinnedApps(get().pinnedApps, nextItem);
    persistPinnedApps(next);
    set({ pinnedApps: next });
  },

  removePinnedApp: (id) => {
    const next = get().pinnedApps.filter((a) => a.id !== id);
    persistPinnedApps(next);
    set({ pinnedApps: next });
  },

  movePinnedApp: (id, direction) => {
    const next = reorderPinnedApp(get().pinnedApps, id, direction);
    persistPinnedApps(next);
    set({ pinnedApps: next });
  },

  launchApp: async (app) => {
    try {
      await launcherOpenApp(app.path);
      useUiStore.getState().triggerSplitActivity({
        kind: "INFO",
        label: `Launching ${app.name}...`,
        accentHex: "#38BDF8",
      });
      return true;
    } catch {
      useUiStore.getState().triggerSplitActivity({
        kind: "ERROR",
        label: `Could not open ${app.name}`,
        accentHex: "#FB7185",
      });
      return false;
    }
  },
}));
