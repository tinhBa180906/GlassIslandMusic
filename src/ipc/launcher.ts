import type { DiscoveredApp, PinnedAppCandidate } from "../types";
import { invokeCommand } from "./client";

export function launcherPickApp(): Promise<PinnedAppCandidate | null> {
  return invokeCommand<PinnedAppCandidate | null>("launcher_pick_app");
}

export function launcherScanInstalledApps(): Promise<DiscoveredApp[]> {
  return invokeCommand<DiscoveredApp[]>("launcher_scan_installed_apps");
}

export function launcherExtractIcon(path: string): Promise<string | null> {
  return invokeCommand<string | null, { path: string }>(
    "launcher_extract_icon",
    { path },
  );
}

export function launcherOpenApp(path: string): Promise<void> {
  return invokeCommand<void, { path: string }>("launcher_open_app", { path });
}
