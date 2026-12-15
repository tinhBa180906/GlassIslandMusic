import { invokeCommand } from "./client";

export type LiveActivityStateKind = "active" | "success" | "warning" | "error";
export type LiveActivityIconKind =
  | "terminal"
  | "git"
  | "upload"
  | "download"
  | "calendar"
  | "cpu"
  | "sparkles"
  | "bell"
  | "activity";

export interface LiveActivityItem {
  id: string;
  source: string;
  title: string;
  subtitle: string | null;
  statusText: string | null;
  progress: number | null;
  indeterminate?: boolean;
  state: LiveActivityStateKind;
  icon: LiveActivityIconKind;
  accentColor: string | null;
  priority: number;
  ttlSeconds: number;
  updatedAtMs: number;
  expiresAtMs: number;
}

export interface LiveActivityUpsertPayload {
  id: string;
  source?: string;
  title: string;
  subtitle?: string;
  statusText?: string;
  progress?: number | null;
  indeterminate?: boolean;
  state?: LiveActivityStateKind;
  icon?: LiveActivityIconKind;
  accentColor?: string;
  priority?: number;
  ttlSeconds?: number;
}

export interface LiveActivitiesStateSnapshot {
  enabled: boolean;
  running: boolean;
  port: number;
  endpointHttp: string;
  endpointWs: string;
  error: string | null;
  items: LiveActivityItem[];
}

export async function liveActivitiesGetState(): Promise<LiveActivitiesStateSnapshot> {
  return invokeCommand<LiveActivitiesStateSnapshot>("live_activities_get_state");
}

export async function liveActivitiesSetEnabled(
  enabled: boolean,
): Promise<LiveActivitiesStateSnapshot> {
  return invokeCommand<LiveActivitiesStateSnapshot, { enabled: boolean }>(
    "live_activities_set_enabled",
    { enabled },
  );
}

export async function liveActivitiesUpsert(
  payload: LiveActivityUpsertPayload,
): Promise<LiveActivityItem> {
  return invokeCommand<LiveActivityItem, { payload: LiveActivityUpsertPayload }>(
    "live_activities_upsert",
    { payload },
  );
}

export async function liveActivitiesDismiss(id: string): Promise<boolean> {
  return invokeCommand<boolean, { id: string }>("live_activities_dismiss", {
    id,
  });
}

export interface SystemProbesConfig {
  networkEnabled: boolean;
  networkThresholdMbps: number;
  networkAlwaysShow: boolean;
  dockerEnabled: boolean;
  renderEnabled: boolean;
}

export async function liveActivitiesClearAll(): Promise<boolean> {
  return invokeCommand<boolean>("live_activities_clear_all");
}

export async function liveActivitiesSetProbesConfig(
  config: SystemProbesConfig,
): Promise<SystemProbesConfig> {
  return invokeCommand<SystemProbesConfig, { config: SystemProbesConfig }>(
    "live_activities_set_probes_config",
    { config },
  );
}

export async function liveActivitiesGetProbesConfig(): Promise<SystemProbesConfig> {
  return invokeCommand<SystemProbesConfig>("live_activities_get_probes_config");
}

export async function liveActivitiesOpenIntegrationFolder(
  target: "vscode" | "browser",
): Promise<string> {
  return invokeCommand<string, { target: "vscode" | "browser" }>(
    "live_activities_open_integration_folder",
    { target },
  );
}
