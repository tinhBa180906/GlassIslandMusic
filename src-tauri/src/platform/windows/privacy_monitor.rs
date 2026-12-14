//! Native Windows 10/11 Mic & Camera Privacy Monitor + 1-Click Global Mic Mute (`FEAT-3.8.0`).
//! - Detects active camera & microphone sessions from Windows ConsentStore registry keys
//!   (both packaged UWP apps and `NonPackaged\*` Win32 desktop apps).
//! - Controls default capture endpoint mute state (`eCapture` / `eConsole` + `eCommunications`)
//!   via Core Audio `IAudioEndpointVolume` with zero third-party crates.

use std::ffi::c_void;
use std::sync::{OnceLock, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;
#[cfg(target_os = "windows")]
use windows::core::{s, w, GUID};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};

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
/// `LastUsedTimeStart > 0` and `LastUsedTimeStop == 0`.
pub fn is_capability_session_active(last_used_start: u64, last_used_stop: u64) -> bool {
    last_used_start > 0 && last_used_stop == 0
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

#[cfg(target_os = "windows")]
const HKEY_CURRENT_USER: isize = -2147483647; // 0x80000001u32 as isize
#[cfg(target_os = "windows")]
const KEY_READ: u32 = 0x20019;
#[cfg(target_os = "windows")]
const REG_QWORD: u32 = 11;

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
    let mut size: u32 = 8;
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
        0
    }
}

#[cfg(target_os = "windows")]
unsafe fn scan_consent_key_children(
    reg: &AdvapiReg,
    parent_hkey: isize,
    recurse_non_packaged: bool,
    out_apps: &mut Vec<String>,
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
        if status != 0 {
            break;
        }
        index = index.saturating_add(1);
        let subkey_name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
        let mut sub_wide: Vec<u16> = name_buf[..name_len as usize].to_vec();
        sub_wide.push(0);

        let mut child_hkey: isize = 0;
        if (reg.open_key)(parent_hkey, sub_wide.as_ptr(), 0, KEY_READ, &mut child_hkey) != 0
            || child_hkey == 0
        {
            continue;
        }

        if recurse_non_packaged && subkey_name.eq_ignore_ascii_case("NonPackaged") {
            scan_consent_key_children(reg, child_hkey, false, out_apps);
        } else {
            let start = read_reg_qword(reg, child_hkey, "LastUsedTimeStart");
            let stop = read_reg_qword(reg, child_hkey, "LastUsedTimeStop");
            if is_capability_session_active(start, stop) {
                let friendly = format_consent_store_app_name(&subkey_name);
                if !out_apps.iter().any(|existing| existing == &friendly) {
                    out_apps.push(friendly);
                }
            }
        }
        let _ = (reg.close_key)(child_hkey);
    }
}

#[cfg(target_os = "windows")]
fn query_active_consent_apps(capability: &str) -> Vec<String> {
    let subkey = format!(
        "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\{capability}"
    );
    let wide_subkey: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let mut apps = Vec::new();

    // SAFETY: Dynamically resolves documented `advapi32.dll` registry functions; all opened
    // `HKEY` handles are strictly closed before returning and all string buffers are null-terminated.
    unsafe {
        let Some(reg) = load_advapi_reg() else {
            return apps;
        };
        let mut root_hkey: isize = 0;
        if (reg.open_key)(
            HKEY_CURRENT_USER,
            wide_subkey.as_ptr(),
            0,
            KEY_READ,
            &mut root_hkey,
        ) == 0
            && root_hkey != 0
        {
            scan_consent_key_children(&reg, root_hkey, true, &mut apps);
            let _ = (reg.close_key)(root_hkey);
        }
    }
    apps.sort();
    apps
}

#[cfg(not(target_os = "windows"))]
fn query_active_consent_apps(_capability: &str) -> Vec<String> {
    Vec::new()
}

#[cfg(target_os = "windows")]
const CLSID_MM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xbcde0395_e52f_467c_8e3d_c4579291692e);
#[cfg(target_os = "windows")]
const IID_IMM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xa95664d2_9614_4f35_a746_de8db63617e6);
#[cfg(target_os = "windows")]
const IID_IAUDIO_ENDPOINT_VOLUME: GUID = GUID::from_u128(0x5cdf2c82_841e_4546_9722_0cf74078229a);

#[cfg(target_os = "windows")]
unsafe fn with_capture_endpoint_volume<T, F>(role: u32, f: F) -> Option<T>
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

    let mut endpoint: *mut c_void = std::ptr::null_mut();
    let hr_act = activate(
        device,
        &IID_IAUDIO_ENDPOINT_VOLUME,
        CLSCTX_ALL,
        std::ptr::null_mut(),
        &mut endpoint,
    );
    let _ = release_dev(device);
    if hr_act < 0 || endpoint.is_null() {
        return None;
    }

    let ep_vtbl = *(endpoint as *const *const *const c_void);
    let release_ep: ReleaseFn = std::mem::transmute(*ep_vtbl.add(2));
    let res = f(endpoint, ep_vtbl);
    let _ = release_ep(endpoint);
    res
}

#[cfg(target_os = "windows")]
pub fn query_system_mic_mute() -> (bool, bool) {
    type GetMuteFn = unsafe extern "system" fn(*mut c_void, *mut i32) -> i32;

    // SAFETY: `IAudioEndpointVolume` vtable slot 15 is `GetMute(BOOL*)` per `endpointvolume.h`.
    unsafe {
        for role in [0u32, 2u32] {
            if let Some(muted) = with_capture_endpoint_volume(role, |ep, vtbl| {
                let get_mute: GetMuteFn = std::mem::transmute(*vtbl.add(15));
                let mut mute_val: i32 = 0;
                if get_mute(ep, &mut mute_val) >= 0 {
                    Some(mute_val != 0)
                } else {
                    None
                }
            }) {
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
            if with_capture_endpoint_volume(role, |ep, vtbl| {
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
    let mic_apps = query_active_consent_apps("microphone");
    let camera_apps = query_active_consent_apps("webcam");
    let (mic_supported, mic_muted) = query_system_mic_mute();
    PrivacyStateSnapshot {
        mic_active: !mic_apps.is_empty(),
        camera_active: !camera_apps.is_empty(),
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
                std::thread::sleep(Duration::from_millis(900));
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
        // Stopped session: LastUsedTimeStop >= LastUsedTimeStart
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
        assert_eq!(format_consent_store_app_name("Discord.exe"), "Discord");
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
}
