//! Native Windows 10/11 Real-Time Mic & Camera Privacy Monitor (`FEAT-3.8.0` / `HOTFIX-3.8.4`).
//! - **Camera (`cameraActive`):** Uses Windows Media Foundation `MFCreateSensorActivityMonitor`
//!   (`IMFSensorActivityMonitor` + `IMFSensorActivitiesReportCallback`) checking
//!   `IMFSensorProcessActivity::GetStreamingState() == TRUE` per live process — NEVER calls
//!   `ActivateObject` or `CreateFileW` on camera devices (zero hardware LED blink) and clears
//!   immediately with zero linger delay when streaming stops. Augmented with verified live
//!   `ConsentStore\webcam` entries (guarded by ToolHelp running-process check).
//! - **Microphone (`micActive`):** Uses WASAPI `IAudioSessionManager2` (`eCapture` on `eConsole` &
//!   `eCommunications`, `AudioSessionStateActive` with live PID) + verified live
//!   `ConsentStore\microphone` entries (guarded by ToolHelp running-process check).

use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;
#[cfg(target_os = "windows")]
use windows::core::{s, w, Interface, GUID, HRESULT};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{CloseHandle, E_NOINTERFACE, E_POINTER, S_OK};
#[cfg(target_os = "windows")]
use windows::Win32::Media::MediaFoundation::{
    IMFSensorActivitiesReport, IMFSensorActivitiesReportCallback, IMFSensorActivityMonitor,
    MFCreateSensorActivityMonitor, MFShutdown, MFStartup, MFSTARTUP_LITE, MF_VERSION,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
#[cfg(target_os = "windows")]
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};

pub const EVENT_PRIVACY_STATE: &str = "privacy:state";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyStateSnapshot {
    pub mic_active: bool,
    pub camera_active: bool,
    pub mic_apps: Vec<String>,
    pub camera_apps: Vec<String>,
}

struct CameraStreamTracker {
    streams_by_device: Mutex<HashMap<String, Vec<String>>>,
    dirty: Mutex<bool>,
    wake: Condvar,
}

impl CameraStreamTracker {
    fn new() -> Self {
        Self {
            streams_by_device: Mutex::new(HashMap::new()),
            dirty: Mutex::new(false),
            wake: Condvar::new(),
        }
    }

    #[cfg(target_os = "windows")]
    fn update_device(&self, symbolic_link: &str, active_apps: Vec<String>) {
        if let Ok(mut map) = self.streams_by_device.lock() {
            if active_apps.is_empty() {
                map.remove(symbolic_link);
            } else {
                map.insert(symbolic_link.to_owned(), active_apps);
            }
        }
        if let Ok(mut dirty) = self.dirty.lock() {
            *dirty = true;
            self.wake.notify_all();
        }
    }

    fn snapshot_map(&self) -> HashMap<String, Vec<String>> {
        self.streams_by_device
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    fn wait_for_change_or_timeout(&self, timeout: Duration) {
        if let Ok(mut dirty) = self.dirty.lock() {
            if *dirty {
                *dirty = false;
                return;
            }
            if let Ok((mut guard, _)) = self.wake.wait_timeout(dirty, timeout) {
                *guard = false;
            }
        } else {
            std::thread::sleep(timeout);
        }
    }
}

fn camera_stream_tracker() -> &'static Arc<CameraStreamTracker> {
    static TRACKER: OnceLock<Arc<CameraStreamTracker>> = OnceLock::new();
    TRACKER.get_or_init(|| Arc::new(CameraStreamTracker::new()))
}

fn latest_privacy_lock() -> &'static RwLock<PrivacyStateSnapshot> {
    static SNAPSHOT: OnceLock<RwLock<PrivacyStateSnapshot>> = OnceLock::new();
    SNAPSHOT.get_or_init(|| RwLock::new(PrivacyStateSnapshot::default()))
}

/// Pure helper: Windows ConsentStore marks a capability session active when
/// `LastUsedTimeStart > 0` and either `LastUsedTimeStop == 0` OR `LastUsedTimeStop < LastUsedTimeStart`
/// (covering Windows 11 builds where `LastUsedTimeStart` updates before `LastUsedTimeStop` resets to `0`).
pub fn is_capability_session_active(last_used_start: u64, last_used_stop: u64) -> bool {
    last_used_start > 0 && (last_used_stop == 0 || last_used_stop < last_used_start)
}

/// Cleans Windows ConsentStore subkey names (both `#`-delimited Win32 executable paths and
/// UWP Package Family Names) into friendly human-readable app labels.
pub fn format_consent_store_app_name(raw_key_name: &str) -> String {
    let trimmed = raw_key_name.trim();
    if trimmed.is_empty() {
        return "App".to_owned();
    }

    // Win32 NonPackaged keys use `#` as path separator (e.g. `C:#Program Files#...#chrome.exe`)
    let leaf = trimmed
        .rsplit(['#', '\\', '/'])
        .next()
        .unwrap_or(trimmed)
        .trim();

    // Strip UWP package family suffix (`_8wekyb3d8bbwe`)
    let without_pfn = leaf.split('_').next().unwrap_or(leaf);
    let lower = without_pfn.to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);

    match stem {
        "chrome" => return "Chrome".to_owned(),
        "msedge" => return "Edge".to_owned(),
        "firefox" => return "Firefox".to_owned(),
        "brave" => return "Brave".to_owned(),
        "discord" | "discordptb" | "discordcanary" => return "Discord".to_owned(),
        "zoom" => return "Zoom".to_owned(),
        "ms-teams" | "teams" => return "Teams".to_owned(),
        "zalo" => return "Zalo".to_owned(),
        "obs64" | "obs32" => return "OBS Studio".to_owned(),
        "code" => return "VS Code".to_owned(),
        "telegram" => return "Telegram".to_owned(),
        "slack" => return "Slack".to_owned(),
        "microsoft.windowscamera" => return "Windows Camera".to_owned(),
        "microsoft.windowssoundrecorder" | "microsoft.soundrecorder" => {
            return "Sound Recorder".to_owned()
        }
        _ => {}
    }

    // Strip leading `Microsoft.` / `Windows.` vendor prefix on UWP names
    let clean_base = without_pfn
        .strip_suffix(".exe")
        .or_else(|| without_pfn.strip_suffix(".EXE"))
        .unwrap_or(without_pfn);
    let short_name = clean_base.rsplit('.').next().unwrap_or(clean_base).trim();
    if short_name.is_empty() {
        return "App".to_owned();
    }

    let mut chars = short_name.chars();
    match chars.next() {
        Some(first) => {
            let mut out = first.to_uppercase().to_string();
            out.push_str(chars.as_str());
            out
        }
        None => "App".to_owned(),
    }
}

/// Pure helper: extracts the lowercase `.exe` file name from a `NonPackaged` ConsentStore
/// subkey (e.g. `C:#Users#...#Discord.exe` -> `Some("discord.exe")`).
pub fn extract_non_packaged_exe_name(raw_key: &str) -> Option<String> {
    let leaf = raw_key.trim().rsplit(['#', '\\', '/']).next()?.trim();
    let lower = leaf.to_ascii_lowercase();
    if lower.ends_with(".exe") && lower.len() > 4 {
        Some(lower)
    } else {
        None
    }
}

/// Pure helper: verifies a `NonPackaged` ConsentStore registry entry belongs to a currently
/// running process so crashed or forcibly terminated apps with stale `LastUsedTimeStop == 0`
/// cannot leave zombie privacy dots active.
/// Fails open when `running_exes_lower` is empty (e.g. ToolHelp snapshot failure) so a
/// process-enumeration error can never hide active camera/microphone usage.
pub fn is_non_packaged_entry_alive(raw_key: &str, running_exes_lower: &HashSet<String>) -> bool {
    if running_exes_lower.is_empty() {
        return true;
    }
    match extract_non_packaged_exe_name(raw_key) {
        Some(exe_lower) => running_exes_lower.contains(&exe_lower),
        None => true,
    }
}

/// Pure helper: excludes known Windows OS services, OEM audio enhancement daemons, and
/// always-on GPU/game overlay recorders that hold silent `eCapture` handles permanently.
/// Accepts bare filenames (`svchost.exe`), full paths, or `#`-delimited ConsentStore keys.
pub fn is_ignored_background_capture_exe(exe_name: &str) -> bool {
    let trimmed = exe_name.trim();
    if trimmed.is_empty() {
        return true;
    }
    let leaf = trimmed
        .rsplit(['#', '\\', '/'])
        .next()
        .unwrap_or(trimmed)
        .trim();
    let without_pfn = leaf.split('_').next().unwrap_or(leaf);
    let lower = without_pfn.to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);

    matches!(
        stem,
        // Windows OS / Audio services
        "audiodg"
            | "svchost"
            | "system"
            | "dwm"
            | "explorer"
            | "sihost"
            | "ctfmon"
            | "searchhost"
            | "searchapp"
            | "shellexperiencehost"
            | "startmenuexperiencehost"
            | "runtimebroker"
            | "backgroundtaskhost"
            | "applicationframehost"
            | "dllhost"
            | "taskhostw"
            | "textinputhost"
            | "lockapp"
            | "widgets"
            | "phoneexperiencehost"
            // OEM Audio / Noise-Cancellation Drivers
            | "rtkauduservice64"
            | "rtkauduservice"
            | "ravbg64"
            | "fmapp"
            | "wavessyssvc64"
            | "wavesmaxxaudiopro"
            | "nahimicsvc64"
            | "nahimicsvc32"
            | "nahimicservice"
            | "dolbydax2api"
            | "dolbydax3api"
            | "intelcphdcpsvc"
            | "intelaudioservice"
            | "dtsapo4service"
            | "asusnoisecanceling"
            | "acpowernotification"
            // Always-on GPU / Game Overlay Recorders (passive buffer)
            | "nvcontainer"
            | "nvidia share"
            | "nvsphelper64"
            | "gamebar"
            | "gamebarftserver"
            | "amddvr"
            | "radeonsoftware"
            // Self process
            | "glassisland-music"
    )
}

/// Pure helper: aggregates live Media Foundation streaming apps across multiple cameras together
/// with verified live ConsentStore webcam apps, deduplicated case-insensitively and sorted.
pub fn aggregate_camera_streams(
    streams_by_device: &HashMap<String, Vec<String>>,
    consent_apps: Vec<String>,
) -> Vec<String> {
    let mut keys: Vec<&String> = streams_by_device.keys().collect();
    keys.sort();
    let mut merged = Vec::new();
    for key in keys {
        if let Some(apps) = streams_by_device.get(key) {
            for app in apps {
                push_unique_app_case_insensitive(&mut merged, app.clone());
            }
        }
    }
    for app in consent_apps {
        push_unique_app_case_insensitive(&mut merged, app);
    }
    merged.sort();
    merged
}

fn push_unique_app_case_insensitive(out_apps: &mut Vec<String>, name: String) {
    let clean = name.trim();
    if clean.is_empty() {
        return;
    }
    if !out_apps
        .iter()
        .any(|existing| existing.eq_ignore_ascii_case(clean))
    {
        out_apps.push(clean.to_owned());
    }
}

// ---------------------------------------------------------------------------
// Media Foundation Real-Time Camera Sensor Activity Monitor (Zero Hardware Open)
// ---------------------------------------------------------------------------

#[cfg(target_os = "windows")]
const IID_IUNKNOWN: GUID = GUID::from_u128(0x0000_0000_0000_0000_c000_0000_0000_0046);

#[cfg(target_os = "windows")]
#[repr(C)]
struct SensorActivityCallbackVtbl {
    query_interface: unsafe extern "system" fn(
        *mut SensorActivityCallbackCom,
        *const GUID,
        *mut *mut c_void,
    ) -> HRESULT,
    add_ref: unsafe extern "system" fn(*mut SensorActivityCallbackCom) -> u32,
    release: unsafe extern "system" fn(*mut SensorActivityCallbackCom) -> u32,
    on_activities_report:
        unsafe extern "system" fn(*mut SensorActivityCallbackCom, *mut c_void) -> HRESULT,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct SensorActivityCallbackCom {
    vtbl: *const SensorActivityCallbackVtbl,
    ref_count: AtomicU32,
    symbolic_link: String,
    tracker: Arc<CameraStreamTracker>,
}

#[cfg(target_os = "windows")]
static SENSOR_ACTIVITY_CALLBACK_VTBL: SensorActivityCallbackVtbl = SensorActivityCallbackVtbl {
    query_interface: sensor_callback_query_interface,
    add_ref: sensor_callback_add_ref,
    release: sensor_callback_release,
    on_activities_report: sensor_callback_on_activities_report,
};

#[cfg(target_os = "windows")]
unsafe extern "system" fn sensor_callback_query_interface(
    this: *mut SensorActivityCallbackCom,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() {
        return E_POINTER;
    }
    *ppv = std::ptr::null_mut();
    if this.is_null() || riid.is_null() {
        return E_NOINTERFACE;
    }
    let iid = *riid;
    if iid == IID_IUNKNOWN || iid == IMFSensorActivitiesReportCallback::IID {
        (*this).ref_count.fetch_add(1, Ordering::Relaxed);
        *ppv = this as *mut c_void;
        S_OK
    } else {
        E_NOINTERFACE
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn sensor_callback_add_ref(this: *mut SensorActivityCallbackCom) -> u32 {
    if this.is_null() {
        return 0;
    }
    (*this).ref_count.fetch_add(1, Ordering::Relaxed) + 1
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn sensor_callback_release(this: *mut SensorActivityCallbackCom) -> u32 {
    if this.is_null() {
        return 0;
    }
    let prev = (*this).ref_count.fetch_sub(1, Ordering::Release);
    if prev == 1 {
        std::sync::atomic::fence(Ordering::Acquire);
        drop(Box::from_raw(this));
        0
    } else {
        prev - 1
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn sensor_callback_on_activities_report(
    this: *mut SensorActivityCallbackCom,
    raw_report: *mut c_void,
) -> HRESULT {
    if this.is_null() {
        return S_OK;
    }
    let cb = &*this;
    let mut streaming_apps = Vec::new();
    if let Some(report) = IMFSensorActivitiesReport::from_raw_borrowed(&raw_report) {
        if let Ok(report_count) = report.GetCount() {
            for i in 0..report_count {
                if let Ok(activity) = report.GetActivityReport(i) {
                    if let Ok(proc_count) = activity.GetProcessCount() {
                        for j in 0..proc_count {
                            if let Ok(proc_act) = activity.GetProcessActivity(j) {
                                if proc_act.GetStreamingState().is_ok_and(|s| s.as_bool()) {
                                    let pid = proc_act.GetProcessId().unwrap_or(0);
                                    let app_name = query_process_exe_name(pid)
                                        .unwrap_or_else(|| "Camera".to_owned());
                                    push_unique_app_case_insensitive(&mut streaming_apps, app_name);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    cb.tracker.update_device(&cb.symbolic_link, streaming_apps);
    S_OK
}

#[cfg(target_os = "windows")]
unsafe fn create_sensor_activity_callback(
    symbolic_link: String,
    tracker: Arc<CameraStreamTracker>,
) -> IMFSensorActivitiesReportCallback {
    let boxed = Box::new(SensorActivityCallbackCom {
        vtbl: &SENSOR_ACTIVITY_CALLBACK_VTBL,
        ref_count: AtomicU32::new(1),
        symbolic_link,
        tracker,
    });
    let raw = Box::into_raw(boxed) as *mut c_void;
    IMFSensorActivitiesReportCallback::from_raw(raw)
}

#[cfg(target_os = "windows")]
struct MfCameraMonitorGuard {
    monitor: Option<IMFSensorActivityMonitor>,
    mf_started: bool,
    com_initialized: bool,
}

#[cfg(target_os = "windows")]
impl Drop for MfCameraMonitorGuard {
    fn drop(&mut self) {
        // SAFETY: Stops and drops the started `IMFSensorActivityMonitor` before calling
        // `MFShutdown` and `CoUninitialize` on the same thread that initialized them.
        unsafe {
            if let Some(monitor) = self.monitor.take() {
                let _ = monitor.Stop();
                drop(monitor);
            }
            if self.mf_started {
                let _ = MFShutdown();
            }
            if self.com_initialized {
                CoUninitialize();
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn start_mf_camera_monitors(tracker: Arc<CameraStreamTracker>) -> MfCameraMonitorGuard {
    let mut guard = MfCameraMonitorGuard {
        monitor: None,
        mf_started: false,
        com_initialized: false,
    };

    // SAFETY: Initializes COM MTA + Media Foundation (`MFSTARTUP_LITE`) on the dedicated
    // privacy-monitor thread and starts a read-only `IMFSensorActivityMonitor` that observes
    // camera streaming activity without ever opening or activating camera hardware.
    unsafe {
        if CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() {
            guard.com_initialized = true;
        }
        if MFStartup(MF_VERSION, MFSTARTUP_LITE).is_err() {
            return guard;
        }
        guard.mf_started = true;

        let callback = create_sensor_activity_callback("mf-sensors".to_owned(), tracker);
        if let Ok(monitor) = MFCreateSensorActivityMonitor(&callback) {
            if monitor.Start().is_ok() {
                guard.monitor = Some(monitor);
            }
        }
    }

    guard
}

// ---------------------------------------------------------------------------
// ConsentStore Registry Scan + Official ToolHelp Stale-Process Guard
// ---------------------------------------------------------------------------

#[cfg(target_os = "windows")]
const HKEY_CURRENT_USER: isize = 0x8000_0001_u32 as i32 as isize;
#[cfg(target_os = "windows")]
const HKEY_LOCAL_MACHINE: isize = 0x8000_0002_u32 as i32 as isize;
#[cfg(target_os = "windows")]
const KEY_READ: u32 = 0x20019;
#[cfg(target_os = "windows")]
const KEY_WOW64_64KEY: u32 = 0x0100;
#[cfg(target_os = "windows")]
const REG_QWORD: u32 = 11;
#[cfg(target_os = "windows")]
const ERROR_NO_MORE_ITEMS: i32 = 259;

#[cfg(target_os = "windows")]
type RegOpenKeyExWFn = unsafe extern "system" fn(isize, *const u16, u32, u32, *mut isize) -> i32;
#[cfg(target_os = "windows")]
type RegEnumKeyExWFn = unsafe extern "system" fn(
    isize,
    u32,
    *mut u16,
    *mut u32,
    *mut u32,
    *mut u16,
    *mut u32,
    *mut c_void,
) -> i32;
#[cfg(target_os = "windows")]
type RegQueryValueExWFn =
    unsafe extern "system" fn(isize, *const u16, *mut u32, *mut u32, *mut u8, *mut u32) -> i32;
#[cfg(target_os = "windows")]
type RegCloseKeyFn = unsafe extern "system" fn(isize) -> i32;

#[cfg(target_os = "windows")]
struct AdvapiReg {
    open_key: RegOpenKeyExWFn,
    enum_key: RegEnumKeyExWFn,
    query_val: RegQueryValueExWFn,
    close_key: RegCloseKeyFn,
}

#[cfg(target_os = "windows")]
unsafe fn load_advapi_reg() -> Option<AdvapiReg> {
    let advapi = GetModuleHandleW(w!("advapi32.dll"))
        .or_else(|_| LoadLibraryW(w!("advapi32.dll")))
        .ok()?;
    let open_key: RegOpenKeyExWFn =
        std::mem::transmute(GetProcAddress(advapi, s!("RegOpenKeyExW"))?);
    let enum_key: RegEnumKeyExWFn =
        std::mem::transmute(GetProcAddress(advapi, s!("RegEnumKeyExW"))?);
    let query_val: RegQueryValueExWFn =
        std::mem::transmute(GetProcAddress(advapi, s!("RegQueryValueExW"))?);
    let close_key: RegCloseKeyFn = std::mem::transmute(GetProcAddress(advapi, s!("RegCloseKey"))?);
    Some(AdvapiReg {
        open_key,
        enum_key,
        query_val,
        close_key,
    })
}

#[cfg(target_os = "windows")]
unsafe fn read_reg_qword(reg: &AdvapiReg, hkey: isize, value_name: &str) -> u64 {
    let wide_name: Vec<u16> = value_name
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let mut reg_type: u32 = 0;
    let mut buf = [0u8; 8];
    let mut size: u32 = std::mem::size_of::<u64>() as u32;
    let status = (reg.query_val)(
        hkey,
        wide_name.as_ptr(),
        std::ptr::null_mut(),
        &mut reg_type,
        buf.as_mut_ptr(),
        &mut size,
    );
    if status == 0 && reg_type == REG_QWORD && size == 8 {
        u64::from_le_bytes(buf)
    } else {
        // Missing `LastUsedTimeStop` (ERROR_FILE_NOT_FOUND) returns 0 cleanly -> active!
        0
    }
}

#[cfg(target_os = "windows")]
fn query_running_process_exes() -> Option<HashSet<String>> {
    // SAFETY: Uses official `windows` crate ToolHelp bindings (`CreateToolhelp32Snapshot`,
    // `Process32FirstW`, `Process32NextW`), initializes `PROCESSENTRY32W::dwSize` to the exact
    // ABI struct size, and closes the snapshot `HANDLE` before returning.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
        let mut running = HashSet::new();
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };

        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let nul_pos = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                if nul_pos > 0 {
                    let exe = String::from_utf16_lossy(&entry.szExeFile[..nul_pos])
                        .trim()
                        .to_ascii_lowercase();
                    if !exe.is_empty() {
                        running.insert(exe);
                    }
                }
                entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }

        let _ = CloseHandle(snap);
        if running.is_empty() {
            None
        } else {
            Some(running)
        }
    }
}

#[cfg(target_os = "windows")]
unsafe fn scan_consent_key_children(
    reg: &AdvapiReg,
    parent_hkey: isize,
    in_non_packaged: bool,
    out_packaged_apps: &mut Vec<String>,
    out_non_packaged_raw: &mut Vec<String>,
) {
    let mut index: u32 = 0;
    let mut name_buf = [0u16; 512];
    loop {
        let mut name_len = name_buf.len() as u32;
        let status = (reg.enum_key)(
            parent_hkey,
            index,
            name_buf.as_mut_ptr(),
            &mut name_len,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        );
        if status == ERROR_NO_MORE_ITEMS {
            break;
        }
        index = index.saturating_add(1);
        // Non-fatal statuses such as ERROR_MORE_DATA skip this entry without aborting iteration.
        if status != 0 || name_len == 0 {
            continue;
        }
        let slice_len = (name_len as usize).min(name_buf.len());
        let subkey_name = String::from_utf16_lossy(&name_buf[..slice_len]);
        let mut sub_wide: Vec<u16> = name_buf[..slice_len].to_vec();
        sub_wide.push(0);

        let mut child_hkey: isize = 0;
        if (reg.open_key)(
            parent_hkey,
            sub_wide.as_ptr(),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut child_hkey,
        ) != 0
            || child_hkey == 0
        {
            continue;
        }

        if subkey_name.eq_ignore_ascii_case("NonPackaged") {
            if !in_non_packaged {
                scan_consent_key_children(
                    reg,
                    child_hkey,
                    true,
                    out_packaged_apps,
                    out_non_packaged_raw,
                );
            }
        } else {
            let start = read_reg_qword(reg, child_hkey, "LastUsedTimeStart");
            let stop = read_reg_qword(reg, child_hkey, "LastUsedTimeStop");
            if is_capability_session_active(start, stop) {
                if in_non_packaged {
                    out_non_packaged_raw.push(subkey_name);
                } else if !is_ignored_background_capture_exe(&subkey_name) {
                    let friendly = format_consent_store_app_name(&subkey_name);
                    push_unique_app_case_insensitive(out_packaged_apps, friendly);
                }
            }
        }
        let _ = (reg.close_key)(child_hkey);
    }
}

#[cfg(target_os = "windows")]
fn query_active_consent_apps(
    capability: &str,
    running_exes_cache: &mut Option<Option<HashSet<String>>>,
) -> Vec<String> {
    let subkey = format!(
        "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\{capability}"
    );
    let wide_subkey: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let mut apps = Vec::new();
    let mut non_packaged_raw = Vec::new();

    // SAFETY: Dynamically resolves documented `advapi32.dll` registry functions; scans both
    // `HKCU` and `HKLM` with `KEY_READ | KEY_WOW64_64KEY` and closes every opened `HKEY`.
    unsafe {
        let Some(reg) = load_advapi_reg() else {
            return apps;
        };
        for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            let mut root_hkey: isize = 0;
            if (reg.open_key)(
                root,
                wide_subkey.as_ptr(),
                0,
                KEY_READ | KEY_WOW64_64KEY,
                &mut root_hkey,
            ) == 0
                && root_hkey != 0
            {
                scan_consent_key_children(&reg, root_hkey, false, &mut apps, &mut non_packaged_raw);
                let _ = (reg.close_key)(root_hkey);
            }
        }
    }

    if !non_packaged_raw.is_empty() {
        let running_opt = running_exes_cache.get_or_insert_with(query_running_process_exes);
        let filter_bg_capture = capability.eq_ignore_ascii_case("microphone");
        for raw_key in non_packaged_raw {
            if filter_bg_capture && is_ignored_background_capture_exe(&raw_key) {
                continue;
            }
            let is_alive = match running_opt.as_ref() {
                Some(running_set) => is_non_packaged_entry_alive(&raw_key, running_set),
                None => true,
            };
            if is_alive {
                let friendly = format_consent_store_app_name(&raw_key);
                push_unique_app_case_insensitive(&mut apps, friendly);
            }
        }
    }

    apps.sort();
    apps
}

#[cfg(not(target_os = "windows"))]
fn query_active_consent_apps(
    _capability: &str,
    _running_exes_cache: &mut Option<Option<HashSet<String>>>,
) -> Vec<String> {
    Vec::new()
}

// ---------------------------------------------------------------------------
// WASAPI Real-Time Active Microphone Capture Session Scanner
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProcessLookupResult {
    Found(String),
    AccessDenied,
    NotFound,
}

/// Pure helper: resolves a WASAPI capture session's process lookup result into an optional
/// display label. Keeps `AccessDenied` (elevated apps like Admin Discord/OBS) active as
/// `"Microphone"`, skips exited (`NotFound`) processes, and filters ignored OS/driver exes.
pub fn resolve_wasapi_capture_app_label(lookup: ProcessLookupResult) -> Option<String> {
    match lookup {
        ProcessLookupResult::Found(raw_path) => {
            if is_ignored_background_capture_exe(&raw_path) {
                None
            } else {
                Some(format_consent_store_app_name(&raw_path))
            }
        }
        ProcessLookupResult::AccessDenied => Some("Microphone".to_owned()),
        ProcessLookupResult::NotFound => None,
    }
}

#[cfg(target_os = "windows")]
const CLSID_MM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xbcde0395_e52f_467c_8e3d_c4579291692e);
#[cfg(target_os = "windows")]
const IID_IMM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xa95664d2_9614_4f35_a746_de8db63617e6);
#[cfg(target_os = "windows")]
const IID_IAUDIO_SESSION_MANAGER2: GUID = GUID::from_u128(0x77aa99a0_1bd6_484f_8bc7_2c654c9a9b6f);
#[cfg(target_os = "windows")]
const IID_IAUDIO_SESSION_CONTROL2: GUID = GUID::from_u128(0xbfb7ff88_7239_4fc9_8fa2_07c950be9c6d);

#[cfg(target_os = "windows")]
unsafe fn for_each_active_capture_session_manager<F>(mut f: F)
where
    F: FnMut(*mut c_void, *const *const c_void),
{
    type CoInitializeExFn = unsafe extern "system" fn(*mut c_void, u32) -> i32;
    type CoCreateInstanceFn = unsafe extern "system" fn(
        *const GUID,
        *mut c_void,
        u32,
        *const GUID,
        *mut *mut c_void,
    ) -> i32;
    type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> u32;
    type EnumAudioEndpointsFn =
        unsafe extern "system" fn(*mut c_void, u32, u32, *mut *mut c_void) -> i32;
    type CollectionGetCountFn = unsafe extern "system" fn(*mut c_void, *mut u32) -> i32;
    type CollectionItemFn = unsafe extern "system" fn(*mut c_void, u32, *mut *mut c_void) -> i32;
    type ActivateFn = unsafe extern "system" fn(
        *mut c_void,
        *const GUID,
        u32,
        *mut c_void,
        *mut *mut c_void,
    ) -> i32;

    const COINIT_MULTITHREADED_RAW: u32 = 0x0;
    const CLSCTX_ALL: u32 = 0x17;
    const E_CAPTURE: u32 = 1;
    const DEVICE_STATE_ACTIVE: u32 = 0x0000_0001;

    let Some(ole32) = GetModuleHandleW(w!("ole32.dll"))
        .or_else(|_| LoadLibraryW(w!("ole32.dll")))
        .ok()
    else {
        return;
    };
    let Some(co_init_ptr) = GetProcAddress(ole32, s!("CoInitializeEx")) else {
        return;
    };
    let Some(co_create_ptr) = GetProcAddress(ole32, s!("CoCreateInstance")) else {
        return;
    };
    let co_init: CoInitializeExFn = std::mem::transmute(co_init_ptr);
    let co_create: CoCreateInstanceFn = std::mem::transmute(co_create_ptr);
    let _ = co_init(std::ptr::null_mut(), COINIT_MULTITHREADED_RAW);

    let mut enumerator: *mut c_void = std::ptr::null_mut();
    let hr = co_create(
        &CLSID_MM_DEVICE_ENUMERATOR,
        std::ptr::null_mut(),
        CLSCTX_ALL,
        &IID_IMM_DEVICE_ENUMERATOR,
        &mut enumerator,
    );
    if hr < 0 || enumerator.is_null() {
        return;
    }

    let enum_vtbl = *(enumerator as *const *const *const c_void);
    let release_enum: ReleaseFn = std::mem::transmute(*enum_vtbl.add(2));
    let enum_endpoints: EnumAudioEndpointsFn = std::mem::transmute(*enum_vtbl.add(3));

    let mut collection: *mut c_void = std::ptr::null_mut();
    let hr_col = enum_endpoints(enumerator, E_CAPTURE, DEVICE_STATE_ACTIVE, &mut collection);
    let _ = release_enum(enumerator);
    if hr_col < 0 || collection.is_null() {
        return;
    }

    let col_vtbl = *(collection as *const *const *const c_void);
    let release_col: ReleaseFn = std::mem::transmute(*col_vtbl.add(2));
    let get_count: CollectionGetCountFn = std::mem::transmute(*col_vtbl.add(3));
    let get_item: CollectionItemFn = std::mem::transmute(*col_vtbl.add(4));

    let mut dev_count: u32 = 0;
    if get_count(collection, &mut dev_count) >= 0 {
        for idx in 0..dev_count.min(32) {
            let mut device: *mut c_void = std::ptr::null_mut();
            if get_item(collection, idx, &mut device) < 0 || device.is_null() {
                continue;
            }
            let dev_vtbl = *(device as *const *const *const c_void);
            let release_dev: ReleaseFn = std::mem::transmute(*dev_vtbl.add(2));
            let activate: ActivateFn = std::mem::transmute(*dev_vtbl.add(3));

            let mut mgr: *mut c_void = std::ptr::null_mut();
            let hr_act = activate(
                device,
                &IID_IAUDIO_SESSION_MANAGER2,
                CLSCTX_ALL,
                std::ptr::null_mut(),
                &mut mgr,
            );
            let _ = release_dev(device);
            if hr_act >= 0 && !mgr.is_null() {
                let mgr_vtbl = *(mgr as *const *const *const c_void);
                let release_mgr: ReleaseFn = std::mem::transmute(*mgr_vtbl.add(2));
                f(mgr, mgr_vtbl);
                let _ = release_mgr(mgr);
            }
        }
    }

    let _ = release_col(collection);
}

#[cfg(target_os = "windows")]
unsafe fn query_process_image_path_status(pid: u32) -> ProcessLookupResult {
    if pid == 0 {
        return ProcessLookupResult::NotFound;
    }
    type OpenProcessFn = unsafe extern "system" fn(u32, i32, u32) -> *mut c_void;
    type QueryFullProcessImageNameWFn =
        unsafe extern "system" fn(*mut c_void, u32, *mut u16, *mut u32) -> i32;
    type CloseHandleFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type GetLastErrorFn = unsafe extern "system" fn() -> u32;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const ERROR_ACCESS_DENIED: u32 = 5;

    let Ok(kernel32) = GetModuleHandleW(w!("kernel32.dll")) else {
        return ProcessLookupResult::NotFound;
    };
    let Some(open_ptr) = GetProcAddress(kernel32, s!("OpenProcess")) else {
        return ProcessLookupResult::NotFound;
    };
    let Some(query_ptr) = GetProcAddress(kernel32, s!("QueryFullProcessImageNameW")) else {
        return ProcessLookupResult::NotFound;
    };
    let Some(close_ptr) = GetProcAddress(kernel32, s!("CloseHandle")) else {
        return ProcessLookupResult::NotFound;
    };
    let Some(last_err_ptr) = GetProcAddress(kernel32, s!("GetLastError")) else {
        return ProcessLookupResult::NotFound;
    };

    let open_process: OpenProcessFn = std::mem::transmute(open_ptr);
    let query_name: QueryFullProcessImageNameWFn = std::mem::transmute(query_ptr);
    let close_handle: CloseHandleFn = std::mem::transmute(close_ptr);
    let get_last_error: GetLastErrorFn = std::mem::transmute(last_err_ptr);

    let handle = open_process(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if handle.is_null() {
        return if get_last_error() == ERROR_ACCESS_DENIED {
            ProcessLookupResult::AccessDenied
        } else {
            ProcessLookupResult::NotFound
        };
    }

    let mut buf = [0u16; 512];
    let mut len = buf.len() as u32;
    let ok = query_name(handle, 0, buf.as_mut_ptr(), &mut len) != 0;
    let err = if ok { 0 } else { get_last_error() };
    let _ = close_handle(handle);
    if !ok || len == 0 {
        return if err == ERROR_ACCESS_DENIED {
            ProcessLookupResult::AccessDenied
        } else {
            ProcessLookupResult::NotFound
        };
    }
    let slice_len = (len as usize).min(buf.len());
    ProcessLookupResult::Found(String::from_utf16_lossy(&buf[..slice_len]))
}

#[cfg(target_os = "windows")]
unsafe fn query_process_exe_name(pid: u32) -> Option<String> {
    match query_process_image_path_status(pid) {
        ProcessLookupResult::Found(path) => Some(format_consent_store_app_name(&path)),
        ProcessLookupResult::AccessDenied | ProcessLookupResult::NotFound => None,
    }
}

/// Real-time WASAPI `IAudioSessionManager2` capture session scan across ALL active `eCapture`
/// endpoints (`EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)`).
#[cfg(target_os = "windows")]
fn query_wasapi_active_capture_apps() -> Vec<String> {
    type QueryInterfaceFn =
        unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32;
    type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> u32;
    type GetSessionEnumeratorFn = unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32;
    type GetCountFn = unsafe extern "system" fn(*mut c_void, *mut i32) -> i32;
    type GetSessionFn = unsafe extern "system" fn(*mut c_void, i32, *mut *mut c_void) -> i32;
    type GetStateFn = unsafe extern "system" fn(*mut c_void, *mut u32) -> i32;
    type GetProcessIdFn = unsafe extern "system" fn(*mut c_void, *mut u32) -> i32;
    type IsSystemSoundsFn = unsafe extern "system" fn(*mut c_void) -> i32;

    const AUDIO_SESSION_STATE_ACTIVE: u32 = 1;
    let mut apps = Vec::new();
    let self_pid = std::process::id();

    // SAFETY: Uses documented COM vtable slots from `mmdeviceapi.h` & `audiopolicy.h` on
    // `IMMDeviceEnumerator` (slot 3), `IMMDeviceCollection` (slots 3, 4), `IMMDevice` (slot 3),
    // `IAudioSessionManager2` (slot 5), `IAudioSessionEnumerator` (slots 3, 4),
    // `IAudioSessionControl` (slot 3), and `IAudioSessionControl2` (slots 14, 15).
    // Every acquired COM pointer is released before return.
    unsafe {
        for_each_active_capture_session_manager(|mgr, vtbl| {
            let get_enum: GetSessionEnumeratorFn = std::mem::transmute(*vtbl.add(5));
            let mut sess_enum: *mut c_void = std::ptr::null_mut();
            if get_enum(mgr, &mut sess_enum) < 0 || sess_enum.is_null() {
                return;
            }
            let enum_vtbl = *(sess_enum as *const *const *const c_void);
            let release_enum: ReleaseFn = std::mem::transmute(*enum_vtbl.add(2));
            let get_count: GetCountFn = std::mem::transmute(*enum_vtbl.add(3));
            let get_session: GetSessionFn = std::mem::transmute(*enum_vtbl.add(4));

            let mut count: i32 = 0;
            if get_count(sess_enum, &mut count) >= 0 && count > 0 {
                for i in 0..count.min(64) {
                    let mut ctrl: *mut c_void = std::ptr::null_mut();
                    if get_session(sess_enum, i, &mut ctrl) < 0 || ctrl.is_null() {
                        continue;
                    }
                    let ctrl_vtbl = *(ctrl as *const *const *const c_void);
                    let qi: QueryInterfaceFn = std::mem::transmute(*ctrl_vtbl.add(0));
                    let release_ctrl: ReleaseFn = std::mem::transmute(*ctrl_vtbl.add(2));
                    let get_state: GetStateFn = std::mem::transmute(*ctrl_vtbl.add(3));

                    let mut state: u32 = 0;
                    if get_state(ctrl, &mut state) >= 0 && state == AUDIO_SESSION_STATE_ACTIVE {
                        let mut ctrl2: *mut c_void = std::ptr::null_mut();
                        let mut app_name: Option<String> = None;
                        let mut is_system = false;
                        if qi(ctrl, &IID_IAUDIO_SESSION_CONTROL2, &mut ctrl2) >= 0
                            && !ctrl2.is_null()
                        {
                            let ctrl2_vtbl = *(ctrl2 as *const *const *const c_void);
                            let release_ctrl2: ReleaseFn = std::mem::transmute(*ctrl2_vtbl.add(2));
                            let get_pid: GetProcessIdFn = std::mem::transmute(*ctrl2_vtbl.add(14));
                            let is_sys: IsSystemSoundsFn = std::mem::transmute(*ctrl2_vtbl.add(15));
                            if is_sys(ctrl2) == 0 {
                                is_system = true;
                            } else {
                                let mut pid: u32 = 0;
                                if get_pid(ctrl2, &mut pid) >= 0 && pid > 0 && pid != self_pid {
                                    let lookup = query_process_image_path_status(pid);
                                    app_name = resolve_wasapi_capture_app_label(lookup);
                                }
                            }
                            let _ = release_ctrl2(ctrl2);
                        }
                        if !is_system {
                            if let Some(resolved_name) = app_name {
                                push_unique_app_case_insensitive(&mut apps, resolved_name);
                            }
                        }
                    }
                    let _ = release_ctrl(ctrl);
                }
            }
            let _ = release_enum(sess_enum);
        });
    }
    apps
}

#[cfg(not(target_os = "windows"))]
fn query_wasapi_active_capture_apps() -> Vec<String> {
    Vec::new()
}

pub fn sample_privacy_state() -> PrivacyStateSnapshot {
    let mut running_exes_cache: Option<Option<HashSet<String>>> = None;

    let mut mic_apps = query_active_consent_apps("microphone", &mut running_exes_cache);
    for app in query_wasapi_active_capture_apps() {
        push_unique_app_case_insensitive(&mut mic_apps, app);
    }
    mic_apps.sort();

    let consent_camera_apps = query_active_consent_apps("webcam", &mut running_exes_cache);
    let mf_streams = camera_stream_tracker().snapshot_map();
    let camera_apps = aggregate_camera_streams(&mf_streams, consent_camera_apps);

    PrivacyStateSnapshot {
        mic_active: !mic_apps.is_empty(),
        camera_active: !camera_apps.is_empty(),
        mic_apps,
        camera_apps,
    }
}

pub fn get_privacy_state_snapshot() -> PrivacyStateSnapshot {
    let snap = sample_privacy_state();
    if let Ok(mut guard) = latest_privacy_lock().write() {
        *guard = snap.clone();
    }
    snap
}

pub fn spawn_privacy_monitor(app: AppHandle, shutdown: CancellationToken) {
    let _ = std::thread::Builder::new()
        .name("privacy-monitor".to_owned())
        .spawn(move || {
            let tracker = Arc::clone(camera_stream_tracker());
            #[cfg(target_os = "windows")]
            let _mf_guard = start_mf_camera_monitors(Arc::clone(&tracker));

            let initial = get_privacy_state_snapshot();
            let _ = app.emit(EVENT_PRIVACY_STATE, &initial);
            let mut last = initial;

            while !shutdown.is_cancelled() {
                tracker.wait_for_change_or_timeout(Duration::from_millis(300));
                if shutdown.is_cancelled() {
                    break;
                }
                let next = sample_privacy_state();
                if next != last {
                    if let Ok(mut guard) = latest_privacy_lock().write() {
                        *guard = next.clone();
                    }
                    let _ = app.emit(EVENT_PRIVACY_STATE, &next);
                    last = next;
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capability_session_active_logic_matches_windows_consent_store_contract() {
        assert!(is_capability_session_active(133_500_000_000_000_000, 0));
        assert!(is_capability_session_active(
            133_500_000_002_000_000,
            133_500_000_001_000_000
        ));
        assert!(!is_capability_session_active(
            133_500_000_000_000_000,
            133_500_000_000_000_000
        ));
        assert!(!is_capability_session_active(
            133_500_000_000_000_000,
            133_500_000_001_000_000
        ));
        assert!(!is_capability_session_active(0, 0));
        assert!(!is_capability_session_active(0, 12345));
    }

    #[test]
    fn format_consent_store_app_name_cleans_win32_paths_and_uwp_packages() {
        assert_eq!(
            format_consent_store_app_name("C:#Program Files#Google#Chrome#Application#chrome.exe"),
            "Chrome"
        );
        assert_eq!(
            format_consent_store_app_name(
                "C:#Users#Tinh#AppData#Local#Discord#app-1.0.9163#Discord.exe"
            ),
            "Discord"
        );
        assert_eq!(
            format_consent_store_app_name("Microsoft.WindowsCamera_8wekyb3d8bbwe"),
            "Windows Camera"
        );
        assert_eq!(
            format_consent_store_app_name("C:#Users#dev#AppData#Local#Zoom#bin#Zoom.exe"),
            "Zoom"
        );
        assert_eq!(
            format_consent_store_app_name("C:#Apps#myRecorder.exe"),
            "MyRecorder"
        );
    }

    #[test]
    fn non_packaged_stale_process_guard_filters_dead_apps() {
        assert_eq!(
            extract_non_packaged_exe_name(
                "C:#Users#Tinh#AppData#Local#Discord#app-1.0.9163#Discord.exe"
            ),
            Some("discord.exe".to_owned())
        );
        assert_eq!(
            extract_non_packaged_exe_name("Microsoft.WindowsCamera_8wekyb3d8bbwe"),
            None
        );

        let mut running = HashSet::new();
        running.insert("discord.exe".to_owned());
        running.insert("chrome.exe".to_owned());

        assert!(is_non_packaged_entry_alive(
            "C:#Users#Tinh#AppData#Local#Discord#app-1.0.9163#Discord.exe",
            &running
        ));
        assert!(!is_non_packaged_entry_alive(
            "C:#Program Files#obs-studio#bin#64bit#obs64.exe",
            &running
        ));
        assert!(is_non_packaged_entry_alive(
            "Microsoft.WindowsCamera_8wekyb3d8bbwe",
            &running
        ));
    }

    #[test]
    fn non_packaged_guard_fails_open_when_process_set_empty() {
        let empty = HashSet::new();
        assert!(is_non_packaged_entry_alive(
            "C:#Users#Tinh#AppData#Local#Discord#app-1.0.9163#Discord.exe",
            &empty
        ));
    }

    #[test]
    fn aggregate_camera_streams_merges_multi_camera_reports_and_clears_immediately() {
        let mut streams: HashMap<String, Vec<String>> = HashMap::new();
        // Idle / non-streaming -> empty
        assert!(aggregate_camera_streams(&streams, Vec::new()).is_empty());

        // Multi-camera streaming with duplicate app names -> deduplicated & sorted
        streams.insert(
            "\\\\?\\usb#vid_01#cam1".to_owned(),
            vec!["Edge".to_owned(), "Discord".to_owned()],
        );
        streams.insert(
            "\\\\?\\usb#vid_02#cam2".to_owned(),
            vec!["discord".to_owned(), "OBS Studio".to_owned()],
        );
        assert_eq!(
            aggregate_camera_streams(&streams, vec!["Edge".to_owned()]),
            vec!["Discord", "Edge", "OBS Studio"]
        );

        // Camera stops streaming -> immediately cleared
        streams.clear();
        assert!(aggregate_camera_streams(&streams, Vec::new()).is_empty());
    }

    #[test]
    fn ignored_background_capture_exe_filters_system_drivers_and_allows_user_apps() {
        for ignored in [
            "svchost.exe",
            "audiodg.exe",
            "C:\\Windows\\System32\\RtkAudUService64.exe",
            "C:#Program Files#NVIDIA Corporation#NvContainer#nvcontainer.exe",
            "NVIDIA Share.exe",
            "GameBar.exe",
            "glassisland-music.exe",
            "NahimicSvc64.exe",
            "WavesSysSvc64.exe",
        ] {
            assert!(
                is_ignored_background_capture_exe(ignored),
                "expected '{ignored}' to be ignored"
            );
        }

        for allowed in [
            "Discord.exe",
            "chrome.exe",
            "msedge.exe",
            "Zoom.exe",
            "obs64.exe",
            "Teams.exe",
            "SoundRec.exe",
        ] {
            assert!(
                !is_ignored_background_capture_exe(allowed),
                "expected '{allowed}' to be allowed"
            );
        }
    }

    #[test]
    fn resolve_wasapi_capture_app_label_keeps_elevated_and_filters_ignored_or_exited() {
        assert_eq!(
            resolve_wasapi_capture_app_label(ProcessLookupResult::Found(
                "C:\\Users\\Tinh\\AppData\\Local\\Discord\\app-1.0.9163\\Discord.exe".to_owned()
            )),
            Some("Discord".to_owned())
        );
        assert_eq!(
            resolve_wasapi_capture_app_label(ProcessLookupResult::Found(
                "C:\\Windows\\System32\\RtkAudUService64.exe".to_owned()
            )),
            None
        );
        // Elevated process (ERROR_ACCESS_DENIED) is preserved as active microphone!
        assert_eq!(
            resolve_wasapi_capture_app_label(ProcessLookupResult::AccessDenied),
            Some("Microphone".to_owned())
        );
        // Exited process (NotFound) is skipped cleanly
        assert_eq!(
            resolve_wasapi_capture_app_label(ProcessLookupResult::NotFound),
            None
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn query_running_process_exes_detects_current_process() {
        #[cfg(target_arch = "x86_64")]
        assert_eq!(std::mem::size_of::<PROCESSENTRY32W>(), 568);

        let running = query_running_process_exes().expect("ToolHelp snapshot should succeed");
        assert!(!running.is_empty());

        let current_exe = std::env::current_exe()
            .expect("current_exe should resolve")
            .file_name()
            .expect("current_exe should have file name")
            .to_string_lossy()
            .to_ascii_lowercase();
        assert!(
            running.contains(&current_exe),
            "expected current test exe '{current_exe}' in running process snapshot"
        );
    }
}
