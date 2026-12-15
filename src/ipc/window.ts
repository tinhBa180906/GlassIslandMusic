import type {
  GlassMode,
  IslandBounds,
  MonitorInfo,
  SetGlassModeResponse,
} from "../types";
import { invokeCommand } from "./client";

export async function updateIslandBounds(bounds: IslandBounds): Promise<void> {
  return invokeCommand<void, Record<string, unknown>>("update_island_bounds", {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    needs_focus: bounds.needs_focus,
  });
}

export async function windowSetDockedMode(docked: boolean): Promise<void> {
  return invokeCommand<void, { docked: boolean }>("window_set_docked_mode", {
    docked,
  });
}

export async function setIslandTopEdgeOffset(
  offsetX: number,
  visibleWidth: number,
): Promise<number> {
  return invokeCommand<number, { offset_x: number; visible_width: number }>(
    "set_island_top_edge_offset",
    {
      offset_x: offsetX,
      visible_width: visibleWidth,
    },
  );
}

export async function windowSetGhostMode(enabled: boolean): Promise<void> {
  return invokeCommand<void, { enabled: boolean }>("window_set_ghost_mode", {
    enabled,
  });
}

export async function setGlassMode(mode: GlassMode): Promise<SetGlassModeResponse> {
  return invokeCommand<SetGlassModeResponse, Record<string, unknown>>(
    "set_glass_mode",
    { mode },
  );
}

export async function getMonitors(): Promise<MonitorInfo[]> {
  return invokeCommand<MonitorInfo[]>("list_monitors");
}

export type MonitorRoutingMode = "fixed" | "follow_cursor";

export async function setMonitorRouting(
  mode: MonitorRoutingMode,
  monitorId: string | null,
): Promise<MonitorInfo> {
  return invokeCommand<
    MonitorInfo,
    { mode: MonitorRoutingMode; monitor_id: string | null }
  >("set_monitor_routing", {
    mode,
    monitor_id: monitorId,
  });
}

export async function setContextRules(
  autoHideOnFullscreen: boolean,
  ideProcessNames: string[],
): Promise<void> {
  return invokeCommand<
    void,
    { auto_hide_on_fullscreen: boolean; ide_process_names: string[] }
  >("set_context_rules", {
    auto_hide_on_fullscreen: autoHideOnFullscreen,
    ide_process_names: ideProcessNames,
  });
}

export async function setIslandInteractionBusy(busy: boolean): Promise<void> {
  return invokeCommand<void, { busy: boolean }>("set_island_interaction_busy", {
    busy,
  });
}

export async function setNativeOsdReplacement(
  replaceVolumeOsd: boolean,
  brightnessHotkeyEnabled: boolean,
): Promise<void> {
  return invokeCommand<
    void,
    { replace_volume_osd: boolean; brightness_hotkey_enabled: boolean }
  >("set_native_osd_replacement", {
    replace_volume_osd: replaceVolumeOsd,
    brightness_hotkey_enabled: brightnessHotkeyEnabled,
  });
}

export async function openSettings(): Promise<void> {
  return invokeCommand<void>("open_settings");
}

export async function fetchArtworkBytes(url: string): Promise<Uint8Array> {
  const bytes = await invokeCommand<number[], { url: string }>(
    "fetch_artwork_bytes",
    { url },
  );
  return new Uint8Array(bytes);
}
