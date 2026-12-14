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
  | "bell";

export interface LiveActivityItem {
  id: string;
  source: string;
  title: string;
  subtitle: string | null;
  statusText: string | null;
  progress: number | null;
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

export interface PrivacyStateSnapshot {
  micActive: boolean;
  cameraActive: boolean;
  micMuted: boolean;
  micSupported: boolean;
  micApps: string[];
  cameraApps: string[];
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

export async function liveActivitiesClearAll(): Promise<boolean> {
  return invokeCommand<boolean>("live_activities_clear_all");
}

export async function privacyGetState(): Promise<PrivacyStateSnapshot> {
  return invokeCommand<PrivacyStateSnapshot>("privacy_get_state");
}

export async function privacyToggleMicMute(): Promise<PrivacyStateSnapshot> {
  return invokeCommand<PrivacyStateSnapshot>("privacy_toggle_mic_mute");
}

export async function privacySetMicMute(
  muted: boolean,
): Promise<PrivacyStateSnapshot> {
  return invokeCommand<PrivacyStateSnapshot, { muted: boolean }>(
    "privacy_set_mic_mute",
    { muted },
  );
}
