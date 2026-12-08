//! Lightweight native Win32 PC hardware telemetry & dual-path brightness control
//! (CPU, RAM, Disks, Battery, Network, WASAPI Volume, LCD IOCTL / DDC-CI Brightness).
//! Zero third-party crates; all `unsafe` strictly inside `platform/windows/` with `// SAFETY:`.

use std::sync::Mutex;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::core::CoreError;
use crate::platform::windows::system_controls::get_system_volume;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DiskUsage {
    pub letter: String,
    pub free_gb: f32,
    pub total_gb: f32,
    pub used_percent: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BatteryTelemetry {
    pub has_battery: bool,
    pub percent: u8,
    pub is_charging: bool,
    pub is_plugged_in: bool,
    pub remaining_minutes: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NetworkTelemetry {
    pub connected: bool,
    pub rx_kbps: f32,
    pub tx_kbps: f32,
    pub interface_kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PcTelemetry {
    pub cpu_percent: f32,
    pub ram_used_gb: f32,
    pub ram_total_gb: f32,
    pub ram_percent: u8,
    pub disks: Vec<DiskUsage>,
    pub battery: BatteryTelemetry,
    pub network: NetworkTelemetry,
    pub volume_percent: u8,
    pub muted: bool,
    pub brightness_percent: Option<u8>,
    pub brightness_supported: bool,
}

/// Computes CPU usage percentage (`0.0..=100.0`) from consecutive Windows `GetSystemTimes`
/// 100ns tick counters. Note: on Windows `kernel` time includes `idle` time.
pub fn compute_cpu_usage_percent(
    prev_idle: u64,
    prev_kernel: u64,
    prev_user: u64,
    curr_idle: u64,
    curr_kernel: u64,
    curr_user: u64,
) -> f32 {
    let idle_delta = curr_idle.wrapping_sub(prev_idle);
    let kernel_delta = curr_kernel.wrapping_sub(prev_kernel);
    let user_delta = curr_user.wrapping_sub(prev_user);
    let total = kernel_delta.saturating_add(user_delta);
    if total == 0 {
        return 0.0;
    }
    let busy = total.saturating_sub(idle_delta);
    ((busy as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as f32
}

/// Formats a 0-based drive bit index (`0..=25`) as a Windows drive letter (`"C:"`).
pub fn format_drive_letter(index: u32) -> Option<String> {
    if index < 26 {
        let ch = (b'A' + index as u8) as char;
        Some(format!("{ch}:"))
    } else {
        None
    }
}

/// Clamps requested display brightness to `[0, 100]`.
pub fn clamp_brightness_percent(percent: u8) -> u8 {
    percent.min(100)
}

#[cfg(target_os = "windows")]
static PREV_CPU_TIMES: Mutex<Option<(u64, u64, u64)>> = Mutex::new(None);
#[cfg(target_os = "windows")]
static PREV_NET_SAMPLE: Mutex<Option<(u64, u64, Instant)>> = Mutex::new(None);

#[cfg(target_os = "windows")]
mod win32_impl {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::core::{s, w};
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct FileTime {
        low: u32,
        high: u32,
    }

    impl FileTime {
        fn to_u64(self) -> u64 {
            (u64::from(self.high) << 32) | u64::from(self.low)
        }
    }

    #[repr(C)]
    struct MemoryStatusEx {
        dw_length: u32,
        dw_memory_load: u32,
        ull_total_phys: u64,
        ull_avail_phys: u64,
        ull_total_page_file: u64,
        ull_avail_page_file: u64,
        ull_total_virtual: u64,
        ull_avail_virtual: u64,
        ull_avail_extended_virtual: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct SystemPowerStatus {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct MibIfRow {
        wsz_name: [u16; 256],
        dw_index: u32,
        dw_type: u32,
        dw_mtu: u32,
        dw_speed: u32,
        dw_phys_addr_len: u32,
        b_phys_addr: [u8; 8],
        dw_admin_status: u32,
        dw_oper_status: u32,
        dw_last_change: u32,
        dw_in_octets: u32,
        dw_in_ucast_pkts: u32,
        dw_in_nucast_pkts: u32,
        dw_in_discards: u32,
        dw_in_errors: u32,
        dw_in_unknown_protos: u32,
        dw_out_octets: u32,
        dw_out_ucast_pkts: u32,
        dw_out_nucast_pkts: u32,
        dw_out_discards: u32,
        dw_out_errors: u32,
        dw_out_qlen: u32,
        dw_descr_len: u32,
        b_descr: [u8; 256],
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct DisplayBrightness {
        uc_display_policy: u8,
        uc_ac_brightness: u8,
        uc_dc_brightness: u8,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct PhysicalMonitor {
        h_physical_monitor: HANDLE,
        sz_physical_monitor_description: [u16; 128],
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct WinPoint {
        x: i32,
        y: i32,
    }

    const INVALID_HANDLE_VALUE_RAW: isize = -1;
    const GENERIC_READ: u32 = 0x8000_0000;
    const GENERIC_WRITE: u32 = 0x4000_0000;
    const FILE_SHARE_READ: u32 = 0x0000_0001;
    const FILE_SHARE_WRITE: u32 = 0x0000_0002;
    const OPEN_EXISTING: u32 = 3;
    const IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS: u32 = 0x0023_0498;
    const IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS: u32 = 0x0023_049C;

    pub fn read_cpu_percent() -> f32 {
        type GetSystemTimesFn =
            unsafe extern "system" fn(*mut FileTime, *mut FileTime, *mut FileTime) -> i32;

        // SAFETY: `GetSystemTimes` in `kernel32.dll` writes three `FILETIME` out-parameters.
        let sample = unsafe {
            let Ok(k32) = GetModuleHandleW(w!("kernel32.dll")) else {
                return 0.0;
            };
            let Some(addr) = GetProcAddress(k32, s!("GetSystemTimes")) else {
                return 0.0;
            };
            let get_times: GetSystemTimesFn = std::mem::transmute(addr);
            let (mut idle, mut kernel, mut user) = (
                FileTime::default(),
                FileTime::default(),
                FileTime::default(),
            );
            if get_times(&mut idle, &mut kernel, &mut user) == 0 {
                return 0.0;
            }
            (idle.to_u64(), kernel.to_u64(), user.to_u64())
        };

        let Ok(mut guard) = PREV_CPU_TIMES.lock() else {
            return 0.0;
        };
        let pct = match *guard {
            Some((pi, pk, pu)) => {
                compute_cpu_usage_percent(pi, pk, pu, sample.0, sample.1, sample.2)
            }
            None => 0.0,
        };
        *guard = Some(sample);
        pct
    }

    pub fn read_ram_usage() -> (f32, f32, u8) {
        type GlobalMemoryStatusExFn = unsafe extern "system" fn(*mut MemoryStatusEx) -> i32;

        // SAFETY: `GlobalMemoryStatusEx` in `kernel32.dll` reads memory stats into a
        // stack-allocated `MemoryStatusEx` with `dw_length` initialized.
        unsafe {
            let Ok(k32) = GetModuleHandleW(w!("kernel32.dll")) else {
                return (0.0, 0.0, 0);
            };
            let Some(addr) = GetProcAddress(k32, s!("GlobalMemoryStatusEx")) else {
                return (0.0, 0.0, 0);
            };
            let get_mem: GlobalMemoryStatusExFn = std::mem::transmute(addr);
            let mut status = MemoryStatusEx {
                dw_length: size_of::<MemoryStatusEx>() as u32,
                dw_memory_load: 0,
                ull_total_phys: 0,
                ull_avail_phys: 0,
                ull_total_page_file: 0,
                ull_avail_page_file: 0,
                ull_total_virtual: 0,
                ull_avail_virtual: 0,
                ull_avail_extended_virtual: 0,
            };
            if get_mem(&mut status) == 0 || status.ull_total_phys == 0 {
                return (0.0, 0.0, 0);
            }
            let gb = 1024.0 * 1024.0 * 1024.0;
            let total_gb = (status.ull_total_phys as f64 / gb) as f32;
            let used_bytes = status.ull_total_phys.saturating_sub(status.ull_avail_phys);
            let used_gb = (used_bytes as f64 / gb) as f32;
            let pct = (status.dw_memory_load.min(100)) as u8;
            (
                (used_gb * 10.0).round() / 10.0,
                (total_gb * 10.0).round() / 10.0,
                pct,
            )
        }
    }

    pub fn read_fixed_disks() -> Vec<DiskUsage> {
        type GetLogicalDrivesFn = unsafe extern "system" fn() -> u32;
        type GetDriveTypeWFn = unsafe extern "system" fn(*const u16) -> u32;
        type GetDiskFreeSpaceExWFn =
            unsafe extern "system" fn(*const u16, *mut u64, *mut u64, *mut u64) -> i32;
        const DRIVE_FIXED: u32 = 3;

        let mut disks = Vec::new();
        // SAFETY: `GetLogicalDrives`, `GetDriveTypeW`, and `GetDiskFreeSpaceExW` in `kernel32.dll`
        // are read-only filesystem queries taking NUL-terminated UTF-16 root paths.
        unsafe {
            let Ok(k32) = GetModuleHandleW(w!("kernel32.dll")) else {
                return disks;
            };
            let (Some(drives_addr), Some(type_addr), Some(space_addr)) = (
                GetProcAddress(k32, s!("GetLogicalDrives")),
                GetProcAddress(k32, s!("GetDriveTypeW")),
                GetProcAddress(k32, s!("GetDiskFreeSpaceExW")),
            ) else {
                return disks;
            };
            let get_drives: GetLogicalDrivesFn = std::mem::transmute(drives_addr);
            let get_type: GetDriveTypeWFn = std::mem::transmute(type_addr);
            let get_space: GetDiskFreeSpaceExWFn = std::mem::transmute(space_addr);

            let mask = get_drives();
            for bit in 0..26u32 {
                if (mask & (1u32 << bit)) == 0 {
                    continue;
                }
                let Some(letter) = format_drive_letter(bit) else {
                    continue;
                };
                let root_utf16: Vec<u16> = format!("{letter}\\")
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect();
                if get_type(root_utf16.as_ptr()) != DRIVE_FIXED {
                    continue;
                }
                let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
                if get_space(root_utf16.as_ptr(), &mut avail, &mut total, &mut free) != 0
                    && total > 0
                {
                    let gb = 1024.0 * 1024.0 * 1024.0;
                    let total_gb = (total as f64 / gb) as f32;
                    let free_gb = (free as f64 / gb) as f32;
                    let used = total.saturating_sub(free);
                    let used_pct = (((used as f64 / total as f64) * 100.0).round() as u8).min(100);
                    disks.push(DiskUsage {
                        letter,
                        free_gb: (free_gb * 10.0).round() / 10.0,
                        total_gb: (total_gb * 10.0).round() / 10.0,
                        used_percent: used_pct,
                    });
                }
            }
        }
        disks
    }

    pub fn read_battery() -> BatteryTelemetry {
        type GetSystemPowerStatusFn = unsafe extern "system" fn(*mut SystemPowerStatus) -> i32;

        // SAFETY: `GetSystemPowerStatus` in `kernel32.dll` writes to a stack-allocated POD struct.
        unsafe {
            let Ok(k32) = GetModuleHandleW(w!("kernel32.dll")) else {
                return BatteryTelemetry {
                    has_battery: false,
                    percent: 100,
                    is_charging: false,
                    is_plugged_in: true,
                    remaining_minutes: None,
                };
            };
            let Some(addr) = GetProcAddress(k32, s!("GetSystemPowerStatus")) else {
                return BatteryTelemetry {
                    has_battery: false,
                    percent: 100,
                    is_charging: false,
                    is_plugged_in: true,
                    remaining_minutes: None,
                };
            };
            let get_power: GetSystemPowerStatusFn = std::mem::transmute(addr);
            let mut st = SystemPowerStatus::default();
            if get_power(&mut st) == 0 {
                return BatteryTelemetry {
                    has_battery: false,
                    percent: 100,
                    is_charging: false,
                    is_plugged_in: true,
                    remaining_minutes: None,
                };
            }
            let has_battery = (st.battery_flag & 128) == 0 && st.battery_life_percent != 255;
            let is_plugged_in = st.ac_line_status == 1;
            let is_charging = has_battery && ((st.battery_flag & 8) != 0);
            let percent = if st.battery_life_percent <= 100 {
                st.battery_life_percent
            } else {
                100
            };
            let remaining_minutes =
                if has_battery && !is_plugged_in && st.battery_life_time != u32::MAX {
                    Some(st.battery_life_time / 60)
                } else {
                    None
                };
            BatteryTelemetry {
                has_battery,
                percent,
                is_charging,
                is_plugged_in,
                remaining_minutes,
            }
        }
    }

    pub fn read_network() -> NetworkTelemetry {
        type GetIfTableFn = unsafe extern "system" fn(*mut c_void, *mut u32, i32) -> u32;
        const ERROR_INSUFFICIENT_BUFFER: u32 = 122;
        const IF_TYPE_SOFTWARE_LOOPBACK: u32 = 24;
        const IF_TYPE_IEEE80211: u32 = 71;
        const IF_TYPE_ETHERNET_CSMACD: u32 = 6;
        const IF_OPER_STATUS_OPERATIONAL: u32 = 4;

        // SAFETY: `GetIfTable` in `iphlpapi.dll` is called twice (size probe then bounded buffer
        // read); rows are read with `read_unaligned` within `num_entries` bounded by `buf.len()`.
        let (connected, interface_kind, in_bytes, out_bytes) = unsafe {
            let Ok(iphlp) =
                GetModuleHandleW(w!("iphlpapi.dll")).or_else(|_| LoadLibraryW(w!("iphlpapi.dll")))
            else {
                return NetworkTelemetry {
                    connected: false,
                    rx_kbps: 0.0,
                    tx_kbps: 0.0,
                    interface_kind: "Offline".to_owned(),
                };
            };
            let Some(addr) = GetProcAddress(iphlp, s!("GetIfTable")) else {
                return NetworkTelemetry {
                    connected: false,
                    rx_kbps: 0.0,
                    tx_kbps: 0.0,
                    interface_kind: "Offline".to_owned(),
                };
            };
            let get_if_table: GetIfTableFn = std::mem::transmute(addr);

            let mut size = 0u32;
            let rc1 = get_if_table(std::ptr::null_mut(), &mut size, 0);
            if (rc1 != 0 && rc1 != ERROR_INSUFFICIENT_BUFFER)
                || !(4..=4 * 1024 * 1024).contains(&size)
            {
                return NetworkTelemetry {
                    connected: false,
                    rx_kbps: 0.0,
                    tx_kbps: 0.0,
                    interface_kind: "Offline".to_owned(),
                };
            }
            let mut buf = vec![0u8; size as usize];
            if get_if_table(buf.as_mut_ptr().cast(), &mut size, 0) != 0 {
                return NetworkTelemetry {
                    connected: false,
                    rx_kbps: 0.0,
                    tx_kbps: 0.0,
                    interface_kind: "Offline".to_owned(),
                };
            }
            let num_entries = u32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
            let row_size = size_of::<MibIfRow>();
            let max_rows = (buf.len().saturating_sub(4)) / row_size;
            let count = num_entries.min(max_rows);

            let mut total_in = 0u64;
            let mut total_out = 0u64;
            let mut has_wifi = false;
            let mut has_eth = false;
            let mut any_up = false;

            for i in 0..count {
                let offset = 4 + i * row_size;
                let row_ptr = buf.as_ptr().add(offset).cast::<MibIfRow>();
                let row = std::ptr::read_unaligned(row_ptr);
                if row.dw_type == IF_TYPE_SOFTWARE_LOOPBACK
                    || row.dw_oper_status < IF_OPER_STATUS_OPERATIONAL
                {
                    continue;
                }
                if row.dw_in_octets > 0 || row.dw_out_octets > 0 {
                    any_up = true;
                    if row.dw_type == IF_TYPE_IEEE80211 {
                        has_wifi = true;
                    } else if row.dw_type == IF_TYPE_ETHERNET_CSMACD {
                        has_eth = true;
                    }
                }
                total_in = total_in.wrapping_add(u64::from(row.dw_in_octets));
                total_out = total_out.wrapping_add(u64::from(row.dw_out_octets));
            }

            let kind = if has_wifi {
                "Wi-Fi"
            } else if has_eth {
                "Ethernet"
            } else if any_up {
                "Connected"
            } else {
                "Offline"
            };
            (any_up, kind.to_owned(), total_in, total_out)
        };

        let now = Instant::now();
        let (rx_kbps, tx_kbps) = if let Ok(mut guard) = PREV_NET_SAMPLE.lock() {
            let rates = match *guard {
                Some((prev_in, prev_out, prev_t)) => {
                    let dt = now.duration_since(prev_t).as_secs_f64();
                    if dt > 0.05 {
                        let din = in_bytes.wrapping_sub(prev_in) as f64;
                        let dout = out_bytes.wrapping_sub(prev_out) as f64;
                        ((din / 1024.0 / dt) as f32, (dout / 1024.0 / dt) as f32)
                    } else {
                        (0.0, 0.0)
                    }
                }
                None => (0.0, 0.0),
            };
            *guard = Some((in_bytes, out_bytes, now));
            rates
        } else {
            (0.0, 0.0)
        };

        NetworkTelemetry {
            connected,
            rx_kbps: (rx_kbps.max(0.0) * 10.0).round() / 10.0,
            tx_kbps: (tx_kbps.max(0.0) * 10.0).round() / 10.0,
            interface_kind,
        }
    }

    fn lcd_ioctl_get_brightness() -> Option<u8> {
        type CreateFileWFn = unsafe extern "system" fn(
            *const u16,
            u32,
            u32,
            *const c_void,
            u32,
            u32,
            HANDLE,
        ) -> HANDLE;
        type DeviceIoControlFn = unsafe extern "system" fn(
            HANDLE,
            u32,
            *const c_void,
            u32,
            *mut c_void,
            u32,
            *mut u32,
            *mut c_void,
        ) -> i32;
        type CloseHandleFn = unsafe extern "system" fn(HANDLE) -> i32;

        // SAFETY: Opens standard `\\.\LCD` display device handle, invokes
        // `IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS` into stack-allocated `DisplayBrightness`,
        // and closes the handle immediately.
        unsafe {
            let k32 = GetModuleHandleW(w!("kernel32.dll")).ok()?;
            let create_file: CreateFileWFn =
                std::mem::transmute(GetProcAddress(k32, s!("CreateFileW"))?);
            let dev_ioctl: DeviceIoControlFn =
                std::mem::transmute(GetProcAddress(k32, s!("DeviceIoControl"))?);
            let close_handle: CloseHandleFn =
                std::mem::transmute(GetProcAddress(k32, s!("CloseHandle"))?);

            let path: Vec<u16> = "\\\\.\\LCD"
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let handle = create_file(
                path.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                HANDLE(std::ptr::null_mut()),
            );
            if handle.0 as isize == INVALID_HANDLE_VALUE_RAW || handle.0.is_null() {
                return None;
            }

            let mut out = DisplayBrightness {
                uc_display_policy: 0,
                uc_ac_brightness: 0,
                uc_dc_brightness: 0,
            };
            let mut returned = 0u32;
            let ok = dev_ioctl(
                handle,
                IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS,
                std::ptr::null(),
                0,
                (&mut out as *mut DisplayBrightness).cast(),
                size_of::<DisplayBrightness>() as u32,
                &mut returned,
                std::ptr::null_mut(),
            );
            let _ = close_handle(handle);
            if ok != 0 {
                let power = read_battery();
                let val = if power.is_plugged_in {
                    out.uc_ac_brightness
                } else {
                    out.uc_dc_brightness
                };
                Some(clamp_brightness_percent(val))
            } else {
                None
            }
        }
    }

    fn lcd_ioctl_set_brightness(percent: u8) -> bool {
        type CreateFileWFn = unsafe extern "system" fn(
            *const u16,
            u32,
            u32,
            *const c_void,
            u32,
            u32,
            HANDLE,
        ) -> HANDLE;
        type DeviceIoControlFn = unsafe extern "system" fn(
            HANDLE,
            u32,
            *const c_void,
            u32,
            *mut c_void,
            u32,
            *mut u32,
            *mut c_void,
        ) -> i32;
        type CloseHandleFn = unsafe extern "system" fn(HANDLE) -> i32;

        let clamped = clamp_brightness_percent(percent);
        // SAFETY: Opens `\\.\LCD` handle, writes `DisplayBrightness` with
        // `IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS`, and closes the handle immediately.
        unsafe {
            let Ok(k32) = GetModuleHandleW(w!("kernel32.dll")) else {
                return false;
            };
            let (Some(cf_addr), Some(ioctl_addr), Some(close_addr)) = (
                GetProcAddress(k32, s!("CreateFileW")),
                GetProcAddress(k32, s!("DeviceIoControl")),
                GetProcAddress(k32, s!("CloseHandle")),
            ) else {
                return false;
            };
            let create_file: CreateFileWFn = std::mem::transmute(cf_addr);
            let dev_ioctl: DeviceIoControlFn = std::mem::transmute(ioctl_addr);
            let close_handle: CloseHandleFn = std::mem::transmute(close_addr);

            let path: Vec<u16> = "\\\\.\\LCD"
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let handle = create_file(
                path.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                HANDLE(std::ptr::null_mut()),
            );
            if handle.0 as isize == INVALID_HANDLE_VALUE_RAW || handle.0.is_null() {
                return false;
            }

            let payload = DisplayBrightness {
                uc_display_policy: 0x03, // Apply to both AC & DC policies
                uc_ac_brightness: clamped,
                uc_dc_brightness: clamped,
            };
            let mut returned = 0u32;
            let ok = dev_ioctl(
                handle,
                IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS,
                (&payload as *const DisplayBrightness).cast(),
                size_of::<DisplayBrightness>() as u32,
                std::ptr::null_mut(),
                0,
                &mut returned,
                std::ptr::null_mut(),
            );
            let _ = close_handle(handle);
            ok != 0
        }
    }

    fn ddc_get_brightness() -> Option<u8> {
        type MonitorFromPointFn = unsafe extern "system" fn(WinPoint, u32) -> isize;
        type GetNumPhysFn = unsafe extern "system" fn(isize, *mut u32) -> i32;
        type GetPhysFn = unsafe extern "system" fn(isize, u32, *mut PhysicalMonitor) -> i32;
        type GetBrightFn = unsafe extern "system" fn(HANDLE, *mut u32, *mut u32, *mut u32) -> i32;
        type DestroyPhysFn = unsafe extern "system" fn(u32, *mut PhysicalMonitor) -> i32;

        // SAFETY: Queries primary monitor DDC/CI brightness via `dxva2.dll` and always
        // destroys the enumerated `PhysicalMonitor` handles before returning.
        unsafe {
            let user32 = GetModuleHandleW(w!("user32.dll")).ok()?;
            let dxva2 = GetModuleHandleW(w!("dxva2.dll"))
                .or_else(|_| LoadLibraryW(w!("dxva2.dll")))
                .ok()?;
            let mon_from_pt: MonitorFromPointFn =
                std::mem::transmute(GetProcAddress(user32, s!("MonitorFromPoint"))?);
            let get_num: GetNumPhysFn = std::mem::transmute(GetProcAddress(
                dxva2,
                s!("GetNumberOfPhysicalMonitorsFromHMONITOR"),
            )?);
            let get_phys: GetPhysFn = std::mem::transmute(GetProcAddress(
                dxva2,
                s!("GetPhysicalMonitorsFromHMONITOR"),
            )?);
            let get_bright: GetBrightFn =
                std::mem::transmute(GetProcAddress(dxva2, s!("GetMonitorBrightness"))?);
            let destroy_phys: DestroyPhysFn =
                std::mem::transmute(GetProcAddress(dxva2, s!("DestroyPhysicalMonitors"))?);

            let hmon = mon_from_pt(
                WinPoint { x: 0, y: 0 },
                1, /* MONITOR_DEFAULTTOPRIMARY */
            );
            if hmon == 0 {
                return None;
            }
            let mut count = 0u32;
            if get_num(hmon, &mut count) == 0 || count == 0 {
                return None;
            }
            let mut monitors = vec![
                PhysicalMonitor {
                    h_physical_monitor: HANDLE(std::ptr::null_mut()),
                    sz_physical_monitor_description: [0u16; 128],
                };
                count as usize
            ];
            if get_phys(hmon, count, monitors.as_mut_ptr()) == 0 {
                return None;
            }
            let (mut min_b, mut cur_b, mut max_b) = (0u32, 0u32, 0u32);
            let ok = get_bright(
                monitors[0].h_physical_monitor,
                &mut min_b,
                &mut cur_b,
                &mut max_b,
            );
            let _ = destroy_phys(count, monitors.as_mut_ptr());
            if ok != 0 && max_b > min_b {
                let pct = (((cur_b.saturating_sub(min_b)) as f64 / (max_b - min_b) as f64) * 100.0)
                    .round() as u8;
                Some(clamp_brightness_percent(pct))
            } else {
                None
            }
        }
    }

    fn ddc_set_brightness(percent: u8) -> bool {
        type MonitorFromPointFn = unsafe extern "system" fn(WinPoint, u32) -> isize;
        type GetNumPhysFn = unsafe extern "system" fn(isize, *mut u32) -> i32;
        type GetPhysFn = unsafe extern "system" fn(isize, u32, *mut PhysicalMonitor) -> i32;
        type GetBrightFn = unsafe extern "system" fn(HANDLE, *mut u32, *mut u32, *mut u32) -> i32;
        type SetBrightFn = unsafe extern "system" fn(HANDLE, u32) -> i32;
        type DestroyPhysFn = unsafe extern "system" fn(u32, *mut PhysicalMonitor) -> i32;

        let clamped = clamp_brightness_percent(percent);
        // SAFETY: Sets primary monitor DDC/CI brightness via `dxva2.dll` and destroys handles.
        unsafe {
            let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
                return false;
            };
            let Ok(dxva2) =
                GetModuleHandleW(w!("dxva2.dll")).or_else(|_| LoadLibraryW(w!("dxva2.dll")))
            else {
                return false;
            };
            let (
                Some(mon_addr),
                Some(num_addr),
                Some(phys_addr),
                Some(get_addr),
                Some(set_addr),
                Some(dest_addr),
            ) = (
                GetProcAddress(user32, s!("MonitorFromPoint")),
                GetProcAddress(dxva2, s!("GetNumberOfPhysicalMonitorsFromHMONITOR")),
                GetProcAddress(dxva2, s!("GetPhysicalMonitorsFromHMONITOR")),
                GetProcAddress(dxva2, s!("GetMonitorBrightness")),
                GetProcAddress(dxva2, s!("SetMonitorBrightness")),
                GetProcAddress(dxva2, s!("DestroyPhysicalMonitors")),
            )
            else {
                return false;
            };
            let mon_from_pt: MonitorFromPointFn = std::mem::transmute(mon_addr);
            let get_num: GetNumPhysFn = std::mem::transmute(num_addr);
            let get_phys: GetPhysFn = std::mem::transmute(phys_addr);
            let get_bright: GetBrightFn = std::mem::transmute(get_addr);
            let set_bright: SetBrightFn = std::mem::transmute(set_addr);
            let destroy_phys: DestroyPhysFn = std::mem::transmute(dest_addr);

            let hmon = mon_from_pt(WinPoint { x: 0, y: 0 }, 1);
            if hmon == 0 {
                return false;
            }
            let mut count = 0u32;
            if get_num(hmon, &mut count) == 0 || count == 0 {
                return false;
            }
            let mut monitors = vec![
                PhysicalMonitor {
                    h_physical_monitor: HANDLE(std::ptr::null_mut()),
                    sz_physical_monitor_description: [0u16; 128],
                };
                count as usize
            ];
            if get_phys(hmon, count, monitors.as_mut_ptr()) == 0 {
                return false;
            }
            let (mut min_b, mut cur_b, mut max_b) = (0u32, 0u32, 0u32);
            let mut success = false;
            if get_bright(
                monitors[0].h_physical_monitor,
                &mut min_b,
                &mut cur_b,
                &mut max_b,
            ) != 0
                && max_b >= min_b
            {
                let target = min_b + ((max_b - min_b) * u32::from(clamped) + 50) / 100;
                success = set_bright(monitors[0].h_physical_monitor, target) != 0;
            }
            let _ = destroy_phys(count, monitors.as_mut_ptr());
            success
        }
    }

    pub fn get_brightness() -> Option<u8> {
        lcd_ioctl_get_brightness().or_else(ddc_get_brightness)
    }

    pub fn set_brightness(percent: u8) -> Result<u8, CoreError> {
        let clamped = clamp_brightness_percent(percent);
        if lcd_ioctl_set_brightness(clamped) || ddc_set_brightness(clamped) {
            Ok(clamped)
        } else {
            Err(CoreError::Win32(
                "Display brightness control is not supported on this monitor".to_owned(),
            ))
        }
    }
}

pub fn get_battery_telemetry() -> BatteryTelemetry {
    #[cfg(target_os = "windows")]
    {
        win32_impl::read_battery()
    }
    #[cfg(not(target_os = "windows"))]
    {
        BatteryTelemetry {
            has_battery: false,
            percent: 100,
            is_charging: false,
            is_plugged_in: true,
            remaining_minutes: None,
        }
    }
}

pub fn get_network_telemetry() -> NetworkTelemetry {
    #[cfg(target_os = "windows")]
    {
        win32_impl::read_network()
    }
    #[cfg(not(target_os = "windows"))]
    {
        NetworkTelemetry {
            connected: false,
            rx_kbps: 0.0,
            tx_kbps: 0.0,
            interface_kind: "Offline".to_owned(),
        }
    }
}

pub fn get_screen_brightness() -> Option<u8> {
    #[cfg(target_os = "windows")]
    {
        win32_impl::get_brightness()
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

pub fn set_screen_brightness(percent: u8) -> Result<u8, CoreError> {
    #[cfg(target_os = "windows")]
    {
        win32_impl::set_brightness(percent)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = percent;
        Err(CoreError::Win32("Only supported on Windows".to_owned()))
    }
}

pub fn get_pc_telemetry() -> PcTelemetry {
    let vol = get_system_volume();
    let brightness = get_screen_brightness();

    #[cfg(target_os = "windows")]
    {
        let cpu_percent = (win32_impl::read_cpu_percent() * 10.0).round() / 10.0;
        let (ram_used_gb, ram_total_gb, ram_percent) = win32_impl::read_ram_usage();
        let disks = win32_impl::read_fixed_disks();
        let battery = win32_impl::read_battery();
        let network = win32_impl::read_network();
        PcTelemetry {
            cpu_percent,
            ram_used_gb,
            ram_total_gb,
            ram_percent,
            disks,
            battery,
            network,
            volume_percent: vol.volume_pct,
            muted: vol.muted,
            brightness_percent: brightness,
            brightness_supported: brightness.is_some(),
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        PcTelemetry {
            cpu_percent: 0.0,
            ram_used_gb: 0.0,
            ram_total_gb: 0.0,
            ram_percent: 0,
            disks: Vec::new(),
            battery: get_battery_telemetry(),
            network: NetworkTelemetry {
                connected: false,
                rx_kbps: 0.0,
                tx_kbps: 0.0,
                interface_kind: "Offline".to_owned(),
            },
            volume_percent: vol.volume_pct,
            muted: vol.muted,
            brightness_percent: brightness,
            brightness_supported: brightness.is_some(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_cpu_usage_percent_across_idle_load_saturated_and_zero_delta() {
        // 0% CPU (all kernel delta is idle)
        assert!((compute_cpu_usage_percent(100, 100, 0, 200, 200, 0) - 0.0).abs() < 1e-4);
        // 50% CPU (idle delta = 50, kernel delta = 75, user delta = 25 => total 100, busy 50)
        assert!((compute_cpu_usage_percent(100, 200, 50, 150, 275, 75) - 50.0).abs() < 1e-4);
        // 100% saturated (idle delta = 0, total = 500)
        assert!((compute_cpu_usage_percent(10, 10, 10, 10, 310, 210) - 100.0).abs() < 1e-4);
        // Zero delta safety
        assert_eq!(compute_cpu_usage_percent(50, 50, 50, 50, 50, 50), 0.0);
    }

    #[test]
    fn formats_drive_letters_and_clamps_brightness_percent() {
        assert_eq!(format_drive_letter(0).as_deref(), Some("A:"));
        assert_eq!(format_drive_letter(2).as_deref(), Some("C:"));
        assert_eq!(format_drive_letter(25).as_deref(), Some("Z:"));
        assert_eq!(format_drive_letter(26), None);

        assert_eq!(clamp_brightness_percent(0), 0);
        assert_eq!(clamp_brightness_percent(65), 65);
        assert_eq!(clamp_brightness_percent(100), 100);
        assert_eq!(clamp_brightness_percent(240), 100);
    }
}
