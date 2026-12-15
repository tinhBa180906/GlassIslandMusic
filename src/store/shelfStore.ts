import { create } from "zustand";
import {
  shelfCopyFilesToClipboard,
  shelfInspectFiles,
  shelfPickFiles,
} from "../ipc";
import type { ScreenshotResult, ShelfFileItem } from "../types";
import { mergeUniqueShelfFiles } from "../utils/captureShelfLogic";
import { useUiStore } from "./uiStore";

const SHELF_STORAGE_KEY = "glassisland.shelf.files.v1";
const COLORS_STORAGE_KEY = "glassisland.eyedropper.colors.v1";

function loadStoredShelf(): ShelfFileItem[] {
  try {
    const raw = window.localStorage.getItem(SHELF_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ShelfFileItem[]) : [];
  } catch {
    return [];
  }
}

function persistShelf(items: ShelfFileItem[]): void {
  try {
    window.localStorage.setItem(SHELF_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
}

function loadStoredColors(): string[] {
  try {
    const raw = window.localStorage.getItem(COLORS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? (parsed as unknown[]).filter((v): v is string => typeof v === "string").slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

function persistColors(colors: string[]): void {
  try {
    window.localStorage.setItem(COLORS_STORAGE_KEY, JSON.stringify(colors));
  } catch {
    // Ignore
  }
}

interface ShelfAndCaptureStoreState {
  files: ShelfFileItem[];
  isDragHovering: boolean;
  dragHoverPathsCount: number;
  dragHoverImageCount: number;
  recentColors: string[];
  lastScreenshot: ScreenshotResult | null;
  eyedropperAutoStart: boolean;

  setDragHovering: (hovering: boolean, paths?: readonly string[]) => void;
  addFilePaths: (paths: string[]) => Promise<number>;
  pickAndAddFiles: () => Promise<number>;
  removeFile: (path: string) => void;
  clearShelf: () => void;
  copyShelfFiles: (paths?: string[]) => Promise<number>;

  addRecentColor: (hex: string) => void;
  setLastScreenshot: (shot: ScreenshotResult | null) => void;
  requestEyedropperAutoStart: (autoStart: boolean) => void;
}

export const useShelfStore = create<ShelfAndCaptureStoreState>((set, get) => ({
  files: loadStoredShelf(),
  isDragHovering: false,
  dragHoverPathsCount: 0,
  dragHoverImageCount: 0,
  recentColors: loadStoredColors(),
  lastScreenshot: null,
  eyedropperAutoStart: false,

  setDragHovering: (isDragHovering, paths) => {
    if (!isDragHovering) {
      set({
        isDragHovering: false,
        dragHoverPathsCount: 0,
        dragHoverImageCount: 0,
      });
      return;
    }
    if (paths && paths.length > 0) {
      const imageCount = paths.filter((p) =>
        /\.(png|jpe?g|webp)$/i.test(p.trim()),
      ).length;
      set({
        isDragHovering: true,
        dragHoverPathsCount: paths.length,
        dragHoverImageCount: imageCount,
      });
    } else {
      set({ isDragHovering: true });
    }
  },

  addFilePaths: async (paths) => {
    if (paths.length === 0) return 0;
    try {
      const inspected = await shelfInspectFiles(paths);
      if (inspected.length === 0) return 0;
      const merged = mergeUniqueShelfFiles(get().files, inspected);
      persistShelf(merged);
      set({ files: merged });
      useUiStore.getState().triggerSplitActivity({
        kind: "INFO",
        label: `Staged ${inspected.length} file${inspected.length === 1 ? "" : "s"}`,
        accentHex: "#38BDF8",
      });
      return inspected.length;
    } catch {
      return 0;
    }
  },

  pickAndAddFiles: async () => {
    try {
      const picked = await shelfPickFiles();
      if (picked.length === 0) return 0;
      const merged = mergeUniqueShelfFiles(get().files, picked);
      persistShelf(merged);
      set({ files: merged });
      return picked.length;
    } catch {
      return 0;
    }
  },

  removeFile: (path) => {
    const next = get().files.filter((f) => f.path !== path);
    persistShelf(next);
    set({ files: next });
  },

  clearShelf: () => {
    persistShelf([]);
    set({ files: [] });
  },

  copyShelfFiles: async (paths) => {
    const targetPaths = paths ?? get().files.map((f) => f.path);
    if (targetPaths.length === 0) return 0;
    try {
      const count = await shelfCopyFilesToClipboard(targetPaths);
      useUiStore.getState().triggerSplitActivity({
        kind: "INFO",
        label: `Copied ${count} file${count === 1 ? "" : "s"} (Ctrl+V)`,
        accentHex: "#34D399",
      });
      return count;
    } catch {
      return 0;
    }
  },

  addRecentColor: (hex) => {
    const normalized = hex.trim().toUpperCase();
    if (!normalized) return;
    const next = [
      normalized,
      ...get().recentColors.filter((c) => c !== normalized),
    ].slice(0, 8);
    persistColors(next);
    set({ recentColors: next });
  },

  setLastScreenshot: (lastScreenshot) => set({ lastScreenshot }),
  requestEyedropperAutoStart: (eyedropperAutoStart) =>
    set({ eyedropperAutoStart }),
}));
