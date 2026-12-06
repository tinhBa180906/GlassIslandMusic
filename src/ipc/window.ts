import type { IslandBounds } from "../types";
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
