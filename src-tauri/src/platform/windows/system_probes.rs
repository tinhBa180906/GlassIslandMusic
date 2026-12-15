//! Built-In Native Rust System, Docker & Render Probes (`FEAT-4.0.0-P1`).
//! Feeds directly into `LiveActivitiesService` in-process (zero HTTP loopback overhead,
//! zero subprocess spawning, zero CMD window flashing, zero third-party crates).

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::platform::windows::live_activity_server::{
    LiveActivitiesService, LiveActivityUpsertInput,
};

pub const ACTIVITY_ID_NETWORK: &str = "sys-network-speed";
pub const ACTIVITY_ID_DOCKER: &str = "sys-docker-containers";
pub const ACTIVITY_ID_RENDER: &str = "sys-render-watcher";

const DOCKER_PIPE_PATH: &str = r"\\.\pipe\docker_engine";
const MAX_DOCKER_RESPONSE_BYTES: usize = 256 * 1024;
const BYTES_PER_MEGABYTE: f64 = 1_048_576.0;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SystemProbesConfig {
    pub network_enabled: bool,
    pub network_threshold_mbps: f64,
    pub network_always_show: bool,
    pub docker_enabled: bool,
    pub render_enabled: bool,
}

impl Default for SystemProbesConfig {
    fn default() -> Self {
        Self {
            network_enabled: true,
            network_threshold_mbps: 2.0,
            network_always_show: false,
            docker_enabled: true,
            render_enabled: true,
        }
    }
}

impl SystemProbesConfig {
    pub fn sanitized(mut self) -> Self {
        if !self.network_threshold_mbps.is_finite() {
            self.network_threshold_mbps = 2.0;
        }
        self.network_threshold_mbps = self.network_threshold_mbps.clamp(0.1, 1000.0);
        self
    }

    pub fn any_enabled(&self) -> bool {
        self.network_enabled || self.docker_enabled || self.render_enabled
    }
}

/// Formats a byte-per-second throughput rate cleanly (`B/s`, `KB/s`, `MB/s`, `GB/s`).
pub fn format_transfer_rate(bytes_per_sec: f64) -> String {
    if !bytes_per_sec.is_finite() || bytes_per_sec <= 0.0 {
        return "0 B/s".to_owned();
    }
    const KB: f64 = 1024.0;
    const MB: f64 = 1024.0 * 1024.0;
    const GB: f64 = 1024.0 * 1024.0 * 1024.0;

    if bytes_per_sec >= GB {
        format!("{:.2} GB/s", bytes_per_sec / GB)
    } else if bytes_per_sec >= MB {
        format!("{:.1} MB/s", bytes_per_sec / MB)
    } else if bytes_per_sec >= KB {
        format!("{:.0} KB/s", bytes_per_sec / KB)
    } else {
        format!("{:.0} B/s", bytes_per_sec)
    }
}

/// Output of a single tick of `NetworkProbeTracker`.
#[derive(Debug, Clone, PartialEq)]
pub enum NetworkProbeAction {
    /// Emit or refresh the `sys-network-speed` live activity with formatted rates.
    Show { down_bps: f64, up_bps: f64 },
    /// Dismiss the `sys-network-speed` live activity (dropped below threshold after hold).
    Dismiss,
    /// No state change required on this tick.
    Idle,
}

/// Pure, stateful anti-flicker network throughput tracker (`1s` delta -> bytes/sec).
/// - Requires `2` consecutive ticks >= threshold to activate (unless `always_show == true`).
/// - Holds active for `3` ticks after dropping below threshold before emitting `Dismiss`.
/// - Safely ignores counter resets/wraps without producing bogus spikes.
#[derive(Debug, Default)]
pub struct NetworkProbeTracker {
    prev_octets: Option<(u64, u64)>,
    consecutive_above: u8,
    hold_remaining: u8,
    is_visible: bool,
}

impl NetworkProbeTracker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset(&mut self) {
        self.prev_octets = None;
        self.consecutive_above = 0;
        self.hold_remaining = 0;
        self.is_visible = false;
    }

    pub fn update(
        &mut self,
        in_octets: u64,
        out_octets: u64,
        elapsed_secs: f64,
        threshold_mb_s: f64,
        always_show: bool,
    ) -> NetworkProbeAction {
        let Some((prev_in, prev_out)) = self.prev_octets else {
            self.prev_octets = Some((in_octets, out_octets));
            if always_show {
                self.is_visible = true;
                return NetworkProbeAction::Show {
                    down_bps: 0.0,
                    up_bps: 0.0,
                };
            }
            return NetworkProbeAction::Idle;
        };

        self.prev_octets = Some((in_octets, out_octets));

        // Guard against counter reset/wrap (e.g., adapter disabled/re-enabled) or bad dt.
        if !elapsed_secs.is_finite()
            || elapsed_secs <= 0.05
            || in_octets < prev_in
            || out_octets < prev_out
        {
            if always_show {
                self.is_visible = true;
                return NetworkProbeAction::Show {
                    down_bps: 0.0,
                    up_bps: 0.0,
                };
            }
            if self.is_visible {
                return NetworkProbeAction::Show {
                    down_bps: 0.0,
                    up_bps: 0.0,
                };
            }
            return NetworkProbeAction::Idle;
        }

        let down_bps = (in_octets - prev_in) as f64 / elapsed_secs;
        let up_bps = (out_octets - prev_out) as f64 / elapsed_secs;
        let total_mb_s = (down_bps + up_bps) / BYTES_PER_MEGABYTE;
        let safe_threshold = if threshold_mb_s.is_finite() && threshold_mb_s > 0.0 {
            threshold_mb_s
        } else {
            2.0
        };

        if always_show {
            self.is_visible = true;
            self.consecutive_above = 2;
            self.hold_remaining = 3;
            return NetworkProbeAction::Show { down_bps, up_bps };
        }

        if total_mb_s >= safe_threshold {
            self.consecutive_above = self.consecutive_above.saturating_add(1);
            if self.is_visible || self.consecutive_above >= 2 {
                self.is_visible = true;
                self.hold_remaining = 3;
                return NetworkProbeAction::Show { down_bps, up_bps };
            }
            return NetworkProbeAction::Idle;
        }

        // Below threshold
        self.consecutive_above = 0;
        if self.is_visible {
            if self.hold_remaining > 0 {
                self.hold_remaining -= 1;
                return NetworkProbeAction::Show { down_bps, up_bps };
            }
            self.is_visible = false;
            return NetworkProbeAction::Dismiss;
        }

        NetworkProbeAction::Idle
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DockerContainerSummary {
    pub name: String,
    pub image: String,
    pub state: String,
}

#[derive(Debug, Deserialize)]
struct RawDockerContainer {
    #[serde(rename = "Names", default)]
    names: Vec<String>,
    #[serde(rename = "Image", default)]
    image: String,
    #[serde(rename = "State", default)]
    state: String,
}

/// Pure JSON parser for Docker Engine `/containers/json` response.
/// Strips leading `/` from container names and retains only `"running"` containers.
pub fn parse_docker_containers_json(body: &str) -> Vec<DockerContainerSummary> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let Ok(parsed) = serde_json::from_str::<Vec<RawDockerContainer>>(trimmed) else {
        return Vec::new();
    };
    parsed
        .into_iter()
        .filter(|c| c.state.trim().eq_ignore_ascii_case("running"))
        .map(|c| {
            let raw_name = c
                .names
                .first()
                .map(String::as_str)
                .unwrap_or("")
                .trim()
                .trim_start_matches('/');
            let name = if raw_name.is_empty() {
                c.image.trim().to_owned()
            } else {
                raw_name.to_owned()
            };
            DockerContainerSummary {
                name,
                image: c.image.trim().to_owned(),
                state: "running".to_owned(),
            }
        })
        .collect()
}

/// Pure case-insensitive matcher for heavy video render / encode processes.
pub fn match_render_process(exe_name: &str) -> Option<&'static str> {
    match exe_name.trim().to_ascii_lowercase().as_str() {
        "ffmpeg.exe" => Some("FFmpeg"),
        "handbrakecli.exe" => Some("HandBrake"),
        "blender.exe" => Some("Blender"),
        "adobe media encoder.exe" => Some("Media Encoder"),
        "resolve.exe" => Some("DaVinci Resolve"),
        "topaz video ai.exe" => Some("Topaz Video AI"),
        _ => None,
    }
}

fn format_elapsed_duration(elapsed: Duration) -> String {
    let total_secs = elapsed.as_secs();
    let hours = total_secs / 3600;
    let mins = (total_secs % 3600) / 60;
    let secs = total_secs % 60;
    if hours > 0 {
        format!("{hours}:{mins:02}:{secs:02}")
    } else {
        format!("{mins:02}:{secs:02}")
    }
}

/// Samples aggregate `(in_octets, out_octets)` across operational non-loopback,
/// non-tunnel, non-filter Windows network interfaces via `GetIfTable2` + `FreeMibTable`.
#[cfg(target_os = "windows")]
fn sample_network_octets() -> Option<(u64, u64)> {
    use std::ffi::c_void;
    use windows::Win32::Foundation::NO_ERROR;
    use windows::Win32::NetworkManagement::IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2};
    use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;

    const IF_TYPE_SOFTWARE_LOOPBACK: u32 = 24;
    const IF_TYPE_TUNNEL: u32 = 131;

    let mut table_ptr: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
    // SAFETY: `GetIfTable2` writes a Windows-allocated `MIB_IF_TABLE2` pointer into
    // `table_ptr` on success (`NO_ERROR`), which we always release with `FreeMibTable`.
    let status = unsafe { GetIfTable2(&mut table_ptr) };
    if status != NO_ERROR || table_ptr.is_null() {
        return None;
    }

    let mut total_in: u64 = 0;
    let mut total_out: u64 = 0;

    // SAFETY: `table_ptr` is non-null and valid until `FreeMibTable`. `NumEntries` gives
    // the exact element count of the flexible trailing `Table` array in `MIB_IF_TABLE2`.
    unsafe {
        let count = (*table_ptr).NumEntries as usize;
        let rows = std::slice::from_raw_parts((*table_ptr).Table.as_ptr(), count);
        for row in rows {
            let is_filter = (row.InterfaceAndOperStatusFlags._bitfield & 0x02) != 0;
            if row.OperStatus == IfOperStatusUp
                && row.Type != IF_TYPE_SOFTWARE_LOOPBACK
                && row.Type != IF_TYPE_TUNNEL
                && row.PhysicalAddressLength > 0
                && !is_filter
            {
                total_in = total_in.saturating_add(row.InOctets);
                total_out = total_out.saturating_add(row.OutOctets);
            }
        }
        FreeMibTable(table_ptr as *const c_void);
    }

    Some((total_in, total_out))
}

#[cfg(not(target_os = "windows"))]
fn sample_network_octets() -> Option<(u64, u64)> {
    None
}

/// Queries Docker Desktop directly via Windows named pipe `\\.\pipe\docker_engine`.
/// Spawns zero subprocesses, causes zero CMD flash, and returns `None` in <1ms if Docker is stopped.
#[cfg(target_os = "windows")]
fn query_docker_running_containers() -> Option<Vec<DockerContainerSummary>> {
    let mut pipe = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(DOCKER_PIPE_PATH)
        .ok()?;

    let req = b"GET /containers/json HTTP/1.0\r\nHost: localhost\r\nConnection: close\r\n\r\n";
    pipe.write_all(req).ok()?;
    let _ = pipe.flush();

    let mut response = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    loop {
        if response.len() >= MAX_DOCKER_RESPONSE_BYTES {
            break;
        }
        match pipe.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                let remaining = MAX_DOCKER_RESPONSE_BYTES.saturating_sub(response.len());
                response.extend_from_slice(&chunk[..n.min(remaining)]);
            }
            Err(_) => break,
        }
    }

    let body_start = response
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map(|pos| pos + 4)?;
    let body = std::str::from_utf8(&response[body_start..]).ok()?;
    Some(parse_docker_containers_json(body))
}

#[cfg(not(target_os = "windows"))]
fn query_docker_running_containers() -> Option<Vec<DockerContainerSummary>> {
    None
}

/// Scans active processes via official Win32 ToolHelp (`CreateToolhelp32Snapshot`)
/// and returns the first matched heavy video render/encode tool name.
#[cfg(target_os = "windows")]
fn detect_active_render_tool() -> Option<&'static str> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    // SAFETY: `CreateToolhelp32Snapshot` with `TH32CS_SNAPPROCESS` takes a read-only
    // snapshot of running processes; the handle is closed unconditionally before return.
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }.ok()?;

    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };

    let mut matched: Option<&'static str> = None;
    // SAFETY: `snapshot` is a valid ToolHelp handle and `entry.dwSize` is initialized.
    if unsafe { Process32FirstW(snapshot, &mut entry) }.is_ok() {
        loop {
            let nul_pos = entry
                .szExeFile
                .iter()
                .position(|&ch| ch == 0)
                .unwrap_or(entry.szExeFile.len());
            let exe = String::from_utf16_lossy(&entry.szExeFile[..nul_pos]);
            if let Some(tool) = match_render_process(&exe) {
                matched = Some(tool);
                break;
            }
            // SAFETY: `snapshot` remains valid for iteration until closed below.
            if unsafe { Process32NextW(snapshot, &mut entry) }.is_err() {
                break;
            }
        }
    }

    // SAFETY: `snapshot` was returned by `CreateToolhelp32Snapshot` and is closed once.
    let _ = unsafe { CloseHandle(snapshot) };
    matched
}

#[cfg(not(target_os = "windows"))]
fn detect_active_render_tool() -> Option<&'static str> {
    None
}

#[derive(Clone)]
pub struct SystemProbesService {
    config: Arc<Mutex<SystemProbesConfig>>,
    live_activities: LiveActivitiesService,
}

impl SystemProbesService {
    pub fn spawn(live_activities: LiveActivitiesService, shutdown: CancellationToken) -> Self {
        let service = Self {
            config: Arc::new(Mutex::new(SystemProbesConfig::default())),
            live_activities,
        };

        let worker = service.clone();
        let _ = std::thread::Builder::new()
            .name("system-probes-worker".to_owned())
            .spawn(move || {
                worker.run_loop(shutdown);
            });

        service
    }

    pub fn get_config(&self) -> SystemProbesConfig {
        self.config
            .lock()
            .map(|cfg| cfg.clone())
            .unwrap_or_default()
    }

    pub fn set_config(&self, next: SystemProbesConfig) -> SystemProbesConfig {
        let sanitized = next.sanitized();
        if let Ok(mut guard) = self.config.lock() {
            *guard = sanitized.clone();
        }
        if !sanitized.network_enabled {
            self.live_activities.remove_internal(ACTIVITY_ID_NETWORK);
        }
        if !sanitized.docker_enabled {
            self.live_activities.remove_internal(ACTIVITY_ID_DOCKER);
        }
        if !sanitized.render_enabled {
            self.live_activities.remove_internal(ACTIVITY_ID_RENDER);
        }
        sanitized
    }

    fn run_loop(&self, shutdown: CancellationToken) {
        let mut net_tracker = NetworkProbeTracker::new();
        let mut last_net_sample = Instant::now();
        let mut docker_visible = false;
        let mut active_render: Option<(&'static str, Instant)> = None;
        let mut tick: u64 = 0;

        while !shutdown.is_cancelled() {
            std::thread::sleep(Duration::from_secs(1));
            if shutdown.is_cancelled() {
                break;
            }
            tick = tick.wrapping_add(1);

            let cfg = self.get_config();
            if !cfg.any_enabled() {
                net_tracker.reset();
                docker_visible = false;
                active_render = None;
                continue;
            }

            // 1. Real-Time Network Throughput Probe (every 1s)
            if cfg.network_enabled {
                let now = Instant::now();
                let elapsed_secs = now.duration_since(last_net_sample).as_secs_f64();
                last_net_sample = now;

                if let Some((in_octets, out_octets)) = sample_network_octets() {
                    match net_tracker.update(
                        in_octets,
                        out_octets,
                        elapsed_secs,
                        cfg.network_threshold_mbps,
                        cfg.network_always_show,
                    ) {
                        NetworkProbeAction::Show { down_bps, up_bps } => {
                            let title = format!(
                                "↓ {} · ↑ {}",
                                format_transfer_rate(down_bps),
                                format_transfer_rate(up_bps)
                            );
                            let _ = self
                                .live_activities
                                .upsert_internal(LiveActivityUpsertInput {
                                    id: ACTIVITY_ID_NETWORK.to_owned(),
                                    source: Some("network".to_owned()),
                                    title,
                                    subtitle: Some("Network Transfer".to_owned()),
                                    status_text: None,
                                    progress: None,
                                    indeterminate: Some(false),
                                    state: Some("active".to_owned()),
                                    icon: Some("activity".to_owned()),
                                    accent_color: Some("#38BDF8".to_owned()),
                                    priority: Some(40),
                                    ttl_seconds: Some(8),
                                });
                        }
                        NetworkProbeAction::Dismiss => {
                            self.live_activities.remove_internal(ACTIVITY_ID_NETWORK);
                        }
                        NetworkProbeAction::Idle => {}
                    }
                }
            } else {
                net_tracker.reset();
            }

            // 2. Native Docker Desktop Container Probe (every 4s)
            if cfg.docker_enabled && tick.is_multiple_of(4) {
                match query_docker_running_containers() {
                    Some(containers) if !containers.is_empty() => {
                        let count = containers.len();
                        let preview_names: Vec<&str> =
                            containers.iter().take(3).map(|c| c.name.as_str()).collect();
                        let subtitle = if count > 3 {
                            format!("{}, +{} more", preview_names.join(", "), count - 3)
                        } else {
                            preview_names.join(", ")
                        };
                        docker_visible = true;
                        let _ = self
                            .live_activities
                            .upsert_internal(LiveActivityUpsertInput {
                                id: ACTIVITY_ID_DOCKER.to_owned(),
                                source: Some("docker".to_owned()),
                                title: format!("Docker · {count} running"),
                                subtitle: Some(subtitle),
                                status_text: Some(format!("{count} up")),
                                progress: None,
                                indeterminate: Some(false),
                                state: Some("active".to_owned()),
                                icon: Some("terminal".to_owned()),
                                accent_color: Some("#0EA5E9".to_owned()),
                                priority: Some(30),
                                ttl_seconds: Some(12),
                            });
                    }
                    _ => {
                        if docker_visible {
                            docker_visible = false;
                            self.live_activities.remove_internal(ACTIVITY_ID_DOCKER);
                        }
                    }
                }
            } else if !cfg.docker_enabled {
                docker_visible = false;
            }

            // 3. Video Render / Heavy Encode Watcher (every 2s)
            if cfg.render_enabled && tick.is_multiple_of(2) {
                if let Some(tool) = detect_active_render_tool() {
                    let started_at = match active_render {
                        Some((prev_tool, started)) if prev_tool == tool => started,
                        _ => {
                            let now = Instant::now();
                            active_render = Some((tool, now));
                            now
                        }
                    };
                    let elapsed = format_elapsed_duration(started_at.elapsed());
                    let _ = self
                        .live_activities
                        .upsert_internal(LiveActivityUpsertInput {
                            id: ACTIVITY_ID_RENDER.to_owned(),
                            source: Some("render".to_owned()),
                            title: format!("Rendering · {tool}"),
                            subtitle: Some(format!("Elapsed {elapsed}")),
                            status_text: Some(elapsed),
                            progress: None,
                            indeterminate: Some(true),
                            state: Some("active".to_owned()),
                            icon: Some("sparkles".to_owned()),
                            accent_color: Some("#A855F7".to_owned()),
                            priority: Some(60),
                            ttl_seconds: Some(8),
                        });
                } else if active_render.take().is_some() {
                    self.live_activities.remove_internal(ACTIVITY_ID_RENDER);
                }
            } else if !cfg.render_enabled {
                active_render = None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_probe_tracker_activates_holds_dismisses_and_handles_resets() {
        let mut tracker = NetworkProbeTracker::new();
        let mb = BYTES_PER_MEGABYTE as u64;

        // Initial baseline sample -> Idle
        assert_eq!(
            tracker.update(10 * mb, 5 * mb, 1.0, 2.0, false),
            NetworkProbeAction::Idle
        );

        // Tick 1 above threshold (3 MB/s >= 2 MB/s) -> still Idle (needs 2 consecutive ticks)
        assert_eq!(
            tracker.update(13 * mb, 5 * mb, 1.0, 2.0, false),
            NetworkProbeAction::Idle
        );

        // Tick 2 above threshold (4 MB/s down + 1 MB/s up) -> Activates!
        assert_eq!(
            tracker.update(17 * mb, 6 * mb, 1.0, 2.0, false),
            NetworkProbeAction::Show {
                down_bps: 4.0 * BYTES_PER_MEGABYTE,
                up_bps: 1.0 * BYTES_PER_MEGABYTE,
            }
        );

        // Drops below threshold: 3 hold ticks stay visible
        for _ in 0..3 {
            assert!(matches!(
                tracker.update(17 * mb, 6 * mb, 1.0, 2.0, false),
                NetworkProbeAction::Show { .. }
            ));
        }

        // 4th quiet tick -> Dismiss cleanly
        assert_eq!(
            tracker.update(17 * mb, 6 * mb, 1.0, 2.0, false),
            NetworkProbeAction::Dismiss
        );

        // Subsequent quiet tick -> Idle
        assert_eq!(
            tracker.update(17 * mb, 6 * mb, 1.0, 2.0, false),
            NetworkProbeAction::Idle
        );

        // Counter reset (octets decrease) -> safe Idle without spike
        assert_eq!(
            tracker.update(mb, 0, 1.0, 2.0, false),
            NetworkProbeAction::Idle
        );

        // Rate formatting check
        assert_eq!(format_transfer_rate(0.0), "0 B/s");
        assert_eq!(format_transfer_rate(512.0), "512 B/s");
        assert_eq!(format_transfer_rate(128.0 * 1024.0), "128 KB/s");
        assert_eq!(format_transfer_rate(24.6 * BYTES_PER_MEGABYTE), "24.6 MB/s");
        assert_eq!(
            format_transfer_rate(1.25 * 1024.0 * BYTES_PER_MEGABYTE),
            "1.25 GB/s"
        );
    }

    #[test]
    fn parses_docker_containers_json_strips_slash_and_filters_running() {
        let json = r#"[
            {"Names": ["/postgres-main"], "Image": "postgres:16", "State": "running"},
            {"Names": ["/redis-cache"], "Image": "redis:7", "State": "running"},
            {"Names": ["/old-job"], "Image": "alpine", "State": "exited"}
        ]"#;
        let parsed = parse_docker_containers_json(json);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].name, "postgres-main");
        assert_eq!(parsed[0].image, "postgres:16");
        assert_eq!(parsed[1].name, "redis-cache");

        assert!(parse_docker_containers_json("").is_empty());
        assert!(parse_docker_containers_json("not valid json").is_empty());
        assert!(parse_docker_containers_json("[]").is_empty());
    }

    #[test]
    fn matches_render_processes_case_insensitively_and_rejects_others() {
        assert_eq!(match_render_process("ffmpeg.exe"), Some("FFmpeg"));
        assert_eq!(match_render_process("FFMPEG.EXE"), Some("FFmpeg"));
        assert_eq!(match_render_process("HandBrakeCLI.exe"), Some("HandBrake"));
        assert_eq!(match_render_process("blender.exe"), Some("Blender"));
        assert_eq!(
            match_render_process("Adobe Media Encoder.exe"),
            Some("Media Encoder")
        );
        assert_eq!(match_render_process("Resolve.exe"), Some("DaVinci Resolve"));
        assert_eq!(
            match_render_process("Topaz Video AI.exe"),
            Some("Topaz Video AI")
        );

        assert_eq!(match_render_process("chrome.exe"), None);
        assert_eq!(match_render_process("Code.exe"), None);
        assert_eq!(match_render_process(""), None);
    }
}
