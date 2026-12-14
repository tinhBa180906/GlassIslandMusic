//! Native Windows 10/11 Mic & Camera Privacy Monitor + 1-Click Global Mic Mute (`FEAT-3.8.0` / `HOTFIX-3.8.1`).
//! - Scans BOTH `HKCU` and `HKLM` Windows ConsentStore registry keys (`microphone` & `webcam`,
//!   including packaged UWP apps and `NonPackaged\*` Win32 desktop apps).
//! - Augments microphone detection with a live WASAPI `IAudioSessionManager2` (`eCapture` on
//!   `eConsole` & `eCommunications`) active capture session scan for zero false negatives.
//! - Controls default capture endpoint mute state (`eCapture`) via Core Audio `IAudioEndpointVolume`.

use std::collections::HashSet;
use std::ffi::c_void;
use std::sync::{OnceLock, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;
#[cfg(target_os = "windows")]
use windows::core::{s, w, GUID, PCWSTR};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::CloseHandle;
#[cfg(target_os = "windows")]
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};
#[cfg(target_os = "windows")]
use windows::Win32::System::Services::{
    CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceStatus, SC_MANAGER_CONNECT,
    SERVICE_QUERY_STATUS, SERVICE_RUNNING, SERVICE_STATUS,
};

pub const EVENT_PRIVACY_STATE: &str = "privacy:state";
const EVENT_NOTCH_HUD: &str = "notch:hud-event";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyStateSnapshot {
    pub mic_active: bool,
    pub camera_active: bool,
    pub mic_muted: bool,
    pub mic_supported: bool,
    pub mic_apps: Vec<String>,
    pub camera_apps: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
struct MicMuteHudPayload {
    kind: String,
    title: String,
    detail: String,
    muted: bool,
    active: bool,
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

/// Pure helper: merges ConsentStore webcam detections with the read-only Windows Camera
/// Frame Server (`FrameServer`) service status fallback so the green camera indicator still
/// activates when Windows ConsentStore logging is stale or disabled.
pub fn combine_camera_sources(
    consent_apps: Vec<String>,
    frameserver_running: bool,
) -> (bool, Vec<String>) {
    if !consent_apps.is_empty() {
        return (true, consent_apps);
    }
    if frameserver_running {
        return (true, vec!["Camera Active".to_owned()]);
    }
    (false, Vec::new())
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

/// Read-only Windows Camera Frame Server (`FrameServer`) service status probe.
/// Never opens any camera device handle (`CreateFileW` is never used, so the hardware LED
/// never blinks) and requires zero administrator privileges (`SC_MANAGER_CONNECT`).
#[cfg(target_os = "windows")]
pub fn is_windows_camera_frameserver_running() -> bool {
    // SAFETY: Uses documented read-only Win32 Service Control Manager APIs (`OpenSCManagerW`,
    // `OpenServiceW`, `QueryServiceStatus`) and closes every opened `SC_HANDLE` on all paths.
    unsafe {
        let Ok(scm) = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT) else {
            return false;
        };
        let mut is_running = false;
        if let Ok(service) = OpenServiceW(scm, w!("FrameServer"), SERVICE_QUERY_STATUS) {
            let mut status = SERVICE_STATUS::default();
            if QueryServiceStatus(service, &mut status).is_ok() {
                is_running = status.dwCurrentState == SERVICE_RUNNING;
            }
            let _ = CloseServiceHandle(service);
        }
        let _ = CloseServiceHandle(scm);
        is_running
    }
}

#[cfg(not(target_os = "windows"))]
pub fn is_windows_camera_frameserver_running() -> bool {
    false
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
                } else {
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
        for raw_key in non_packaged_raw {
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

#[cfg(target_os = "windows")]
const CLSID_MM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xbcde0395_e52f_467c_8e3d_c4579291692e);
#[cfg(target_os = "windows")]
const IID_IMM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xa95664d2_9614_4f35_a746_de8db63617e6);
#[cfg(target_os = "windows")]
const IID_IAUDIO_ENDPOINT_VOLUME: GUID = GUID::from_u128(0x5cdf2c82_841e_4546_9722_0cf74078229a);
#[cfg(target_os = "windows")]
const IID_IAUDIO_SESSION_MANAGER2: GUID = GUID::from_u128(0x77aa99a0_1bd6_484f_8bc7_2c654c9a9b6f);
#[cfg(target_os = "windows")]
const IID_IAUDIO_SESSION_CONTROL2: GUID = GUID::from_u128(0xbfb7ff88_7239_4fc9_8fa2_07c950be9c6d);

#[cfg(target_os = "windows")]
unsafe fn with_capture_endpoint_interface<T, F>(role: u32, iid: &GUID, f: F) -> Option<T>
where
    F: FnOnce(*mut c_void, *const *const c_void) -> Option<T>,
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
    type GetDefaultEndpointFn =
        unsafe extern "system" fn(*mut c_void, u32, u32, *mut *mut c_void) -> i32;
    type ActivateFn = unsafe extern "system" fn(
        *mut c_void,
        *const GUID,
        u32,
        *mut c_void,
        *mut *mut c_void,
    ) -> i32;

    const COINIT_MULTITHREADED: u32 = 0x0;
    const CLSCTX_ALL: u32 = 0x17;
    const E_CAPTURE: u32 = 1;

    let ole32 = GetModuleHandleW(w!("ole32.dll"))
        .or_else(|_| LoadLibraryW(w!("ole32.dll")))
        .ok()?;
    let co_init: CoInitializeExFn =
        std::mem::transmute(GetProcAddress(ole32, s!("CoInitializeEx"))?);
    let co_create: CoCreateInstanceFn =
        std::mem::transmute(GetProcAddress(ole32, s!("CoCreateInstance"))?);
    let _ = co_init(std::ptr::null_mut(), COINIT_MULTITHREADED);

    let mut enumerator: *mut c_void = std::ptr::null_mut();
    let hr = co_create(
        &CLSID_MM_DEVICE_ENUMERATOR,
        std::ptr::null_mut(),
        CLSCTX_ALL,
        &IID_IMM_DEVICE_ENUMERATOR,
        &mut enumerator,
    );
    if hr < 0 || enumerator.is_null() {
        return None;
    }

    let enum_vtbl = *(enumerator as *const *const *const c_void);
    let release_enum: ReleaseFn = std::mem::transmute(*enum_vtbl.add(2));
    let get_default: GetDefaultEndpointFn = std::mem::transmute(*enum_vtbl.add(4));

    let mut device: *mut c_void = std::ptr::null_mut();
    let hr_dev = get_default(enumerator, E_CAPTURE, role, &mut device);
    let _ = release_enum(enumerator);
    if hr_dev < 0 || device.is_null() {
        return None;
    }

    let dev_vtbl = *(device as *const *const *const c_void);
    let release_dev: ReleaseFn = std::mem::transmute(*dev_vtbl.add(2));
    let activate: ActivateFn = std::mem::transmute(*dev_vtbl.add(3));

    let mut iface: *mut c_void = std::ptr::null_mut();
    let hr_act = activate(device, iid, CLSCTX_ALL, std::ptr::null_mut(), &mut iface);
    let _ = release_dev(device);
    if hr_act < 0 || iface.is_null() {
        return None;
    }

    let iface_vtbl = *(iface as *const *const *const c_void);
    let release_iface: ReleaseFn = std::mem::transmute(*iface_vtbl.add(2));
    let res = f(iface, iface_vtbl);
    let _ = release_iface(iface);
    res
}

#[cfg(target_os = "windows")]
unsafe fn query_process_exe_name(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    type OpenProcessFn = unsafe extern "system" fn(u32, i32, u32) -> *mut c_void;
    type QueryFullProcessImageNameWFn =
        unsafe extern "system" fn(*mut c_void, u32, *mut u16, *mut u32) -> i32;
    type CloseHandleFn = unsafe extern "system" fn(*mut c_void) -> i32;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

    let kernel32 = GetModuleHandleW(w!("kernel32.dll")).ok()?;
    let open_process: OpenProcessFn =
        std::mem::transmute(GetProcAddress(kernel32, s!("OpenProcess"))?);
    let query_name: QueryFullProcessImageNameWFn =
        std::mem::transmute(GetProcAddress(kernel32, s!("QueryFullProcessImageNameW"))?);
    let close_handle: CloseHandleFn =
        std::mem::transmute(GetProcAddress(kernel32, s!("CloseHandle"))?);

    let handle = open_process(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if handle.is_null() {
        return None;
    }
    let mut buf = [0u16; 512];
    let mut len = buf.len() as u32;
    let ok = query_name(handle, 0, buf.as_mut_ptr(), &mut len) != 0;
    let _ = close_handle(handle);
    if !ok || len == 0 {
        return None;
    }
    let slice_len = (len as usize).min(buf.len());
    let path = String::from_utf16_lossy(&buf[..slice_len]);
    Some(format_consent_store_app_name(&path))
}

/// Secondary WASAPI `IAudioSessionManager2` capture session scan (`eCapture` on `eConsole` &
/// `eCommunications`) so active VoIP/recording apps (Discord, OBS, Chrome) are always detected
/// even when Windows ConsentStore registry updates lag.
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

    // SAFETY: Uses documented COM vtable slots from `audiopolicy.h` on `IAudioSessionManager2`
    // (slot 5), `IAudioSessionEnumerator` (slots 3, 4), `IAudioSessionControl` (slot 3), and
    // `IAudioSessionControl2` (slots 14, 15). Every acquired COM pointer is released before return.
    unsafe {
        for role in [0u32, 2u32] {
            let _ =
                with_capture_endpoint_interface(role, &IID_IAUDIO_SESSION_MANAGER2, |mgr, vtbl| {
                    let get_enum: GetSessionEnumeratorFn = std::mem::transmute(*vtbl.add(5));
                    let mut sess_enum: *mut c_void = std::ptr::null_mut();
                    if get_enum(mgr, &mut sess_enum) < 0 || sess_enum.is_null() {
                        return None;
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
                            if get_state(ctrl, &mut state) >= 0
                                && state == AUDIO_SESSION_STATE_ACTIVE
                            {
                                let mut ctrl2: *mut c_void = std::ptr::null_mut();
                                let mut app_name: Option<String> = None;
                                let mut is_system = false;
                                if qi(ctrl, &IID_IAUDIO_SESSION_CONTROL2, &mut ctrl2) >= 0
                                    && !ctrl2.is_null()
                                {
                                    let ctrl2_vtbl = *(ctrl2 as *const *const *const c_void);
                                    let release_ctrl2: ReleaseFn =
                                        std::mem::transmute(*ctrl2_vtbl.add(2));
                                    let get_pid: GetProcessIdFn =
                                        std::mem::transmute(*ctrl2_vtbl.add(14));
                                    let is_sys: IsSystemSoundsFn =
                                        std::mem::transmute(*ctrl2_vtbl.add(15));
                                    if is_sys(ctrl2) == 0 {
                                        is_system = true;
                                    } else {
                                        let mut pid: u32 = 0;
                                        if get_pid(ctrl2, &mut pid) >= 0 && pid > 0 {
                                            app_name = query_process_exe_name(pid);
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
                    Some(())
                });
        }
    }
    apps
}

#[cfg(not(target_os = "windows"))]
fn query_wasapi_active_capture_apps() -> Vec<String> {
    Vec::new()
}

#[cfg(target_os = "windows")]
pub fn query_system_mic_mute() -> (bool, bool) {
    type GetMuteFn = unsafe extern "system" fn(*mut c_void, *mut i32) -> i32;

    // SAFETY: `IAudioEndpointVolume` vtable slot 15 is `GetMute(BOOL*)` per `endpointvolume.h`.
    unsafe {
        for role in [0u32, 2u32] {
            if let Some(muted) =
                with_capture_endpoint_interface(role, &IID_IAUDIO_ENDPOINT_VOLUME, |ep, vtbl| {
                    let get_mute: GetMuteFn = std::mem::transmute(*vtbl.add(15));
                    let mut mute_val: i32 = 0;
                    if get_mute(ep, &mut mute_val) >= 0 {
                        Some(mute_val != 0)
                    } else {
                        None
                    }
                })
            {
                return (true, muted);
            }
        }
    }
    (false, false)
}

#[cfg(not(target_os = "windows"))]
pub fn query_system_mic_mute() -> (bool, bool) {
    (false, false)
}

#[cfg(target_os = "windows")]
fn apply_system_mic_mute(muted: bool) -> bool {
    type SetMuteFn = unsafe extern "system" fn(*mut c_void, i32, *const GUID) -> i32;
    let flag: i32 = if muted { 1 } else { 0 };
    let mut any_ok = false;

    // SAFETY: `IAudioEndpointVolume` vtable slot 14 is `SetMute(BOOL, LPCGUID)` per `endpointvolume.h`.
    unsafe {
        for role in [0u32, 2u32] {
            if with_capture_endpoint_interface(role, &IID_IAUDIO_ENDPOINT_VOLUME, |ep, vtbl| {
                let set_mute: SetMuteFn = std::mem::transmute(*vtbl.add(14));
                if set_mute(ep, flag, std::ptr::null()) >= 0 {
                    Some(())
                } else {
                    None
                }
            })
            .is_some()
            {
                any_ok = true;
            }
        }
    }
    any_ok
}

#[cfg(not(target_os = "windows"))]
fn apply_system_mic_mute(_muted: bool) -> bool {
    false
}

pub fn sample_privacy_state() -> PrivacyStateSnapshot {
    let mut running_exes_cache: Option<Option<HashSet<String>>> = None;
    let mut mic_apps = query_active_consent_apps("microphone", &mut running_exes_cache);
    let wasapi_mic_apps = query_wasapi_active_capture_apps();
    for app in wasapi_mic_apps {
        push_unique_app_case_insensitive(&mut mic_apps, app);
    }
    mic_apps.sort();

    let consent_camera_apps = query_active_consent_apps("webcam", &mut running_exes_cache);
    let frameserver_running = if consent_camera_apps.is_empty() {
        is_windows_camera_frameserver_running()
    } else {
        false
    };
    let (camera_active, camera_apps) =
        combine_camera_sources(consent_camera_apps, frameserver_running);
    let (mic_supported, mic_muted) = query_system_mic_mute();
    PrivacyStateSnapshot {
        mic_active: !mic_apps.is_empty(),
        camera_active,
        mic_muted,
        mic_supported,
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

pub fn set_system_mic_mute(app: &AppHandle, muted: bool) -> PrivacyStateSnapshot {
    let _ = apply_system_mic_mute(muted);
    let snap = get_privacy_state_snapshot();
    let _ = app.emit(EVENT_PRIVACY_STATE, &snap);
    if snap.mic_supported {
        let _ = app.emit(
            EVENT_NOTCH_HUD,
            MicMuteHudPayload {
                kind: "mic_mute".to_owned(),
                title: if snap.mic_muted {
                    "Mic Muted".to_owned()
                } else {
                    "Mic Live".to_owned()
                },
                detail: if snap.mic_muted {
                    "Muted".to_owned()
                } else {
                    "Active".to_owned()
                },
                muted: snap.mic_muted,
                active: !snap.mic_muted,
            },
        );
    }
    snap
}

pub fn toggle_system_mic_mute(app: &AppHandle) -> PrivacyStateSnapshot {
    let (_, currently_muted) = query_system_mic_mute();
    set_system_mic_mute(app, !currently_muted)
}

pub fn spawn_privacy_monitor(app: AppHandle, shutdown: CancellationToken) {
    let _ = std::thread::Builder::new()
        .name("privacy-monitor".to_owned())
        .spawn(move || {
            let initial = get_privacy_state_snapshot();
            let _ = app.emit(EVENT_PRIVACY_STATE, &initial);
            let mut last = initial;

            while !shutdown.is_cancelled() {
                std::thread::sleep(Duration::from_millis(300));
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
        // Active session: LastUsedTimeStart > 0 and LastUsedTimeStop == 0
        assert!(is_capability_session_active(133_500_000_000_000_000, 0));
        // Active session where LastUsedTimeStart updated before LastUsedTimeStop reset to 0
        assert!(is_capability_session_active(
            133_500_000_002_000_000,
            133_500_000_001_000_000
        ));
        // Stopped session: LastUsedTimeStop >= LastUsedTimeStart
        assert!(!is_capability_session_active(
            133_500_000_000_000_000,
            133_500_000_000_000_000
        ));
        assert!(!is_capability_session_active(
            133_500_000_000_000_000,
            133_500_000_001_000_000
        ));
        // Unused capability: start == 0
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

        // Running Discord entry stays active
        assert!(is_non_packaged_entry_alive(
            "C:#Users#Tinh#AppData#Local#Discord#app-1.0.9163#Discord.exe",
            &running
        ));
        // Crashed/exited OBS entry with stale LastUsedTimeStop == 0 is filtered out
        assert!(!is_non_packaged_entry_alive(
            "C:#Program Files#obs-studio#bin#64bit#obs64.exe",
            &running
        ));
        // Non-exe entries pass through safely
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
    fn combine_camera_sources_activates_when_frameserver_running_and_consent_store_empty() {
        let (active, apps) = combine_camera_sources(Vec::new(), true);
        assert!(active);
        assert_eq!(apps, vec!["Camera Active".to_owned()]);

        let (active_off, apps_off) = combine_camera_sources(Vec::new(), false);
        assert!(!active_off);
        assert!(apps_off.is_empty());

        let (active_consent, apps_consent) =
            combine_camera_sources(vec!["Discord".to_owned()], false);
        assert!(active_consent);
        assert_eq!(apps_consent, vec!["Discord".to_owned()]);

        let (active_both, apps_both) =
            combine_camera_sources(vec!["Windows Camera".to_owned()], true);
        assert!(active_both);
        assert_eq!(apps_both, vec!["Windows Camera".to_owned()]);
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
