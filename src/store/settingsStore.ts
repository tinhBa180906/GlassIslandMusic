import { create } from "zustand";
import {
  checkForUpdates,
  clearStorageCache,
  connectProvider,
  disconnectProvider,
  factoryResetStorage,
  getAllSettings,
  getLibraryPlaylists,
  getMonitors,
  getPlaylistTracks,
  installUpdate,
  listConnectedAccounts,
  loginYtmWindow,
  normalizeAppError,
  playPlaylist,
  resetDefaultHotkeys,
  syncLibraryPlaylists,
  updateHotkey,
  updateSetting,
  type UpdateCheckResult,
} from "../ipc";
import type {
  AppError,
  AuthConnectProviderRequest,
  HotkeyBinding,
  MonitorInfo,
  ProviderAccount,
  ProviderKind,
  SettingCategory,
  StorageClearCacheResponse,
  UnifiedPlaylist,
  UnifiedTrack,
} from "../types";

export type SettingsTabId =
  | "ACCOUNTS"
  | "APPEARANCE"
  | "NOTCH_HUD"
  | "AUTOMATION"
  | "SYSTEM"
  | "HOTKEYS"
  | "STORAGE";

interface SettingsStoreState {
  activeTab: SettingsTabId;
  settings: Record<string, string>;
  hotkeys: HotkeyBinding[];
  monitors: MonitorInfo[];
  dxgiSupported: boolean;
  updateCheckResult: UpdateCheckResult | null;
  accounts: ProviderAccount[];
  playlists: UnifiedPlaylist[];
  playlistTracks: Record<string, UnifiedTrack[]>;
  isLoading: boolean;
  busyAction: string | null;
  statusMessage: string | null;
  lastError: AppError | null;

  setActiveTab: (tab: SettingsTabId) => void;
  clearFeedback: () => void;
  hydrateAll: () => Promise<void>;
  refreshMonitors: () => Promise<void>;
  saveSetting: (
    key: string,
    value: string,
    category: SettingCategory,
  ) => Promise<void>;
  saveHotkey: (
    actionId: string,
    shortcut: string,
    enabled: boolean,
  ) => Promise<boolean>;
  resetHotkeys: () => Promise<void>;
  connectAccount: (req: AuthConnectProviderRequest) => Promise<void>;
  loginYtmWithWindow: () => Promise<void>;
  disconnectAccount: (provider: ProviderKind) => Promise<void>;
  syncPlaylists: (provider?: ProviderKind) => Promise<void>;
  loadPlaylistTracks: (playlistId: string) => Promise<void>;
  startPlaylist: (playlistId: string, startTrackId?: string) => Promise<void>;
  runClearCache: () => Promise<StorageClearCacheResponse | null>;
  runFactoryReset: () => Promise<void>;
  runCheckUpdates: () => Promise<UpdateCheckResult | null>;
  runInstallUpdate: () => Promise<void>;
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  activeTab: "ACCOUNTS",
  settings: {},
  hotkeys: [],
  monitors: [],
  dxgiSupported: true,
  updateCheckResult: null,
  accounts: [],
  playlists: [],
  playlistTracks: {},
  isLoading: false,
  busyAction: null,
  statusMessage: null,
  lastError: null,

  setActiveTab: (activeTab) => set({ activeTab, lastError: null }),
  clearFeedback: () => set({ statusMessage: null, lastError: null }),

  hydrateAll: async () => {
    set({ isLoading: true, lastError: null });
    try {
      const [bundle, accounts, playlists, monitors] = await Promise.all([
        getAllSettings(),
        listConnectedAccounts(),
        getLibraryPlaylists({ includeTracks: false }),
        getMonitors().catch(() => [] as MonitorInfo[]),
      ]);
      set({
        settings: bundle.settings,
        hotkeys: bundle.hotkeys,
        monitors,
        dxgiSupported: bundle.dxgi_supported,
        accounts,
        playlists,
        isLoading: false,
      });
    } catch (err: unknown) {
      set({
        isLoading: false,
        lastError: normalizeAppError(err),
      });
    }
  },

  refreshMonitors: async () => {
    set({ busyAction: "monitors:refresh", lastError: null });
    try {
      const monitors = await getMonitors();
      set({
        monitors,
        busyAction: null,
        statusMessage: `Detected ${monitors.length} connected display${monitors.length === 1 ? "" : "s"}.`,
      });
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
    }
  },

  saveSetting: async (key, value, category) => {
    set((state) => ({
      settings: { ...state.settings, [key]: value },
      lastError: null,
    }));
    try {
      await updateSetting(key, value, category);
      set({ statusMessage: "Setting saved." });
    } catch (err: unknown) {
      set({ lastError: normalizeAppError(err) });
      void get().hydrateAll();
    }
  },

  saveHotkey: async (actionId, shortcut, enabled) => {
    set({ busyAction: `hotkey:${actionId}`, lastError: null });
    try {
      const updated = await updateHotkey(actionId, shortcut, enabled);
      set((state) => ({
        hotkeys: state.hotkeys.map((h) =>
          h.action_id === updated.action_id ? updated : h,
        ),
        busyAction: null,
        statusMessage: `Updated ${actionId} hotkey to ${updated.shortcut}.`,
      }));
      return true;
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
      return false;
    }
  },

  resetHotkeys: async () => {
    set({ busyAction: "hotkeys:reset", lastError: null });
    try {
      const defaults = await resetDefaultHotkeys();
      set({
        hotkeys: defaults,
        busyAction: null,
        statusMessage: "Restored default global hotkeys.",
      });
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
    }
  },

  connectAccount: async (req) => {
    set({ busyAction: `connect:${req.provider}`, lastError: null, statusMessage: null });
    try {
      const account = await connectProvider(req);
      const [accounts, playlists] = await Promise.all([
        listConnectedAccounts(),
        getLibraryPlaylists({ includeTracks: false }),
      ]);
      set({
        accounts,
        playlists,
        busyAction: null,
        statusMessage: `Connected ${account.display_name} (${account.provider}).`,
      });
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
    }
  },

  loginYtmWithWindow: async () => {
    set({ busyAction: "connect:YTM", lastError: null, statusMessage: null });
    try {
      const account = await loginYtmWindow();
      const [accounts, playlists] = await Promise.all([
        listConnectedAccounts(),
        getLibraryPlaylists({ includeTracks: false }),
      ]);
      set({
        accounts,
        playlists,
        busyAction: null,
        statusMessage: `Signed in to ${account.display_name} and synced YouTube Music library.`,
      });
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
    }
  },

  disconnectAccount: async (provider) => {
    set({ busyAction: `disconnect:${provider}`, lastError: null });
    try {
      await disconnectProvider({ provider });
      const [accounts, playlists] = await Promise.all([
        listConnectedAccounts(),
        getLibraryPlaylists({ includeTracks: false }),
      ]);
      set({
        accounts,
        playlists,
        busyAction: null,
        statusMessage: `Disconnected ${provider} account.`,
      });
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
    }
  },

  syncPlaylists: async (provider) => {
    set({ busyAction: `sync:${provider ?? "ALL"}`, lastError: null });
    try {
      const count = await syncLibraryPlaylists(provider);
      const playlists = await getLibraryPlaylists({ includeTracks: false });
      set({
        playlists,
        busyAction: null,
        statusMessage: `Synced ${count} playlist${count === 1 ? "" : "s"}.`,
      });
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
    }
  },

  loadPlaylistTracks: async (playlistId) => {
    try {
      const tracks = await getPlaylistTracks(playlistId);
      set((state) => ({
        playlistTracks: { ...state.playlistTracks, [playlistId]: tracks },
      }));
    } catch (err: unknown) {
      set({ lastError: normalizeAppError(err) });
    }
  },

  startPlaylist: async (playlistId, startTrackId) => {
    set({ busyAction: `play:${playlistId}`, lastError: null });
    try {
      await playPlaylist(playlistId, startTrackId);
      set({
        busyAction: null,
        statusMessage: "Started playlist playback on Dynamic Island.",
      });
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
    }
  },

  runClearCache: async () => {
    set({ busyAction: "storage:clear", lastError: null });
    try {
      const report = await clearStorageCache();
      const nowIso = new Date().toISOString();
      set((state) => ({
        busyAction: null,
        settings: { ...state.settings, last_cache_cleanup_at: nowIso },
        statusMessage: `Removed ${report.tracks_removed} orphaned tracks & ${report.lyrics_removed} cached lyrics (settings & Liked playlist preserved).`,
      }));
      return report;
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
      return null;
    }
  },

  runFactoryReset: async () => {
    set({ busyAction: "storage:reset", lastError: null });
    try {
      await factoryResetStorage();
      await get().hydrateAll();
      set({
        busyAction: null,
        playlistTracks: {},
        statusMessage: "Factory reset complete. Default settings restored.",
      });
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
    }
  },

  runCheckUpdates: async () => {
    set({ busyAction: "updates:check", lastError: null });
    try {
      const result = await checkForUpdates();
      set({
        updateCheckResult: result,
        busyAction: null,
        statusMessage: result.message,
      });
      return result;
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
      return null;
    }
  },

  runInstallUpdate: async () => {
    set({ busyAction: "updates:install", lastError: null });
    try {
      const result = await installUpdate();
      set({
        updateCheckResult: result,
        busyAction: null,
        statusMessage: result.message,
      });
    } catch (err: unknown) {
      set({
        busyAction: null,
        lastError: normalizeAppError(err),
      });
    }
  },
}));
