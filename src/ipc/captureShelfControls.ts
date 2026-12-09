import type {
  SampledColor,
  ScreenshotResult,
  ShelfFileItem,
  SystemVolumeState,
} from "../types";
import { invokeCommand } from "./client";

// Capture & Eyedropper
export function captureScreenshot(
  mode: "fullscreen" | "active_window",
  delayMs = 0,
): Promise<ScreenshotResult> {
  return invokeCommand<ScreenshotResult, { mode: string; delay_ms: number }>(
    "capture_screenshot",
    { mode, delay_ms: delayMs },
  );
}

export function openScreenshotFolder(): Promise<void> {
  return invokeCommand<void>("open_screenshot_folder");
}

export function eyedropperSampleCursor(): Promise<SampledColor> {
  return invokeCommand<SampledColor>("eyedropper_sample_cursor");
}

export interface OcrResult {
  text: string;
  source_path: string | null;
}

export function captureOcrFile(path: string): Promise<string> {
  return invokeCommand<string, { path: string }>("capture_ocr_file", { path });
}

export function captureOcrPickImage(): Promise<OcrResult | null> {
  return invokeCommand<OcrResult | null>("capture_ocr_pick_image");
}

export function captureOcrClipboard(): Promise<string> {
  return invokeCommand<string>("capture_ocr_clipboard");
}

export interface RegionCaptureResult {
  file_path: string;
  width: number;
  height: number;
  data_url_preview: string;
}

export interface RegionOcrResult {
  text: string;
  file_path: string;
  line_count: number;
}

export function captureRegionScreenshot(): Promise<RegionCaptureResult | null> {
  return invokeCommand<RegionCaptureResult | null>("capture_region_screenshot");
}

export function captureRegionOcr(): Promise<RegionOcrResult | null> {
  return invokeCommand<RegionOcrResult | null>("capture_region_ocr");
}

export interface RecordingSessionInfo {
  session_id: string;
  file_path: string;
}

export interface RecordingFinishResult {
  file_path: string;
  bytes_written: number;
}

export function recordingStartFile(
  kind: "video" | "audio",
  extension: "webm" | "wav",
): Promise<RecordingSessionInfo> {
  return invokeCommand<
    RecordingSessionInfo,
    { kind: string; extension: string }
  >("recording_start_file", { kind, extension });
}

export function recordingAppendChunk(
  sessionId: string,
  chunk: number[],
): Promise<number> {
  return invokeCommand<number, { session_id: string; chunk: number[] }>(
    "recording_append_chunk",
    { session_id: sessionId, chunk },
  );
}

export function recordingFinishFile(
  sessionId: string,
  discard = false,
): Promise<RecordingFinishResult> {
  return invokeCommand<
    RecordingFinishResult,
    { session_id: string; discard: boolean }
  >("recording_finish_file", { session_id: sessionId, discard });
}

export function systemOpenPathInExplorer(path: string): Promise<void> {
  return invokeCommand<void, { path: string }>("system_open_path_in_explorer", {
    path,
  });
}

export interface DownloadItem {
  id: string;
  file_name: string;
  file_path: string;
  current_bytes: number;
  speed_bps: number;
  started_at_ms: number;
  state: "downloading" | "completed";
}

export interface DownloadsSnapshot {
  active: DownloadItem[];
  recent_completed: DownloadItem[];
}

export function downloadsGetState(): Promise<DownloadsSnapshot> {
  return invokeCommand<DownloadsSnapshot>("downloads_get_state");
}

// File Shelf
export function shelfInspectFiles(paths: string[]): Promise<ShelfFileItem[]> {
  return invokeCommand<ShelfFileItem[], { paths: string[] }>(
    "shelf_inspect_files",
    { paths },
  );
}

export function shelfPickFiles(): Promise<ShelfFileItem[]> {
  return invokeCommand<ShelfFileItem[]>("shelf_pick_files");
}

export function shelfCopyFilesToClipboard(paths: string[]): Promise<number> {
  return invokeCommand<number, { paths: string[] }>(
    "shelf_copy_files_to_clipboard",
    { paths },
  );
}

export function shelfOpenFile(path: string): Promise<void> {
  return invokeCommand<void, { path: string }>("shelf_open_file", { path });
}

export function shelfRevealFile(path: string): Promise<void> {
  return invokeCommand<void, { path: string }>("shelf_reveal_file", { path });
}

// System Controls
export function systemVolumeGet(): Promise<SystemVolumeState> {
  return invokeCommand<SystemVolumeState>("system_volume_get");
}

export function systemVolumeSet(volumePct: number): Promise<SystemVolumeState> {
  return invokeCommand<SystemVolumeState, { volume_pct: number }>(
    "system_volume_set",
    { volume_pct: volumePct },
  );
}

export function systemVolumeToggleMute(): Promise<SystemVolumeState> {
  return invokeCommand<SystemVolumeState>("system_volume_toggle_mute");
}

export function systemLockPc(): Promise<void> {
  return invokeCommand<void>("system_lock_pc");
}

export function systemDisplayOff(): Promise<void> {
  return invokeCommand<void>("system_display_off");
}

export function systemSleep(): Promise<void> {
  return invokeCommand<void>("system_sleep");
}

export function systemOpenSettingsUri(uri: string): Promise<void> {
  return invokeCommand<void, { uri: string }>("system_open_settings_uri", {
    uri,
  });
}

export function systemGetIdleMs(): Promise<number> {
  return invokeCommand<number>("system_get_idle_ms");
}

export interface PetTelemetry {
  norm_x: number;
  norm_y: number;
  distance: number;
  idle_ms: number;
}

export function systemGetPetTelemetry(): Promise<PetTelemetry> {
  return invokeCommand<PetTelemetry>("system_get_pet_telemetry");
}

export interface NotchEnvironment {
  foreground_maximized: boolean;
  alt_held: boolean;
  left_button_held: boolean;
  cursor_at_top_reveal: boolean;
}

export function systemGetNotchEnvironment(): Promise<NotchEnvironment> {
  return invokeCommand<NotchEnvironment>("system_get_notch_environment");
}

export interface DiskUsage {
  letter: string;
  free_gb: number;
  total_gb: number;
  used_percent: number;
}

export interface BatteryTelemetry {
  has_battery: boolean;
  percent: number;
  is_charging: boolean;
  is_plugged_in: boolean;
  remaining_minutes: number | null;
}

export interface NetworkTelemetry {
  connected: boolean;
  rx_kbps: number;
  tx_kbps: number;
  interface_kind: string;
}

export interface PcTelemetry {
  cpu_percent: number;
  ram_used_gb: number;
  ram_total_gb: number;
  ram_percent: number;
  disks: DiskUsage[];
  battery: BatteryTelemetry;
  network: NetworkTelemetry;
  volume_percent: number;
  muted: boolean;
  brightness_percent: number | null;
  brightness_supported: boolean;
}

export function systemGetPcTelemetry(): Promise<PcTelemetry> {
  return invokeCommand<PcTelemetry>("system_get_pc_telemetry");
}

export function systemSetBrightness(percent: number): Promise<number> {
  return invokeCommand<number, { percent: number }>("system_set_brightness", {
    percent: Math.max(0, Math.min(100, Math.round(percent))),
  });
}

export type NotificationAccessStatus =
  | "allowed"
  | "denied"
  | "unsupported"
  | "pending";

export function systemGetNotificationAccessStatus(): Promise<NotificationAccessStatus> {
  return invokeCommand<NotificationAccessStatus>(
    "system_get_notification_access_status",
  );
}

export function systemRequestNotificationAccess(): Promise<NotificationAccessStatus> {
  return invokeCommand<NotificationAccessStatus>(
    "system_request_notification_access",
  );
}
