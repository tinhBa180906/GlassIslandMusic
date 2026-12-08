use std::ffi::c_void;

use serde::{Deserialize, Serialize};
#[cfg(target_os = "windows")]
use windows::core::{s, w, GUID};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::HWND;
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};
#[cfg(target_os = "windows")]
use windows::Win32::UI::HiDpi::GetDpiForWindow;

use crate::core::CoreError;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct SystemVolumeState {
    pub volume_pct: u8,
    pub muted: bool,
    pub supported: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct PetTelemetry {
    pub norm_x: f32,
    pub norm_y: f32,
    pub distance: f32,
    pub idle_ms: u64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct NotchEnvironment {
    pub foreground_maximized: bool,
    pub alt_held: bool,
    pub left_button_held: bool,
    pub cursor_at_top_reveal: bool,
}

const ALLOWED_MS_SETTINGS_URIS: &[&str] = &[
    "ms-settings:network-wifi",
    "ms-settings:bluetooth",
    "ms-settings:sound",
    "ms-settings:display",
    "ms-settings:powersleep",
    "ms-settings:privacy-notifications",
];

#[cfg(target_os = "windows")]
const CLSID_MM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xbcde0395_e52f_467c_8e3d_c4579291692e);
#[cfg(target_os = "windows")]
const IID_IMM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xa95664d2_9614_4f35_a746_de8db63617e6);
#[cfg(target_os = "windows")]
const IID_IAUDIO_ENDPOINT_VOLUME: GUID = GUID::from_u128(0x5cdf2c82_841e_4546_9722_0cf74078229a);

#[cfg(target_os = "windows")]
unsafe fn with_audio_endpoint_volume<T, F>(f: F) -> Result<T, CoreError>
where
    F: FnOnce(*mut c_void, *const *const c_void) -> Result<T, CoreError>,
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

    let ole32 = GetModuleHandleW(w!("ole32.dll"))
        .or_else(|_| LoadLibraryW(w!("ole32.dll")))
        .map_err(|err| CoreError::Win32(format!("ole32.dll unavailable: {err}")))?;
    let co_init: CoInitializeExFn = std::mem::transmute(
        GetProcAddress(ole32, s!("CoInitializeEx"))
            .ok_or_else(|| CoreError::Win32("CoInitializeEx missing".to_owned()))?,
    );
    let co_create: CoCreateInstanceFn = std::mem::transmute(
        GetProcAddress(ole32, s!("CoCreateInstance"))
            .ok_or_else(|| CoreError::Win32("CoCreateInstance missing".to_owned()))?,
    );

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
        return Err(CoreError::Win32(format!(
            "IMMDeviceEnumerator creation failed (0x{:08X})",
            hr as u32
        )));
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
        return Err(CoreError::Win32(format!(
            "GetDefaultAudioEndpoint failed (0x{:08X})",
            hr_dev as u32
        )));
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
        return Err(CoreError::Win32(format!(
            "IAudioEndpointVolume activate failed (0x{:08X})",
            hr_act as u32
        )));
    }

    let ep_vtbl = *(endpoint as *const *const *const c_void);
    let release_ep: ReleaseFn = std::mem::transmute(*ep_vtbl.add(2));
    let res = f(endpoint, ep_vtbl);
    let _ = release_ep(endpoint);
    res
}

#[cfg(target_os = "windows")]
pub fn get_system_volume() -> SystemVolumeState {
    // SAFETY: `IAudioEndpointVolume` vtable slot 9 is `GetMasterVolumeLevelScalar(float*)` and
    // slot 15 is `GetMute(BOOL*)` per Windows SDK `endpointvolume.h`.
    let res = unsafe {
        with_audio_endpoint_volume(|ep, vtbl| {
            type GetScalarFn = unsafe extern "system" fn(*mut c_void, *mut f32) -> i32;
            type GetMuteFn = unsafe extern "system" fn(*mut c_void, *mut i32) -> i32;
            let get_scalar: GetScalarFn = std::mem::transmute(*vtbl.add(9));
            let get_mute: GetMuteFn = std::mem::transmute(*vtbl.add(15));
            let mut scalar = 0.0f32;
            let mut muted = 0i32;
            let hr1 = get_scalar(ep, &mut scalar);
            let hr2 = get_mute(ep, &mut muted);
            if hr1 < 0 || hr2 < 0 {
                return Err(CoreError::Win32("Failed to query master volume".to_owned()));
            }
            Ok(SystemVolumeState {
                volume_pct: (scalar.clamp(0.0, 1.0) * 100.0).round() as u8,
                muted: muted != 0,
                supported: true,
            })
        })
    };

    res.unwrap_or(SystemVolumeState {
        volume_pct: 50,
        muted: false,
        supported: false,
    })
}

#[cfg(not(target_os = "windows"))]
pub fn get_system_volume() -> SystemVolumeState {
    SystemVolumeState {
        volume_pct: 50,
        muted: false,
        supported: false,
    }
}

#[cfg(target_os = "windows")]
pub fn set_system_volume(volume_pct: u8) -> Result<SystemVolumeState, CoreError> {
    let clamped = volume_pct.min(100);
    let scalar = f32::from(clamped) / 100.0;
    // SAFETY: `IAudioEndpointVolume` vtable slot 7 is `SetMasterVolumeLevelScalar(float, LPCGUID)`.
    unsafe {
        with_audio_endpoint_volume(|ep, vtbl| {
            type SetScalarFn = unsafe extern "system" fn(*mut c_void, f32, *const GUID) -> i32;
            let set_scalar: SetScalarFn = std::mem::transmute(*vtbl.add(7));
            let hr = set_scalar(ep, scalar, std::ptr::null());
            if hr < 0 {
                return Err(CoreError::Win32(format!(
                    "SetMasterVolumeLevelScalar failed (0x{:08X})",
                    hr as u32
                )));
            }
            Ok(())
        })?;
    }
    Ok(get_system_volume())
}

#[cfg(not(target_os = "windows"))]
pub fn set_system_volume(volume_pct: u8) -> Result<SystemVolumeState, CoreError> {
    Ok(SystemVolumeState {
        volume_pct: volume_pct.min(100),
        muted: false,
        supported: false,
    })
}

#[cfg(target_os = "windows")]
pub fn toggle_system_mute() -> Result<SystemVolumeState, CoreError> {
    let current = get_system_volume();
    let target_mute = i32::from(!current.muted);
    // SAFETY: `IAudioEndpointVolume` vtable slot 14 is `SetMute(BOOL, LPCGUID)`.
    unsafe {
        with_audio_endpoint_volume(|ep, vtbl| {
            type SetMuteFn = unsafe extern "system" fn(*mut c_void, i32, *const GUID) -> i32;
            let set_mute: SetMuteFn = std::mem::transmute(*vtbl.add(14));
            let hr = set_mute(ep, target_mute, std::ptr::null());
            if hr < 0 {
                return Err(CoreError::Win32(format!(
                    "SetMute failed (0x{:08X})",
                    hr as u32
                )));
            }
            Ok(())
        })?;
    }
    Ok(get_system_volume())
}

#[cfg(not(target_os = "windows"))]
pub fn toggle_system_mute() -> Result<SystemVolumeState, CoreError> {
    Ok(SystemVolumeState {
        volume_pct: 50,
        muted: false,
        supported: false,
    })
}

#[cfg(target_os = "windows")]
pub fn lock_workstation() -> Result<(), CoreError> {
    type LockWorkStationFn = unsafe extern "system" fn() -> i32;
    // SAFETY: `LockWorkStation` in `user32.dll` takes no parameters and locks the user's session.
    unsafe {
        let user32 = GetModuleHandleW(w!("user32.dll"))
            .map_err(|err| CoreError::Win32(format!("user32.dll missing: {err}")))?;
        let lock_fn: LockWorkStationFn = std::mem::transmute(
            GetProcAddress(user32, s!("LockWorkStation"))
                .ok_or_else(|| CoreError::Win32("LockWorkStation missing".to_owned()))?,
        );
        if lock_fn() == 0 {
            return Err(CoreError::Win32("LockWorkStation failed".to_owned()));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn lock_workstation() -> Result<(), CoreError> {
    Err(CoreError::Win32("Only supported on Windows".to_owned()))
}

#[cfg(target_os = "windows")]
pub fn turn_display_off() -> Result<(), CoreError> {
    type PostMessageWFn = unsafe extern "system" fn(HWND, u32, usize, isize) -> i32;
    const HWND_BROADCAST: isize = 0xFFFF;
    const WM_SYSCOMMAND: u32 = 0x0112;
    const SC_MONITORPOWER: usize = 0xF170;

    // SAFETY: Standard Win32 `PostMessageW(HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, 2)`.
    unsafe {
        let user32 = GetModuleHandleW(w!("user32.dll"))
            .map_err(|err| CoreError::Win32(format!("user32.dll missing: {err}")))?;
        let post_msg: PostMessageWFn = std::mem::transmute(
            GetProcAddress(user32, s!("PostMessageW"))
                .ok_or_else(|| CoreError::Win32("PostMessageW missing".to_owned()))?,
        );
        let _ = post_msg(
            HWND(HWND_BROADCAST as *mut c_void),
            WM_SYSCOMMAND,
            SC_MONITORPOWER,
            2,
        );
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn turn_display_off() -> Result<(), CoreError> {
    Err(CoreError::Win32("Only supported on Windows".to_owned()))
}

#[cfg(target_os = "windows")]
pub fn sleep_system() -> Result<(), CoreError> {
    type SetSuspendStateFn = unsafe extern "system" fn(u8, u8, u8) -> u8;
    // SAFETY: `SetSuspendState(0, 0, 0)` in `powrprof.dll` requests user-space standby/sleep.
    unsafe {
        let powrprof = LoadLibraryW(w!("powrprof.dll"))
            .map_err(|err| CoreError::Win32(format!("powrprof.dll unavailable: {err}")))?;
        let suspend_fn: SetSuspendStateFn = std::mem::transmute(
            GetProcAddress(powrprof, s!("SetSuspendState"))
                .ok_or_else(|| CoreError::Win32("SetSuspendState missing".to_owned()))?,
        );
        if suspend_fn(0, 0, 0) == 0 {
            return Err(CoreError::Win32("SetSuspendState failed".to_owned()));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn sleep_system() -> Result<(), CoreError> {
    Err(CoreError::Win32("Only supported on Windows".to_owned()))
}

#[cfg(target_os = "windows")]
pub fn open_ms_settings_uri(uri: &str) -> Result<(), CoreError> {
    let trimmed = uri.trim();
    if !ALLOWED_MS_SETTINGS_URIS.contains(&trimmed) {
        return Err(CoreError::Validation(format!(
            "Unsupported ms-settings URI: {trimmed}"
        )));
    }

    type ShellExecuteWFn = unsafe extern "system" fn(
        HWND,
        *const u16,
        *const u16,
        *const u16,
        *const u16,
        i32,
    ) -> isize;

    let verb: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
    let target: Vec<u16> = trimmed.encode_utf16().chain(std::iter::once(0)).collect();

    // SAFETY: `uri` is strictly allowlisted against `ALLOWED_MS_SETTINGS_URIS` and passed as
    // NUL-terminated UTF-16 to `ShellExecuteW`.
    unsafe {
        let shell32 = GetModuleHandleW(w!("shell32.dll"))
            .or_else(|_| LoadLibraryW(w!("shell32.dll")))
            .map_err(|err| CoreError::Win32(format!("shell32.dll unavailable: {err}")))?;
        let shell_exec: ShellExecuteWFn = std::mem::transmute(
            GetProcAddress(shell32, s!("ShellExecuteW"))
                .ok_or_else(|| CoreError::Win32("ShellExecuteW missing".to_owned()))?,
        );
        let code = shell_exec(
            HWND(std::ptr::null_mut()),
            verb.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        );
        if code <= 32 {
            return Err(CoreError::Win32(format!(
                "Failed to open {trimmed} (code {code})"
            )));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn open_ms_settings_uri(uri: &str) -> Result<(), CoreError> {
    if !ALLOWED_MS_SETTINGS_URIS.contains(&uri.trim()) {
        return Err(CoreError::Validation(
            "Unsupported ms-settings URI".to_owned(),
        ));
    }
    Err(CoreError::Win32("Only supported on Windows".to_owned()))
}

/// Computes elapsed milliseconds between two 32-bit Windows `GetTickCount` values,
/// handling the ~49.7-day `u32` wrap-around cleanly via `wrapping_sub`.
pub fn elapsed_tick_ms(now_tick: u32, last_input_tick: u32) -> u64 {
    u64::from(now_tick.wrapping_sub(last_input_tick))
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct LastInputInfo {
    cb_size: u32,
    dw_time: u32,
}

#[cfg(target_os = "windows")]
pub fn get_system_idle_ms() -> u64 {
    type GetLastInputInfoFn = unsafe extern "system" fn(*mut LastInputInfo) -> i32;
    type GetTickCountFn = unsafe extern "system" fn() -> u32;

    // SAFETY: `GetLastInputInfo` (`user32.dll`) and `GetTickCount` (`kernel32.dll`) are
    // read-only Win32 queries; `lii` is stack-allocated with `cb_size` initialized.
    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
            return 0;
        };
        let Ok(kernel32) = GetModuleHandleW(w!("kernel32.dll")) else {
            return 0;
        };
        let Some(lii_addr) = GetProcAddress(user32, s!("GetLastInputInfo")) else {
            return 0;
        };
        let Some(tick_addr) = GetProcAddress(kernel32, s!("GetTickCount")) else {
            return 0;
        };
        let get_lii: GetLastInputInfoFn = std::mem::transmute(lii_addr);
        let get_tick: GetTickCountFn = std::mem::transmute(tick_addr);

        let mut lii = LastInputInfo {
            cb_size: std::mem::size_of::<LastInputInfo>() as u32,
            dw_time: 0,
        };
        if get_lii(&mut lii) == 0 {
            return 0;
        }
        let now_tick = get_tick();
        elapsed_tick_ms(now_tick, lii.dw_time)
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_system_idle_ms() -> u64 {
    0
}

/// Computes normalized cursor direction `(norm_x, norm_y)` clamped to `[-1.0, 1.0]`
/// relative to the pet face center anchor, plus normalized Euclidean proximity `distance`
/// in `[0.0, 1.0]` (`0.0` at the pet center, `1.0` at the far screen corner).
pub fn compute_normalized_gaze(
    cursor_x: i32,
    cursor_y: i32,
    anchor_x: i32,
    anchor_y: i32,
    span_x: f32,
    span_y: f32,
) -> (f32, f32, f32) {
    let safe_span_x = span_x.max(1.0);
    let safe_span_y = span_y.max(1.0);
    let dx = (cursor_x - anchor_x) as f32;
    let dy = (cursor_y - anchor_y) as f32;
    let norm_x = (dx / safe_span_x).clamp(-1.0, 1.0);
    let norm_y = (dy / safe_span_y).clamp(-1.0, 1.0);
    let distance =
        ((norm_x * norm_x + norm_y * norm_y).sqrt() / std::f32::consts::SQRT_2).clamp(0.0, 1.0);
    (norm_x, norm_y, distance)
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct WinPoint {
    x: i32,
    y: i32,
}

#[cfg(target_os = "windows")]
#[repr(C)]
#[derive(Clone, Copy)]
struct WinRect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct MonitorInfo {
    cb_size: u32,
    rc_monitor: WinRect,
    rc_work: WinRect,
    dw_flags: u32,
}

#[cfg(target_os = "windows")]
pub fn get_pet_telemetry(hwnd_raw: isize) -> PetTelemetry {
    type GetCursorPosFn = unsafe extern "system" fn(*mut WinPoint) -> i32;
    type GetWindowRectFn = unsafe extern "system" fn(HWND, *mut WinRect) -> i32;
    type GetSystemMetricsFn = unsafe extern "system" fn(i32) -> i32;
    type MonitorFromWindowFn = unsafe extern "system" fn(HWND, u32) -> isize;
    type GetMonitorInfoWFn = unsafe extern "system" fn(isize, *mut MonitorInfo) -> i32;

    const SM_CXSCREEN: i32 = 0;
    const SM_CYSCREEN: i32 = 1;
    const MONITOR_DEFAULTTONEAREST: u32 = 2;

    let idle_ms = get_system_idle_ms();

    // SAFETY: `GetCursorPos`, `GetWindowRect`, `GetSystemMetrics`, `MonitorFromWindow`, and
    // `GetMonitorInfoW` in `user32.dll` are read-only Win32 queries operating on stack-allocated
    // POD structs with `cb_size` initialized.
    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
            return PetTelemetry {
                norm_x: 0.0,
                norm_y: 0.0,
                distance: 1.0,
                idle_ms,
            };
        };

        let Some(cursor_addr) = GetProcAddress(user32, s!("GetCursorPos")) else {
            return PetTelemetry {
                norm_x: 0.0,
                norm_y: 0.0,
                distance: 1.0,
                idle_ms,
            };
        };
        let get_cursor_pos: GetCursorPosFn = std::mem::transmute(cursor_addr);
        let mut pt = WinPoint { x: 0, y: 0 };
        if get_cursor_pos(&mut pt) == 0 {
            return PetTelemetry {
                norm_x: 0.0,
                norm_y: 0.0,
                distance: 1.0,
                idle_ms,
            };
        }

        let hwnd = HWND(hwnd_raw as *mut c_void);

        let mut monitor_left = 0i32;
        let mut monitor_top = 0i32;
        let mut monitor_w = 1920i32;
        let mut monitor_h = 1080i32;

        let mut got_monitor = false;
        if hwnd_raw != 0 {
            if let (Some(mon_from_win_addr), Some(mon_info_addr)) = (
                GetProcAddress(user32, s!("MonitorFromWindow")),
                GetProcAddress(user32, s!("GetMonitorInfoW")),
            ) {
                let monitor_from_window: MonitorFromWindowFn =
                    std::mem::transmute(mon_from_win_addr);
                let get_monitor_info: GetMonitorInfoWFn = std::mem::transmute(mon_info_addr);
                let hmon = monitor_from_window(hwnd, MONITOR_DEFAULTTONEAREST);
                if hmon != 0 {
                    let mut info = MonitorInfo {
                        cb_size: std::mem::size_of::<MonitorInfo>() as u32,
                        rc_monitor: WinRect {
                            left: 0,
                            top: 0,
                            right: 0,
                            bottom: 0,
                        },
                        rc_work: WinRect {
                            left: 0,
                            top: 0,
                            right: 0,
                            bottom: 0,
                        },
                        dw_flags: 0,
                    };
                    if get_monitor_info(hmon, &mut info) != 0 {
                        monitor_left = info.rc_monitor.left;
                        monitor_top = info.rc_monitor.top;
                        monitor_w = (info.rc_monitor.right - info.rc_monitor.left).max(320);
                        monitor_h = (info.rc_monitor.bottom - info.rc_monitor.top).max(320);
                        got_monitor = true;
                    }
                }
            }
        }

        if !got_monitor {
            if let Some(metrics_addr) = GetProcAddress(user32, s!("GetSystemMetrics")) {
                let get_metrics: GetSystemMetricsFn = std::mem::transmute(metrics_addr);
                let w = get_metrics(SM_CXSCREEN);
                let h = get_metrics(SM_CYSCREEN);
                if w > 0 {
                    monitor_w = w;
                }
                if h > 0 {
                    monitor_h = h;
                }
            }
        }

        let mut anchor_x = monitor_left + monitor_w / 2;
        let mut anchor_y = monitor_top + 28;
        if hwnd_raw != 0 {
            if let Some(rect_addr) = GetProcAddress(user32, s!("GetWindowRect")) {
                let get_window_rect: GetWindowRectFn = std::mem::transmute(rect_addr);
                let mut rect = WinRect {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                };
                if get_window_rect(hwnd, &mut rect) != 0 {
                    anchor_x = (rect.left + rect.right) / 2;
                    anchor_y = rect.top + 28;
                }
            }
        }

        let span_x = (monitor_w as f32 * 0.5).max(320.0);
        let span_y = (monitor_h as f32 * 0.65).max(320.0);
        let (norm_x, norm_y, distance) =
            compute_normalized_gaze(pt.x, pt.y, anchor_x, anchor_y, span_x, span_y);

        PetTelemetry {
            norm_x,
            norm_y,
            distance,
            idle_ms,
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_pet_telemetry(_hwnd_raw: isize) -> PetTelemetry {
    PetTelemetry {
        norm_x: 0.0,
        norm_y: 0.0,
        distance: 1.0,
        idle_ms: 0,
    }
}

/// Returns `true` for Windows Desktop / Taskbar shell window classes that must never
/// trigger Smart Auto-Tuck.
pub fn is_desktop_shell_class(class_name: &str) -> bool {
    matches!(
        class_name.trim(),
        "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
    )
}

pub const TUCKED_NOTCH_LOGICAL_WIDTH_PX: f64 = 132.0;
pub const TUCKED_NOTCH_LOGICAL_HEIGHT_PX: f64 = 10.0;

/// Returns `true` ONLY when the cursor is strictly inside the DPI-scaled physical footprint
/// of the slim `132x10px` tucked micro-notch (`[center_x - w/2 .. center_x + w/2]`,
/// `[rect_top .. rect_top + h]`), preventing accidental reveals when hovering adjacent tabs.
pub fn is_cursor_in_top_reveal_zone(
    cursor_x: i32,
    cursor_y: i32,
    rect_left: i32,
    rect_top: i32,
    rect_right: i32,
    tucked_width_phys: i32,
    tucked_height_phys: i32,
) -> bool {
    let center_x = (rect_left + rect_right) / 2;
    let half_w = tucked_width_phys.max(1) / 2;
    let height = tucked_height_phys.max(1);
    cursor_x >= center_x - half_w
        && cursor_x <= center_x + half_w
        && cursor_y >= rect_top
        && cursor_y <= rect_top + height
}

#[cfg(target_os = "windows")]
pub fn get_notch_environment(island_hwnd_raw: isize) -> NotchEnvironment {
    type GetForegroundWindowFn = unsafe extern "system" fn() -> HWND;
    type IsZoomedFn = unsafe extern "system" fn(HWND) -> i32;
    type GetClassNameWFn = unsafe extern "system" fn(HWND, *mut u16, i32) -> i32;
    type GetAsyncKeyStateFn = unsafe extern "system" fn(i32) -> i16;
    type GetCursorPosFn = unsafe extern "system" fn(*mut WinPoint) -> i32;
    type GetWindowRectFn = unsafe extern "system" fn(HWND, *mut WinRect) -> i32;

    const VK_LBUTTON: i32 = 0x01;
    const VK_MENU: i32 = 0x12;

    // SAFETY: All queried `user32.dll` procedures (`GetForegroundWindow`, `IsZoomed`,
    // `GetClassNameW`, `GetAsyncKeyState`, `GetCursorPos`, `GetWindowRect`) are read-only
    // Win32 queries operating on stack-allocated POD buffers.
    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
            return NotchEnvironment {
                foreground_maximized: false,
                alt_held: false,
                left_button_held: false,
                cursor_at_top_reveal: false,
            };
        };

        let mut foreground_maximized = false;
        if let (Some(fg_addr), Some(zoomed_addr), Some(class_addr)) = (
            GetProcAddress(user32, s!("GetForegroundWindow")),
            GetProcAddress(user32, s!("IsZoomed")),
            GetProcAddress(user32, s!("GetClassNameW")),
        ) {
            let get_fg: GetForegroundWindowFn = std::mem::transmute(fg_addr);
            let is_zoomed: IsZoomedFn = std::mem::transmute(zoomed_addr);
            let get_class_name: GetClassNameWFn = std::mem::transmute(class_addr);

            let fg_hwnd = get_fg();
            let fg_raw = fg_hwnd.0 as isize;
            if fg_raw != 0 && fg_raw != island_hwnd_raw && is_zoomed(fg_hwnd) != 0 {
                let mut buf = [0u16; 128];
                let len = get_class_name(fg_hwnd, buf.as_mut_ptr(), buf.len() as i32);
                let class_name = if len > 0 {
                    String::from_utf16_lossy(&buf[..len as usize])
                } else {
                    String::new()
                };
                if !is_desktop_shell_class(&class_name) {
                    foreground_maximized = true;
                }
            }
        }

        let (mut alt_held, mut left_button_held) = (false, false);
        if let Some(key_addr) = GetProcAddress(user32, s!("GetAsyncKeyState")) {
            let get_async_key_state: GetAsyncKeyStateFn = std::mem::transmute(key_addr);
            alt_held = (get_async_key_state(VK_MENU) as u16 & 0x8000) != 0;
            left_button_held = (get_async_key_state(VK_LBUTTON) as u16 & 0x8000) != 0;
        }

        let mut cursor_at_top_reveal = false;
        if island_hwnd_raw != 0 {
            if let (Some(cursor_addr), Some(rect_addr)) = (
                GetProcAddress(user32, s!("GetCursorPos")),
                GetProcAddress(user32, s!("GetWindowRect")),
            ) {
                let get_cursor_pos: GetCursorPosFn = std::mem::transmute(cursor_addr);
                let get_window_rect: GetWindowRectFn = std::mem::transmute(rect_addr);
                let mut pt = WinPoint { x: 0, y: 0 };
                let mut rect = WinRect {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                };
                if get_cursor_pos(&mut pt) != 0
                    && get_window_rect(HWND(island_hwnd_raw as *mut c_void), &mut rect) != 0
                {
                    let dpi = GetDpiForWindow(HWND(island_hwnd_raw as *mut c_void));
                    let dpi_scale = if dpi == 0 { 1.0 } else { f64::from(dpi) / 96.0 };
                    let tucked_w_phys = (TUCKED_NOTCH_LOGICAL_WIDTH_PX * dpi_scale).round() as i32;
                    let tucked_h_phys = (TUCKED_NOTCH_LOGICAL_HEIGHT_PX * dpi_scale).round() as i32;
                    cursor_at_top_reveal = is_cursor_in_top_reveal_zone(
                        pt.x,
                        pt.y,
                        rect.left,
                        rect.top,
                        rect.right,
                        tucked_w_phys,
                        tucked_h_phys,
                    );
                }
            }
        }

        NotchEnvironment {
            foreground_maximized,
            alt_held,
            left_button_held,
            cursor_at_top_reveal,
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_notch_environment(_island_hwnd_raw: isize) -> NotchEnvironment {
    NotchEnvironment {
        foreground_maximized: false,
        alt_held: false,
        left_button_held: false,
        cursor_at_top_reveal: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elapsed_tick_ms_handles_normal_and_u32_wraparound() {
        assert_eq!(elapsed_tick_ms(15_000, 3_000), 12_000);
        assert_eq!(elapsed_tick_ms(100, 100), 0);
        assert_eq!(elapsed_tick_ms(100, u32::MAX), 101);
        assert_eq!(elapsed_tick_ms(500, u32::MAX - 500), 1_001);
    }

    #[test]
    fn compute_normalized_gaze_clamps_and_centers() {
        let (nx, ny, dist) = compute_normalized_gaze(960, 28, 960, 28, 960.0, 700.0);
        assert!((nx - 0.0).abs() < 1e-6);
        assert!((ny - 0.0).abs() < 1e-6);
        assert!((dist - 0.0).abs() < 1e-6);

        let (nx_far, ny_far, dist_far) = compute_normalized_gaze(4000, 3000, 960, 28, 960.0, 700.0);
        assert!((nx_far - 1.0).abs() < 1e-6);
        assert!((ny_far - 1.0).abs() < 1e-6);
        assert!((dist_far - 1.0).abs() < 1e-5);

        let (nx_left, ny_up, dist_left) =
            compute_normalized_gaze(-2000, -1000, 960, 28, 960.0, 700.0);
        assert!((nx_left + 1.0).abs() < 1e-6);
        assert!((ny_up + 1.0).abs() < 1e-6);
        assert!((dist_left - 1.0).abs() < 1e-5);

        // Zero span safety (no NaN/Inf)
        let (nx_zero, ny_zero, dist_zero) = compute_normalized_gaze(100, 100, 50, 50, 0.0, -5.0);
        assert!(nx_zero.is_finite() && ny_zero.is_finite() && dist_zero.is_finite());
        assert!((nx_zero - 1.0).abs() < 1e-6);
        assert!((ny_zero - 1.0).abs() < 1e-6);
    }

    #[test]
    fn desktop_shell_classes_are_ignored_for_auto_tuck() {
        assert!(is_desktop_shell_class("Progman"));
        assert!(is_desktop_shell_class("WorkerW"));
        assert!(is_desktop_shell_class("Shell_TrayWnd"));
        assert!(is_desktop_shell_class("Shell_SecondaryTrayWnd"));
        assert!(!is_desktop_shell_class("Chrome_WidgetWin_1"));
        assert!(!is_desktop_shell_class("ApplicationFrameWindow"));
    }

    #[test]
    fn top_reveal_zone_matches_exact_dpi_scaled_132x10_tucked_bar() {
        // 100% DPI: Window rect spans x=[660..1260] => center = 960, tucked 132x10 => x=[894..1026], y=[0..10]
        assert!(is_cursor_in_top_reveal_zone(960, 0, 660, 0, 1260, 132, 10));
        assert!(is_cursor_in_top_reveal_zone(894, 10, 660, 0, 1260, 132, 10));
        assert!(is_cursor_in_top_reveal_zone(1026, 5, 660, 0, 1260, 132, 10));
        // Strictly reject points just outside 132x10 (e.g. dx = ±70px or dy = 12px)
        assert!(!is_cursor_in_top_reveal_zone(890, 5, 660, 0, 1260, 132, 10));
        assert!(!is_cursor_in_top_reveal_zone(
            1030, 5, 660, 0, 1260, 132, 10
        ));
        assert!(!is_cursor_in_top_reveal_zone(
            960, 12, 660, 0, 1260, 132, 10
        ));

        // 150% DPI: tucked 198x15 => x=[861..1059], y=[0..15]
        assert!(is_cursor_in_top_reveal_zone(861, 15, 660, 0, 1260, 198, 15));
        assert!(!is_cursor_in_top_reveal_zone(
            860, 15, 660, 0, 1260, 198, 15
        ));
        assert!(!is_cursor_in_top_reveal_zone(
            960, 16, 660, 0, 1260, 198, 15
        ));
    }
}
