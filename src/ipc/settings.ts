import type {
  HotkeyBinding,
  SettingCategory,
  StorageClearCacheResponse,
} from "../types";
import { invokeCommand } from "./client";

export interface SettingsBundleResponse {
  settings: Record<string, string>;
  hotkeys: HotkeyBinding[];
  dxgi_supported: boolean;
}

export async function getAllSettings(): Promise<SettingsBundleResponse> {
  return invokeCommand<SettingsBundleResponse>("settings_get_all");
}

export async function updateSetting(
  key: string,
  value: string,
  category: SettingCategory,
): Promise<void> {
  return invokeCommand<
    void,
    { key: string; value: string; category: SettingCategory }
  >("settings_update", {
    key,
    value,
    category,
  });
}

export async function updateHotkey(
  actionId: string,
  shortcut: string,
  enabled: boolean,
): Promise<HotkeyBinding> {
  return invokeCommand<
    HotkeyBinding,
    { action_id: string; shortcut: string; enabled: boolean }
  >("hotkey_update", {
    action_id: actionId,
    shortcut,
    enabled,
  });
}

export async function resetDefaultHotkeys(): Promise<HotkeyBinding[]> {
  return invokeCommand<HotkeyBinding[]>("hotkeys_reset_defaults");
}

export async function clearStorageCache(): Promise<StorageClearCacheResponse> {
  return invokeCommand<StorageClearCacheResponse>("storage_clear_cache");
}

export type UpdateCheckStatus =
  | "UP_TO_DATE"
  | "UPDATE_AVAILABLE"
  | "UNCONFIGURED"
  | "ERROR";

export interface UpdateCheckResult {
  status: UpdateCheckStatus;
  current_version: string;
  latest_version: string | null;
  release_notes: string | null;
  message: string;
}

export async function factoryResetStorage(): Promise<void> {
  return invokeCommand<void, { confirm: true }>("storage_factory_reset", {
    confirm: true,
  });
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  return invokeCommand<UpdateCheckResult>("app_check_updates");
}

export async function installUpdate(): Promise<UpdateCheckResult> {
  return invokeCommand<UpdateCheckResult>("app_install_update");
}
