//! Lightweight OS-wide Windows Action Monitor emitting contextual `notch:hud-event`
//! micro-HUDs for Volume, Brightness, Clipboard Copy, Caps Lock, and Charger Plug/Unplug.
//! Polls every `120ms` on a single background thread with zero heap allocations on idle ticks.

use std::time::Duration;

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
    use windows::core::{s, w};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};

    use crate::platform::windows::pc_telemetry::{get_battery_telemetry, get_screen_brightness};
    use crate::platform::windows::system_controls::get_system_volume;

    type GetKeyStateFn = unsafe extern "system" fn(i32) -> i16;
    type GetClipSeqFn = unsafe extern "system" fn() -> u32;
    type IsClipFmtFn = unsafe extern "system" fn(u32) -> i32;
    type OpenClipFn = unsafe extern "system" fn(HWND) -> i32;
    type CloseClipFn = unsafe extern "system" fn() -> i32;
    type GetClipDataFn = unsafe extern "system" fn(u32) -> *mut c_void;
    type GlobalLockFn = unsafe extern "system" fn(*mut c_void) -> *const c_void;
    type GlobalUnlockFn = unsafe extern "system" fn(*mut c_void) -> i32;

    const VK_CAPITAL: i32 = 0x14;
    const CF_BITMAP: u32 = 2;
    const CF_DIB: u32 = 8;
    const CF_UNICODETEXT: u32 = 13;
    const CF_HDROP: u32 = 15;

    let read_capslock = || -> bool {
        // SAFETY: `GetKeyState(VK_CAPITAL)` in `user32.dll` is a read-only toggle-state query.
        unsafe {
            let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
                return false;
            };
            let Some(addr) = GetProcAddress(user32, s!("GetKeyState")) else {
                return false;
            };
            let get_key: GetKeyStateFn = std::mem::transmute(addr);
            (get_key(VK_CAPITAL) & 1) != 0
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
    let mut prev_capslock = read_capslock();
    let mut prev_plugged = get_battery_telemetry().is_plugged_in;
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

        // 4. Caps Lock Toggle
        let cur_caps = read_capslock();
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

        // 5. Charger Plugged / Unplugged (poll every 4th tick ~480ms)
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
        }
    }

    debug!("OS-wide action HUD monitor stopped");
}
