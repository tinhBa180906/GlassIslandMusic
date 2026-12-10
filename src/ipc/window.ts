import type {
  GlassMode,
  IslandBounds,
  MonitorInfo,
  SetGlassModeResponse,
} from "../types";
import type { DockEdge, IslandPosition } from "../utils/notchBehavior";
import { invokeCommand } from "./client";

export const EVENT_TASKBAR_STATE = "taskbar:state";

export interface TaskbarState {
  is_auto_hide: boolean;
  is_revealed: boolean;
  edge: "bottom" | "top" | "left" | "right" | string;
  thickness_logical: number;
}

export interface CursorAndMonitorGeometry {
  cursor_x: number;
  cursor_y: number;
  monitor_left: number;
  monitor_top: number;
  monitor_right: number;
  monitor_bottom: number;
  dpi_scale: number;
}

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

export async function setIslandPosition(
  position: IslandPosition,
  horizontalOffsetPx: number,
): Promise<TaskbarState> {
  return invokeCommand<
    TaskbarState,
    { position: string; horizontal_offset_px: number }
  >("set_island_position", {
    position,
    horizontal_offset_px: horizontalOffsetPx,
  });
}

export async function getTaskbarState(): Promise<TaskbarState> {
  return invokeCommand<TaskbarState>("get_taskbar_state");
}

export async function getCursorAndMonitorGeometry(): Promise<CursorAndMonitorGeometry> {
  return invokeCommand<CursorAndMonitorGeometry>(
    "get_cursor_and_monitor_geometry",
  );
}

export async function setIslandAnchor(
  dockEdge: DockEdge,
  edgeOffsetRatio: number,
  isFloatingFree: boolean,
  xRatio: number,
  yRatio: number,
): Promise<TaskbarState> {
  return invokeCommand<
    TaskbarState,
    {
      dock_edge: string;
      edge_offset_ratio: number;
      is_floating_free: boolean;
      x_ratio: number;
      y_ratio: number;
    }
  >("set_island_anchor", {
    dock_edge: dockEdge,
    edge_offset_ratio: edgeOffsetRatio,
    is_floating_free: isFloatingFree,
    x_ratio: xRatio,
    y_ratio: yRatio,
  });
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
