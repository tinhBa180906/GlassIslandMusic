//! Lightweight OS-wide Windows Action Monitor emitting contextual `notch:hud-event`
//! micro-HUDs for Volume, Brightness, Clipboard Copy, Caps Lock, Num Lock, Charger Plug/Unplug,
//! Airplane Mode, Battery Saver, Audio Output Device Switch, and Network Connection Change.
//! Polls every `120ms` on a single background thread with minimal overhead on idle ticks.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;
use tracing::{debug, warn};

pub const EVENT_NOTCH_HUD: &str = "notch:hud-event";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NotchHudEvent {
    pub kind: String,
    pub title: String,
    pub detail: Option<String>,
    pub value: Option<u8>,
    pub active: Option<bool>,
    pub muted: Option<bool>,
    pub accent_hex: Option<String>,
}

/// Maps Windows `SystemRadioState` DWORD (`1` = Airplane Mode ON, `0` = OFF).
pub fn parse_airplane_radio_state(raw_dword: u32) -> bool {
    raw_dword == 1
}

/// Suppresses redundant `"Network Offline"` HUD toasts within `2500ms` of Airplane Mode turning ON.
pub fn should_suppress_offline_for_airplane(airplane_on: bool, ms_since_airplane_on: u64) -> bool {
    airplane_on && ms_since_airplane_on <= 2_500
}

/// Shortens verbose Windows audio endpoint friendly names such as
/// `"Headphones (Realtek(R) Audio)"` -> `"Headphones"`.
pub fn shorten_audio_device_name(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "Audio Output".to_owned();
    }
    let primary = match trimmed.find('(') {
        Some(idx) if idx > 0 => trimmed[..idx].trim(),
        _ => trimmed,
    };
    let clean = if primary.is_empty() { trimmed } else { primary };
    if clean.chars().count() > 24 {
        let truncated: String = clean.chars().take(23).collect();
        format!("{truncated}…")
    } else {
        clean.to_owned()
    }
}

pub fn spawn_action_hud_monitor(app: AppHandle, cancel: CancellationToken) {
    #[cfg(target_os = "windows")]
    {
        if let Err(err) = std::thread::Builder::new()
            .name("win32-action-hud-monitor".to_owned())
            .spawn(move || {
                run_action_hud_loop(app, cancel);
            })
        {
            warn!(error = %err, "Failed to spawn OS action HUD monitor thread");
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, cancel);
    }
}

#[cfg(target_os = "windows")]
fn run_action_hud_loop(app: AppHandle, cancel: CancellationToken) {
    use std::ffi::c_void;
    use windows::core::{s, w, GUID};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};

    use crate::platform::windows::pc_telemetry::{
        get_battery_telemetry, get_network_telemetry, get_screen_brightness,
    };
    use crate::platform::windows::system_controls::get_system_volume;

    type GetKeyStateFn = unsafe extern "system" fn(i32) -> i16;
    type GetClipSeqFn = unsafe extern "system" fn() -> u32;
    type IsClipFmtFn = unsafe extern "system" fn(u32) -> i32;
    type OpenClipFn = unsafe extern "system" fn(HWND) -> i32;
    type CloseClipFn = unsafe extern "system" fn() -> i32;
    type GetClipDataFn = unsafe extern "system" fn(u32) -> *mut c_void;
    type GlobalLockFn = unsafe extern "system" fn(*mut c_void) -> *const c_void;
    type GlobalUnlockFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type RegGetValueWFn = unsafe extern "system" fn(
        *mut c_void,
        *const u16,
        *const u16,
        u32,
        *mut u32,
        *mut c_void,
        *mut u32,
    ) -> i32;
    type GetSystemPowerStatusFn = unsafe extern "system" fn(*mut SystemPowerStatusRaw) -> i32;

    #[repr(C)]
    #[derive(Default)]
    struct SystemPowerStatusRaw {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }

    #[repr(C)]
    struct PropertyKey {
        fmtid: GUID,
        pid: u32,
    }

    #[repr(C)]
    struct PropVariantRaw {
        vt: u16,
        reserved1: u16,
        reserved2: u16,
        reserved3: u16,
        ptr: *mut u16,
        pad: u64,
    }

    const VK_CAPITAL: i32 = 0x14;
    const VK_NUMLOCK: i32 = 0x90;
    const CF_BITMAP: u32 = 2;
    const CF_DIB: u32 = 8;
    const CF_UNICODETEXT: u32 = 13;
    const CF_HDROP: u32 = 15;
    const HKEY_LOCAL_MACHINE_RAW: usize = 0x8000_0002;
    const RRF_RT_REG_DWORD: u32 = 0x0000_0010;
    const CLSID_MM_DEVICE_ENUMERATOR: GUID =
        GUID::from_u128(0xbcde0395_e52f_467c_8e3d_c4579291692e);
    const IID_IMM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xa95664d2_9614_4f35_a746_de8db63617e6);
    const PKEY_DEVICE_FRIENDLY_NAME: PropertyKey = PropertyKey {
        fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
        pid: 14,
    };
    const VT_LPWSTR: u16 = 31;

    let airplane_subkey: Vec<u16> =
        "SYSTEM\\CurrentControlSet\\Control\\RadioManagement\\SystemRadioState"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

    let read_toggle_key = |vk: i32| -> bool {
        // SAFETY: `GetKeyState` in `user32.dll` is a read-only toggle-state query.
        unsafe {
            let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
                return false;
            };
            let Some(addr) = GetProcAddress(user32, s!("GetKeyState")) else {
                return false;
            };
            let get_key: GetKeyStateFn = std::mem::transmute(addr);
            (get_key(vk) & 1) != 0
        }
    };

    let read_airplane_mode = || -> Option<bool> {
        // SAFETY: `RegGetValueW` in `advapi32.dll` performs a read-only query of a 4-byte DWORD
        // into a stack-allocated `u32` buffer using a NUL-terminated UTF-16 subkey path.
        unsafe {
            let advapi = GetModuleHandleW(w!("advapi32.dll"))
                .or_else(|_| LoadLibraryW(w!("advapi32.dll")))
                .ok()?;
            let addr = GetProcAddress(advapi, s!("RegGetValueW"))?;
            let reg_get: RegGetValueWFn = std::mem::transmute(addr);
            let mut val: u32 = 0;
            let mut size: u32 = std::mem::size_of::<u32>() as u32;
            let rc = reg_get(
                HKEY_LOCAL_MACHINE_RAW as *mut c_void,
                airplane_subkey.as_ptr(),
                std::ptr::null(),
                RRF_RT_REG_DWORD,
                std::ptr::null_mut(),
                (&mut val as *mut u32).cast(),
                &mut size,
            );
            if rc == 0 {
                Some(parse_airplane_radio_state(val))
            } else {
                None
            }
        }
    };

    let read_battery_saver = || -> bool {
        // SAFETY: `GetSystemPowerStatus` in `kernel32.dll` writes to a stack-allocated POD struct.
        unsafe {
            let Ok(k32) = GetModuleHandleW(w!("kernel32.dll")) else {
                return false;
            };
            let Some(addr) = GetProcAddress(k32, s!("GetSystemPowerStatus")) else {
                return false;
            };
            let get_power: GetSystemPowerStatusFn = std::mem::transmute(addr);
            let mut st = SystemPowerStatusRaw::default();
            if get_power(&mut st) == 0 {
                return false;
            }
            (st.system_status_flag & 1) != 0
        }
    };

    let read_default_audio_output = || -> Option<(String, String)> {
        type CoInitializeExFn = unsafe extern "system" fn(*mut c_void, u32) -> i32;
        type CoCreateInstanceFn = unsafe extern "system" fn(
            *const GUID,
            *mut c_void,
            u32,
            *const GUID,
            *mut *mut c_void,
        ) -> i32;
        type CoTaskMemFreeFn = unsafe extern "system" fn(*mut c_void);
        type PropVariantClearFn = unsafe extern "system" fn(*mut PropVariantRaw) -> i32;
        type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> u32;
        type GetDefaultEndpointFn =
            unsafe extern "system" fn(*mut c_void, u32, u32, *mut *mut c_void) -> i32;
        type OpenPropertyStoreFn =
            unsafe extern "system" fn(*mut c_void, u32, *mut *mut c_void) -> i32;
        type GetIdFn = unsafe extern "system" fn(*mut c_void, *mut *mut u16) -> i32;
        type GetValueFn =
            unsafe extern "system" fn(*mut c_void, *const PropertyKey, *mut PropVariantRaw) -> i32;

        // SAFETY: Queries COM `IMMDeviceEnumerator::GetDefaultAudioEndpoint(eRender, eConsole)`,
        // reads `IMMDevice::GetId` (freed via `CoTaskMemFree`) and `IPropertyStore::GetValue`
        // for `PKEY_Device_FriendlyName` (freed via `PropVariantClear`), releasing all COM objects.
        unsafe {
            let ole32 = GetModuleHandleW(w!("ole32.dll"))
                .or_else(|_| LoadLibraryW(w!("ole32.dll")))
                .ok()?;
            let co_init: CoInitializeExFn =
                std::mem::transmute(GetProcAddress(ole32, s!("CoInitializeEx"))?);
            let co_create: CoCreateInstanceFn =
                std::mem::transmute(GetProcAddress(ole32, s!("CoCreateInstance"))?);
            let co_free: CoTaskMemFreeFn =
                std::mem::transmute(GetProcAddress(ole32, s!("CoTaskMemFree"))?);
            let pv_clear: PropVariantClearFn =
                std::mem::transmute(GetProcAddress(ole32, s!("PropVariantClear"))?);

            let _ = co_init(std::ptr::null_mut(), 0 /* COINIT_MULTITHREADED */);

            let mut enumerator: *mut c_void = std::ptr::null_mut();
            let hr = co_create(
                &CLSID_MM_DEVICE_ENUMERATOR,
                std::ptr::null_mut(),
                0x17, /* CLSCTX_ALL */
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
            let hr_dev = get_default(
                enumerator,
                0, /* eRender */
                0, /* eConsole */
                &mut device,
            );
            let _ = release_enum(enumerator);
            if hr_dev < 0 || device.is_null() {
                return None;
            }

            let dev_vtbl = *(device as *const *const *const c_void);
            let release_dev: ReleaseFn = std::mem::transmute(*dev_vtbl.add(2));
            let open_store: OpenPropertyStoreFn = std::mem::transmute(*dev_vtbl.add(4));
            let get_id: GetIdFn = std::mem::transmute(*dev_vtbl.add(5));

            let mut id_ptr: *mut u16 = std::ptr::null_mut();
            let device_id = if get_id(device, &mut id_ptr) >= 0 && !id_ptr.is_null() {
                let mut len = 0usize;
                while len < 512 && *id_ptr.add(len) != 0 {
                    len += 1;
                }
                let s = String::from_utf16_lossy(std::slice::from_raw_parts(id_ptr, len));
                co_free(id_ptr.cast());
                s
            } else {
                String::new()
            };

            let mut friendly = String::new();
            let mut store: *mut c_void = std::ptr::null_mut();
            if open_store(device, 0 /* STGM_READ */, &mut store) >= 0 && !store.is_null() {
                let store_vtbl = *(store as *const *const *const c_void);
                let release_store: ReleaseFn = std::mem::transmute(*store_vtbl.add(2));
                let get_value: GetValueFn = std::mem::transmute(*store_vtbl.add(5));

                let mut pv = PropVariantRaw {
                    vt: 0,
                    reserved1: 0,
                    reserved2: 0,
                    reserved3: 0,
                    ptr: std::ptr::null_mut(),
                    pad: 0,
                };
                if get_value(store, &PKEY_DEVICE_FRIENDLY_NAME, &mut pv) >= 0 {
                    if pv.vt == VT_LPWSTR && !pv.ptr.is_null() {
                        let mut len = 0usize;
                        while len < 256 && *pv.ptr.add(len) != 0 {
                            len += 1;
                        }
                        friendly =
                            String::from_utf16_lossy(std::slice::from_raw_parts(pv.ptr, len));
                    }
                    let _ = pv_clear(&mut pv);
                }
                let _ = release_store(store);
            }

            let _ = release_dev(device);

            if device_id.is_empty() {
                None
            } else {
                Some((device_id, shorten_audio_device_name(&friendly)))
            }
        }
    };

    let read_clip_seq = || -> u32 {
        // SAFETY: `GetClipboardSequenceNumber` in `user32.dll` is a lock-free O(1) read.
        unsafe {
            let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
                return 0;
            };
            let Some(addr) = GetProcAddress(user32, s!("GetClipboardSequenceNumber")) else {
                return 0;
            };
            let get_seq: GetClipSeqFn = std::mem::transmute(addr);
            get_seq()
        }
    };

    let inspect_clipboard_preview = || -> String {
        // SAFETY: Opens the Win32 clipboard briefly with `OpenClipboard`/`CloseClipboard`,
        // locks `CF_UNICODETEXT` via `GlobalLock`/`GlobalUnlock` reading up to 96 UTF-16 code units,
        // and falls back cleanly to `CF_HDROP` / `CF_DIB` / `CF_BITMAP` format checks.
        unsafe {
            let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
                return "Copied".to_owned();
            };
            let Ok(k32) = GetModuleHandleW(w!("kernel32.dll")) else {
                return "Copied".to_owned();
            };
            let (
                Some(is_fmt_a),
                Some(open_a),
                Some(close_a),
                Some(get_a),
                Some(lock_a),
                Some(unlock_a),
            ) = (
                GetProcAddress(user32, s!("IsClipboardFormatAvailable")),
                GetProcAddress(user32, s!("OpenClipboard")),
                GetProcAddress(user32, s!("CloseClipboard")),
                GetProcAddress(user32, s!("GetClipboardData")),
                GetProcAddress(k32, s!("GlobalLock")),
                GetProcAddress(k32, s!("GlobalUnlock")),
            )
            else {
                return "Copied".to_owned();
            };

            let is_fmt: IsClipFmtFn = std::mem::transmute(is_fmt_a);
            let open_clip: OpenClipFn = std::mem::transmute(open_a);
            let close_clip: CloseClipFn = std::mem::transmute(close_a);
            let get_clip: GetClipDataFn = std::mem::transmute(get_a);
            let global_lock: GlobalLockFn = std::mem::transmute(lock_a);
            let global_unlock: GlobalUnlockFn = std::mem::transmute(unlock_a);

            if is_fmt(CF_HDROP) != 0 {
                return "Files copied".to_owned();
            }
            if (is_fmt(CF_DIB) != 0 || is_fmt(CF_BITMAP) != 0) && is_fmt(CF_UNICODETEXT) == 0 {
                return "Image copied".to_owned();
            }
            if is_fmt(CF_UNICODETEXT) != 0 && open_clip(HWND(std::ptr::null_mut())) != 0 {
                let mut preview = String::new();
                let handle = get_clip(CF_UNICODETEXT);
                if !handle.is_null() {
                    let ptr = global_lock(handle).cast::<u16>();
                    if !ptr.is_null() {
                        let mut len = 0usize;
                        while len < 96 && *ptr.add(len) != 0 {
                            len += 1;
                        }
                        let slice = std::slice::from_raw_parts(ptr, len);
                        let raw = String::from_utf16_lossy(slice);
                        let compact = raw.split_whitespace().collect::<Vec<_>>().join(" ");
                        preview = if compact.chars().count() > 28 {
                            let truncated: String = compact.chars().take(27).collect();
                            format!("{truncated}…")
                        } else {
                            compact
                        };
                        let _ = global_unlock(handle);
                    }
                }
                let _ = close_clip();
                if !preview.is_empty() {
                    return preview;
                }
            }
            "Clipboard updated".to_owned()
        }
    };

    // Baseline snapshots (never emit spurious HUDs on cold boot)
    let mut prev_vol = get_system_volume();
    let mut prev_brightness = get_screen_brightness();
    let mut prev_clip_seq = read_clip_seq();
    let mut prev_capslock = read_toggle_key(VK_CAPITAL);
    let mut prev_numlock = read_toggle_key(VK_NUMLOCK);
    let mut prev_plugged = get_battery_telemetry().is_plugged_in;
    let mut prev_battery_saver = read_battery_saver();
    let mut prev_airplane = read_airplane_mode();
    let mut last_airplane_on_at: Option<Instant> = None;
    let mut prev_audio_device_id = read_default_audio_output().map(|(id, _)| id);
    let initial_net = get_network_telemetry();
    let mut prev_net_connected = initial_net.connected;
    let mut prev_net_kind = initial_net.interface_kind;
    let mut tick_count: u64 = 0;

    debug!("OS-wide action HUD monitor started (120ms cadence)");

    while !cancel.is_cancelled() {
        std::thread::sleep(Duration::from_millis(120));
        if cancel.is_cancelled() {
            break;
        }
        tick_count = tick_count.wrapping_add(1);

        // 1. System Volume / Mute
        let cur_vol = get_system_volume();
        if cur_vol.supported
            && prev_vol.supported
            && (cur_vol.volume_pct != prev_vol.volume_pct || cur_vol.muted != prev_vol.muted)
        {
            let _ = app.emit(
                EVENT_NOTCH_HUD,
                NotchHudEvent {
                    kind: "volume".to_owned(),
                    title: if cur_vol.muted {
                        "Muted".to_owned()
                    } else {
                        "Volume".to_owned()
                    },
                    detail: None,
                    value: Some(cur_vol.volume_pct),
                    active: Some(!cur_vol.muted),
                    muted: Some(cur_vol.muted),
                    accent_hex: None,
                },
            );
        }
        prev_vol = cur_vol;

        // 2. Display Brightness (poll every tick if supported, else skip cleanly)
        if prev_brightness.is_some() || tick_count.is_multiple_of(25) {
            let cur_bright = get_screen_brightness();
            if let (Some(prev_b), Some(cur_b)) = (prev_brightness, cur_bright) {
                if cur_b != prev_b {
                    let _ = app.emit(
                        EVENT_NOTCH_HUD,
                        NotchHudEvent {
                            kind: "brightness".to_owned(),
                            title: "Brightness".to_owned(),
                            detail: None,
                            value: Some(cur_b),
                            active: Some(true),
                            muted: None,
                            accent_hex: None,
                        },
                    );
                }
            }
            prev_brightness = cur_bright;
        }

        // 3. Clipboard Copy
        let cur_clip_seq = read_clip_seq();
        if cur_clip_seq != 0 && cur_clip_seq != prev_clip_seq {
            prev_clip_seq = cur_clip_seq;
            let detail = inspect_clipboard_preview();
            let _ = app.emit(
                EVENT_NOTCH_HUD,
                NotchHudEvent {
                    kind: "copy".to_owned(),
                    title: "Copied".to_owned(),
                    detail: Some(detail),
                    value: None,
                    active: Some(true),
                    muted: None,
                    accent_hex: None,
                },
            );
        }

        // 4. Caps Lock & Num Lock Toggles
        let cur_caps = read_toggle_key(VK_CAPITAL);
        if cur_caps != prev_capslock {
            prev_capslock = cur_caps;
            let _ = app.emit(
                EVENT_NOTCH_HUD,
                NotchHudEvent {
                    kind: "capslock".to_owned(),
                    title: "Caps Lock".to_owned(),
                    detail: Some(if cur_caps { "ON" } else { "OFF" }.to_owned()),
                    value: None,
                    active: Some(cur_caps),
                    muted: None,
                    accent_hex: None,
                },
            );
        }

        let cur_numlock = read_toggle_key(VK_NUMLOCK);
        if cur_numlock != prev_numlock {
            prev_numlock = cur_numlock;
            let _ = app.emit(
                EVENT_NOTCH_HUD,
                NotchHudEvent {
                    kind: "numlock".to_owned(),
                    title: "Num Lock".to_owned(),
                    detail: Some(if cur_numlock { "ON" } else { "OFF" }.to_owned()),
                    value: None,
                    active: Some(cur_numlock),
                    muted: None,
                    accent_hex: None,
                },
            );
        }

        // 5. Airplane Mode (every 2nd tick ~240ms when registry key exists)
        if prev_airplane.is_some() && tick_count.is_multiple_of(2) {
            if let Some(cur_air) = read_airplane_mode() {
                if Some(cur_air) != prev_airplane {
                    prev_airplane = Some(cur_air);
                    if cur_air {
                        last_airplane_on_at = Some(Instant::now());
                    }
                    let _ = app.emit(
                        EVENT_NOTCH_HUD,
                        NotchHudEvent {
                            kind: "airplane".to_owned(),
                            title: "Airplane Mode".to_owned(),
                            detail: Some(if cur_air { "ON" } else { "OFF" }.to_owned()),
                            value: None,
                            active: Some(cur_air),
                            muted: None,
                            accent_hex: None,
                        },
                    );
                }
            }
        }

        // 6. Charger Plugged / Unplugged & Battery Saver (every 4th tick ~480ms)
        if tick_count.is_multiple_of(4) {
            let bat = get_battery_telemetry();
            if bat.has_battery && bat.is_plugged_in != prev_plugged {
                prev_plugged = bat.is_plugged_in;
                let _ = app.emit(
                    EVENT_NOTCH_HUD,
                    NotchHudEvent {
                        kind: "power".to_owned(),
                        title: if bat.is_plugged_in {
                            "Charging".to_owned()
                        } else {
                            "On Battery".to_owned()
                        },
                        detail: None,
                        value: Some(bat.percent),
                        active: Some(bat.is_plugged_in),
                        muted: None,
                        accent_hex: None,
                    },
                );
            }

            let cur_saver = read_battery_saver();
            if cur_saver != prev_battery_saver {
                prev_battery_saver = cur_saver;
                let _ = app.emit(
                    EVENT_NOTCH_HUD,
                    NotchHudEvent {
                        kind: "battery_saver".to_owned(),
                        title: "Battery Saver".to_owned(),
                        detail: Some(if cur_saver { "ON" } else { "OFF" }.to_owned()),
                        value: None,
                        active: Some(cur_saver),
                        muted: None,
                        accent_hex: None,
                    },
                );
            }
        }

        // 7. Audio Output Device Switch & Network Connectivity (every 5th tick ~600ms)
        if tick_count.is_multiple_of(5) {
            if let Some((cur_id, friendly)) = read_default_audio_output() {
                if let Some(prev_id) = &prev_audio_device_id {
                    if *prev_id != cur_id {
                        let _ = app.emit(
                            EVENT_NOTCH_HUD,
                            NotchHudEvent {
                                kind: "audio_device".to_owned(),
                                title: "Audio Output".to_owned(),
                                detail: Some(friendly),
                                value: None,
                                active: Some(true),
                                muted: None,
                                accent_hex: None,
                            },
                        );
                    }
                }
                prev_audio_device_id = Some(cur_id);
            }

            let net = get_network_telemetry();
            if net.connected != prev_net_connected
                || (net.connected && net.interface_kind != prev_net_kind)
            {
                let ms_since_air = last_airplane_on_at
                    .map(|t| t.elapsed().as_millis() as u64)
                    .unwrap_or(u64::MAX);
                let suppress_offline = !net.connected
                    && should_suppress_offline_for_airplane(
                        prev_airplane.unwrap_or(false),
                        ms_since_air,
                    );
                prev_net_connected = net.connected;
                prev_net_kind = net.interface_kind.clone();
                if !suppress_offline {
                    let _ = app.emit(
                        EVENT_NOTCH_HUD,
                        NotchHudEvent {
                            kind: "network".to_owned(),
                            title: if net.connected {
                                format!("{} Connected", net.interface_kind)
                            } else {
                                "Network Offline".to_owned()
                            },
                            detail: Some(net.interface_kind),
                            value: None,
                            active: Some(net.connected),
                            muted: None,
                            accent_hex: None,
                        },
                    );
                }
            }
        }
    }

    debug!("OS-wide action HUD monitor stopped");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_airplane_radio_state_maps_dword_accurately() {
        assert!(parse_airplane_radio_state(1));
        assert!(!parse_airplane_radio_state(0));
        assert!(!parse_airplane_radio_state(2));
    }

    #[test]
    fn should_suppress_offline_for_airplane_respects_2500ms_window() {
        assert!(should_suppress_offline_for_airplane(true, 0));
        assert!(should_suppress_offline_for_airplane(true, 1_200));
        assert!(should_suppress_offline_for_airplane(true, 2_500));
        assert!(!should_suppress_offline_for_airplane(true, 2_501));
        assert!(!should_suppress_offline_for_airplane(false, 500));
    }

    #[test]
    fn shorten_audio_device_name_cleans_parenthetical_driver_suffixes() {
        assert_eq!(
            shorten_audio_device_name("Headphones (Realtek(R) Audio)"),
            "Headphones"
        );
        assert_eq!(
            shorten_audio_device_name("Speakers (Realtek High Definition Audio)"),
            "Speakers"
        );
        assert_eq!(
            shorten_audio_device_name("AirPods Pro Stereo (Bluetooth)"),
            "AirPods Pro Stereo"
        );
        assert_eq!(shorten_audio_device_name("   "), "Audio Output");
    }
}
