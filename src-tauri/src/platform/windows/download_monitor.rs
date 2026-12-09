//! Real-time Windows `%USERPROFILE%\Downloads` monitor (`FEAT-3.6.0`).
//! Tracks active browser downloads (`.crdownload`, `.part`, `.partial`, `.download`),
//! computes transfer speed, emits throttled `downloads:state` events, and fires
//! `notch:hud-event` (`kind: "download_done"`) on completion.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;

const EVENT_DOWNLOADS_STATE: &str = "downloads:state";
const EVENT_NOTCH_HUD: &str = "notch:hud-event";
const MAX_RECENT_COMPLETED: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DownloadItem {
    pub id: String,
    pub file_name: String,
    pub file_path: String,
    pub current_bytes: u64,
    pub speed_bps: u64,
    pub started_at_ms: u64,
    pub state: String, // "downloading" | "completed"
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct DownloadsSnapshot {
    pub active: Vec<DownloadItem>,
    pub recent_completed: Vec<DownloadItem>,
}

#[derive(Debug, Clone, Serialize)]
struct DownloadDoneHudPayload {
    kind: String,
    title: String,
    detail: String,
}

fn latest_snapshot_lock() -> &'static RwLock<DownloadsSnapshot> {
    static SNAPSHOT: OnceLock<RwLock<DownloadsSnapshot>> = OnceLock::new();
    SNAPSHOT.get_or_init(|| RwLock::new(DownloadsSnapshot::default()))
}

pub fn get_downloads_snapshot() -> DownloadsSnapshot {
    latest_snapshot_lock()
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

/// Detects active browser temporary download suffixes (`.crdownload`, `.part`, `.partial`,
/// `.download`) and strips the suffix to recover the clean target filename.
pub fn classify_in_progress_download_name(file_name: &str) -> Option<String> {
    let trimmed = file_name.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    for suffix in [".crdownload", ".part", ".partial", ".download"] {
        if lower.ends_with(suffix) && trimmed.len() > suffix.len() {
            let stem = trimmed[..trimmed.len() - suffix.len()].trim();
            if !stem.is_empty() {
                return Some(stem.to_owned());
            }
        }
    }
    None
}

/// Computes transfer speed in bytes/sec with saturating subtraction and zero divide-by-zero.
pub fn compute_download_speed_bps(prev_bytes: u64, next_bytes: u64, elapsed_ms: u64) -> u64 {
    if elapsed_ms == 0 || next_bytes <= prev_bytes {
        return 0;
    }
    let delta = next_bytes.saturating_sub(prev_bytes);
    ((delta as u128).saturating_mul(1000) / (elapsed_ms as u128)) as u64
}

fn format_bytes_short(bytes: u64) -> String {
    if bytes < 1024 {
        return format!("{bytes} B");
    }
    let kb = bytes as f64 / 1024.0;
    if kb < 1024.0 {
        return format!("{kb:.1} KB");
    }
    let mb = kb / 1024.0;
    if mb < 1024.0 {
        return format!("{mb:.1} MB");
    }
    format!("{:.2} GB", mb / 1024.0)
}

fn downloads_dir_path() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").map(|p| PathBuf::from(p).join("Downloads"))
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

struct TrackedEntry {
    target_name: String,
    last_bytes: u64,
    last_tick: Instant,
    started_at_ms: u64,
    speed_bps: u64,
}

pub fn spawn_download_monitor(app: AppHandle, shutdown: CancellationToken) {
    let _ = std::thread::Builder::new()
        .name("downloads-monitor".to_owned())
        .spawn(move || {
            let mut tracked: HashMap<String, TrackedEntry> = HashMap::new();
            let mut recent_completed: Vec<DownloadItem> = Vec::new();
            let mut last_emitted = DownloadsSnapshot::default();

            while !shutdown.is_cancelled() {
                let Some(dir) = downloads_dir_path() else {
                    std::thread::sleep(Duration::from_millis(2000));
                    continue;
                };

                if !dir.is_dir() {
                    std::thread::sleep(Duration::from_millis(2000));
                    continue;
                }

                let now_inst = Instant::now();
                let mut seen_keys: HashMap<String, (String, PathBuf, u64)> = HashMap::new();

                if let Ok(entries) = std::fs::read_dir(&dir) {
                    for entry in entries.flatten() {
                        let file_name = entry.file_name().to_string_lossy().into_owned();
                        if let Some(target_name) = classify_in_progress_download_name(&file_name) {
                            let bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
                            seen_keys.insert(file_name, (target_name, entry.path(), bytes));
                        }
                    }
                }

                // Check disappeared tracked entries -> detect completed downloads
                let disappeared: Vec<String> = tracked
                    .keys()
                    .filter(|k| !seen_keys.contains_key(*k))
                    .cloned()
                    .collect();

                for key in disappeared {
                    if let Some(prev) = tracked.remove(&key) {
                        let final_path = dir.join(&prev.target_name);
                        if final_path.is_file() {
                            let total_bytes = std::fs::metadata(&final_path)
                                .map(|m| m.len())
                                .unwrap_or(prev.last_bytes);
                            let completed_item = DownloadItem {
                                id: format!("done-{}-{}", prev.started_at_ms, prev.target_name),
                                file_name: prev.target_name.clone(),
                                file_path: final_path.to_string_lossy().into_owned(),
                                current_bytes: total_bytes,
                                speed_bps: 0,
                                started_at_ms: prev.started_at_ms,
                                state: "completed".to_owned(),
                            };
                            recent_completed.retain(|it| it.file_name != completed_item.file_name);
                            recent_completed.insert(0, completed_item.clone());
                            recent_completed.truncate(MAX_RECENT_COMPLETED);

                            let _ = app.emit(
                                EVENT_NOTCH_HUD,
                                DownloadDoneHudPayload {
                                    kind: "download_done".to_owned(),
                                    title: "Download Complete".to_owned(),
                                    detail: format!(
                                        "{} · {}",
                                        completed_item.file_name,
                                        format_bytes_short(total_bytes)
                                    ),
                                },
                            );
                        }
                    }
                }

                // Update active tracked entries
                let mut active: Vec<DownloadItem> = Vec::with_capacity(seen_keys.len());
                for (temp_key, (target_name, temp_path, bytes)) in seen_keys {
                    let entry = tracked
                        .entry(temp_key.clone())
                        .or_insert_with(|| TrackedEntry {
                            target_name: target_name.clone(),
                            last_bytes: bytes,
                            last_tick: now_inst,
                            started_at_ms: now_epoch_ms(),
                            speed_bps: 0,
                        });
                    let elapsed_ms = now_inst.duration_since(entry.last_tick).as_millis() as u64;
                    if elapsed_ms >= 200 {
                        let instant_bps =
                            compute_download_speed_bps(entry.last_bytes, bytes, elapsed_ms);
                        entry.speed_bps = if entry.speed_bps == 0 {
                            instant_bps
                        } else {
                            (entry
                                .speed_bps
                                .saturating_mul(2)
                                .saturating_add(instant_bps))
                                / 3
                        };
                        entry.last_bytes = bytes;
                        entry.last_tick = now_inst;
                    }
                    active.push(DownloadItem {
                        id: temp_key,
                        file_name: entry.target_name.clone(),
                        file_path: temp_path.to_string_lossy().into_owned(),
                        current_bytes: bytes,
                        speed_bps: entry.speed_bps,
                        started_at_ms: entry.started_at_ms,
                        state: "downloading".to_owned(),
                    });
                }

                active.sort_by_key(|a| a.started_at_ms);

                let next_snapshot = DownloadsSnapshot {
                    active,
                    recent_completed: recent_completed.clone(),
                };

                if next_snapshot != last_emitted {
                    if let Ok(mut guard) = latest_snapshot_lock().write() {
                        *guard = next_snapshot.clone();
                    }
                    let _ = app.emit(EVENT_DOWNLOADS_STATE, &next_snapshot);
                    last_emitted = next_snapshot;
                }

                std::thread::sleep(Duration::from_millis(650));
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_browser_in_progress_download_suffixes() {
        assert_eq!(
            classify_in_progress_download_name("setup-v3.6.exe.crdownload"),
            Some("setup-v3.6.exe".to_owned())
        );
        assert_eq!(
            classify_in_progress_download_name("archive.zip.part"),
            Some("archive.zip".to_owned())
        );
        assert_eq!(
            classify_in_progress_download_name("video.mp4.PARTIAL"),
            Some("video.mp4".to_owned())
        );
        assert_eq!(
            classify_in_progress_download_name("report.pdf.download"),
            Some("report.pdf".to_owned())
        );
        // Ignores bare suffix and unrelated files
        assert_eq!(classify_in_progress_download_name(".crdownload"), None);
        assert_eq!(classify_in_progress_download_name("notes.txt"), None);
        assert_eq!(classify_in_progress_download_name("temp.tmp"), None);
    }

    #[test]
    fn computes_download_speed_safely_without_divide_by_zero() {
        assert_eq!(compute_download_speed_bps(1000, 1000, 500), 0);
        assert_eq!(compute_download_speed_bps(2000, 1000, 500), 0);
        assert_eq!(compute_download_speed_bps(0, 500_000, 0), 0);
        assert_eq!(compute_download_speed_bps(0, 1_000_000, 500), 2_000_000);
        assert_eq!(
            compute_download_speed_bps(1_048_576, 3_145_728, 1000),
            2_097_152
        );
    }
}
