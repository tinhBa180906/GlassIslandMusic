//! Native Windows OSD Replacement via on-demand `WH_KEYBOARD_LL` + Core Audio (`FEAT-3.8.0`).
//! - Intercepts hardware volume keys (`VK_VOLUME_UP`, `VK_VOLUME_DOWN`, `VK_VOLUME_MUTE`) when
//!   `replace_volume_osd` is enabled, swallowing them (`LRESULT(1)`) so the default Windows
//!   Volume OSD never appears, while applying volume/mute directly via `IAudioEndpointVolume`.
//! - Supports toggleable zero-OSD global brightness shortcuts (`Ctrl + Alt + Up/Down`) via the
//!   same lightweight hook, adjusting brightness through the existing WMI/DXVA2 backend.
//! - Zero hooks are installed when both toggles are OFF (`is_hook_active() == false`).
//! - `low_level_keyboard_proc` is strictly non-blocking: it only reads `KBDLLHOOKSTRUCT`,
//!   enqueues an `OsdKeyAction` on a bounded `sync_channel(32)` via `try_send`, and returns.

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tracing::{debug, warn};

use crate::core::CoreError;
use crate::platform::windows::action_hud_monitor::EVENT_NOTCH_HUD;
use crate::platform::windows::pc_telemetry::{get_screen_brightness, set_screen_brightness};
use crate::platform::windows::system_controls::{
    get_system_volume, set_system_volume, toggle_system_mute,
};

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
#[cfg(target_os = "windows")]
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
#[cfg(target_os = "windows")]
use windows::Win32::System::Threading::GetCurrentThreadId;
#[cfg(target_os = "windows")]
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetMessageW, PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx, HHOOK,
    KBDLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP, WM_QUIT, WM_SYSKEYDOWN,
    WM_SYSKEYUP,
};

pub const VK_VOLUME_MUTE: u32 = 0xAD;
pub const VK_VOLUME_DOWN: u32 = 0xAE;
pub const VK_VOLUME_UP: u32 = 0xAF;
pub const VK_UP_KEY: u32 = 0x26;
pub const VK_DOWN_KEY: u32 = 0x28;
#[cfg(target_os = "windows")]
const LLKHF_INJECTED_FLAG: u32 = 0x0000_0010;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OsdKeyAction {
    VolumeUp,
    VolumeDown,
    VolumeMute,
    BrightnessUp,
    BrightnessDown,
}

#[derive(Debug, Clone, Serialize)]
struct OsdHudPayload {
    kind: String,
    title: String,
    detail: Option<String>,
    value: Option<u8>,
    active: Option<bool>,
    muted: Option<bool>,
    accent_hex: Option<String>,
}

/// Pure volume stepping helper matching Windows native `±2%` even-increment behavior,
/// clamped strictly to `0..=100`.
pub fn compute_next_volume_percent(current_percent: u8, delta: i8) -> u8 {
    let cur = i16::from(current_percent.min(100));
    let next = match delta {
        2 => {
            if cur % 2 != 0 {
                cur + 1
            } else {
                cur + 2
            }
        }
        -2 => {
            if cur % 2 != 0 {
                cur - 1
            } else {
                cur - 2
            }
        }
        other => cur + i16::from(other),
    };
    next.clamp(0, 100) as u8
}

/// Pure brightness stepping helper (`±5%`), clamped strictly to `0..=100`.
pub fn compute_next_brightness_percent(current_percent: u8, delta: i8) -> u8 {
    let cur = i16::from(current_percent.min(100));
    (cur + i16::from(delta)).clamp(0, 100) as u8
}

/// Pure key classifier for `WH_KEYBOARD_LL`:
/// - Always ignores injected keys (`is_injected == true`).
/// - Intercepts hardware volume/mute keys when `replace_volume_osd == true`.
/// - Intercepts `Ctrl + Alt + Up/Down` (without Shift) when `brightness_hotkey_enabled == true`.
pub fn classify_osd_key(
    vk_code: u32,
    is_injected: bool,
    ctrl_down: bool,
    alt_down: bool,
    shift_down: bool,
    replace_volume_osd: bool,
    brightness_hotkey_enabled: bool,
) -> Option<OsdKeyAction> {
    if is_injected {
        return None;
    }
    if replace_volume_osd {
        match vk_code {
            VK_VOLUME_UP => return Some(OsdKeyAction::VolumeUp),
            VK_VOLUME_DOWN => return Some(OsdKeyAction::VolumeDown),
            VK_VOLUME_MUTE => return Some(OsdKeyAction::VolumeMute),
            _ => {}
        }
    }
    if brightness_hotkey_enabled && ctrl_down && alt_down && !shift_down {
        match vk_code {
            VK_UP_KEY => return Some(OsdKeyAction::BrightnessUp),
            VK_DOWN_KEY => return Some(OsdKeyAction::BrightnessDown),
            _ => {}
        }
    }
    None
}

static REPLACE_VOLUME_OSD_ENABLED: AtomicBool = AtomicBool::new(false);
static BRIGHTNESS_HOTKEY_ENABLED: AtomicBool = AtomicBool::new(false);
static HOOK_ACTIVE: AtomicBool = AtomicBool::new(false);
static HOOK_THREAD_ID: AtomicU32 = AtomicU32::new(0);

static ACTION_SENDER: OnceLock<Mutex<Option<SyncSender<OsdKeyAction>>>> = OnceLock::new();

fn sender_slot() -> &'static Mutex<Option<SyncSender<OsdKeyAction>>> {
    ACTION_SENDER.get_or_init(|| Mutex::new(None))
}

struct OsdKeyHookManager {
    #[cfg(target_os = "windows")]
    hook_thread: Option<std::thread::JoinHandle<()>>,
    worker_thread: Option<std::thread::JoinHandle<()>>,
}

fn manager_lock() -> &'static Mutex<OsdKeyHookManager> {
    static MANAGER: OnceLock<Mutex<OsdKeyHookManager>> = OnceLock::new();
    MANAGER.get_or_init(|| {
        Mutex::new(OsdKeyHookManager {
            #[cfg(target_os = "windows")]
            hook_thread: None,
            worker_thread: None,
        })
    })
}

/// Returns `true` iff the `WH_KEYBOARD_LL` hook thread is currently installed and active.
pub fn is_hook_active() -> bool {
    HOOK_ACTIVE.load(Ordering::Acquire)
}

#[cfg(target_os = "windows")]
fn is_vk_pressed(vk: i32) -> bool {
    // SAFETY: `GetAsyncKeyState` is a passive read-only Win32 key-state query.
    unsafe { (GetAsyncKeyState(vk) as u16 & 0x8000) != 0 }
}

/// Strictly non-blocking `WH_KEYBOARD_LL` hook procedure.
/// Never performs COM, Core Audio, WMI, Tauri IPC, or blocking I/O.
#[cfg(target_os = "windows")]
unsafe extern "system" fn low_level_keyboard_proc(
    n_code: i32,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    if n_code >= 0 && l_param.0 != 0 {
        let msg = w_param.0 as u32;
        let is_key_down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
        let is_key_up = msg == WM_KEYUP || msg == WM_SYSKEYUP;
        if is_key_down || is_key_up {
            // SAFETY: For `n_code >= 0`, Win32 guarantees `l_param` points to a valid `KBDLLHOOKSTRUCT`.
            let kb = unsafe { &*(l_param.0 as *const KBDLLHOOKSTRUCT) };
            let vk = kb.vkCode;
            let is_injected = (kb.flags.0 & LLKHF_INJECTED_FLAG) != 0;

            let replace_vol = REPLACE_VOLUME_OSD_ENABLED.load(Ordering::Relaxed);
            let bright_hk = BRIGHTNESS_HOTKEY_ENABLED.load(Ordering::Relaxed);

            // Only query modifier state when vk is Up/Down to keep normal typing overhead near zero.
            let (ctrl_down, alt_down, shift_down) =
                if bright_hk && (vk == VK_UP_KEY || vk == VK_DOWN_KEY) {
                    (
                        is_vk_pressed(0x11),
                        is_vk_pressed(0x12),
                        is_vk_pressed(0x10),
                    )
                } else {
                    (false, false, false)
                };

            if let Some(action) = classify_osd_key(
                vk,
                is_injected,
                ctrl_down,
                alt_down,
                shift_down,
                replace_vol,
                bright_hk,
            ) {
                if is_key_down {
                    if let Ok(guard) = sender_slot().try_lock() {
                        if let Some(tx) = guard.as_ref() {
                            let _ = tx.try_send(action);
                        }
                    }
                }
                // Swallow both key-down and key-up so Windows Shell never displays its native OSD.
                return LRESULT(1);
            }
        }
    }
    // SAFETY: Forwarding unhandled events to `CallNextHookEx` is the documented Win32 hook contract.
    unsafe { CallNextHookEx(Some(HHOOK::default()), n_code, w_param, l_param) }
}

fn handle_osd_action(app: &AppHandle, action: OsdKeyAction) {
    match action {
        OsdKeyAction::VolumeUp | OsdKeyAction::VolumeDown => {
            let delta: i8 = if action == OsdKeyAction::VolumeUp {
                2
            } else {
                -2
            };
            let current = get_system_volume();
            if current.muted {
                let _ = toggle_system_mute();
            }
            let next_pct = compute_next_volume_percent(current.volume_pct, delta);
            if let Ok(updated) = set_system_volume(next_pct) {
                let _ = app.emit(
                    EVENT_NOTCH_HUD,
                    OsdHudPayload {
                        kind: "volume".to_owned(),
                        title: if updated.muted {
                            "Muted".to_owned()
                        } else {
                            "Volume".to_owned()
                        },
                        detail: None,
                        value: Some(updated.volume_pct),
                        active: Some(!updated.muted),
                        muted: Some(updated.muted),
                        accent_hex: None,
                    },
                );
            }
        }
        OsdKeyAction::VolumeMute => {
            if let Ok(updated) = toggle_system_mute() {
                let _ = app.emit(
                    EVENT_NOTCH_HUD,
                    OsdHudPayload {
                        kind: "volume".to_owned(),
                        title: if updated.muted {
                            "Muted".to_owned()
                        } else {
                            "Volume".to_owned()
                        },
                        detail: None,
                        value: Some(updated.volume_pct),
                        active: Some(!updated.muted),
                        muted: Some(updated.muted),
                        accent_hex: None,
                    },
                );
            }
        }
        OsdKeyAction::BrightnessUp | OsdKeyAction::BrightnessDown => {
            let delta: i8 = if action == OsdKeyAction::BrightnessUp {
                5
            } else {
                -5
            };
            let current = get_screen_brightness().unwrap_or(50);
            let next_pct = compute_next_brightness_percent(current, delta);
            if let Ok(applied) = set_screen_brightness(next_pct) {
                let _ = app.emit(
                    EVENT_NOTCH_HUD,
                    OsdHudPayload {
                        kind: "brightness".to_owned(),
                        title: "Brightness".to_owned(),
                        detail: None,
                        value: Some(applied),
                        active: Some(true),
                        muted: None,
                        accent_hex: None,
                    },
                );
            }
        }
    }
}

/// Updates the Native OSD Replacement & Zero-OSD Brightness Hotkey toggles.
/// Installs `WH_KEYBOARD_LL` on-demand when either toggle is ON, and cleanly unhooks
/// and terminates both threads when both toggles are OFF.
pub fn configure(
    app: &AppHandle,
    replace_volume_osd: bool,
    brightness_hotkey_enabled: bool,
) -> Result<(), CoreError> {
    REPLACE_VOLUME_OSD_ENABLED.store(replace_volume_osd, Ordering::Release);
    BRIGHTNESS_HOTKEY_ENABLED.store(brightness_hotkey_enabled, Ordering::Release);

    if !replace_volume_osd && !brightness_hotkey_enabled {
        shutdown();
        return Ok(());
    }

    let Ok(mut mgr) = manager_lock().lock() else {
        return Err(CoreError::Internal(
            "OSD hook manager lock poisoned".to_owned(),
        ));
    };

    if HOOK_ACTIVE.load(Ordering::Acquire) {
        return Ok(());
    }

    let (tx, rx) = mpsc::sync_channel::<OsdKeyAction>(32);
    if let Ok(mut slot) = sender_slot().lock() {
        *slot = Some(tx);
    }

    let app_clone = app.clone();
    let worker = std::thread::Builder::new()
        .name("osd-key-worker".to_owned())
        .spawn(move || {
            #[cfg(target_os = "windows")]
            // SAFETY: Initializes COM MTA on this dedicated worker thread; balanced by `CoUninitialize`.
            let com_ok = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };

            while let Ok(action) = rx.recv() {
                handle_osd_action(&app_clone, action);
            }

            #[cfg(target_os = "windows")]
            if com_ok {
                // SAFETY: Balances `CoInitializeEx` on this worker thread before exit.
                unsafe { CoUninitialize() };
            }
            debug!("OSD key worker thread stopped");
        })
        .map_err(|err| CoreError::Win32(format!("Failed to spawn OSD key worker thread: {err}")))?;

    mgr.worker_thread = Some(worker);

    #[cfg(target_os = "windows")]
    {
        let hook_thread = std::thread::Builder::new()
            .name("osd-key-hook".to_owned())
            .spawn(move || {
                // SAFETY: `GetCurrentThreadId` returns the Win32 thread ID of this hook thread.
                let tid = unsafe { GetCurrentThreadId() };
                HOOK_THREAD_ID.store(tid, Ordering::Release);

                // SAFETY: Installs a global `WH_KEYBOARD_LL` hook on this thread's message loop.
                // `UnhookWindowsHookEx` is guaranteed to run before this thread exits.
                let hook_res = unsafe {
                    SetWindowsHookExW(WH_KEYBOARD_LL, Some(low_level_keyboard_proc), None, 0)
                };
                match hook_res {
                    Ok(hhook) => {
                        HOOK_ACTIVE.store(true, Ordering::Release);
                        debug!("WH_KEYBOARD_LL native OSD replacement hook installed");
                        let mut msg = MSG::default();
                        // SAFETY: Standard Win32 message pump terminating on `WM_QUIT` (`<= 0`).
                        while unsafe { GetMessageW(&mut msg, None, 0, 0).0 } > 0 {
                            if msg.message == WM_QUIT {
                                break;
                            }
                        }
                        // SAFETY: Unhooks the live `HHOOK` installed on this thread.
                        let _ = unsafe { UnhookWindowsHookEx(hhook) };
                        debug!("WH_KEYBOARD_LL native OSD replacement hook unhooked");
                    }
                    Err(err) => {
                        warn!(error = %err, "SetWindowsHookExW(WH_KEYBOARD_LL) failed");
                    }
                }
                HOOK_ACTIVE.store(false, Ordering::Release);
                HOOK_THREAD_ID.store(0, Ordering::Release);
            })
            .map_err(|err| {
                CoreError::Win32(format!("Failed to spawn OSD key hook thread: {err}"))
            })?;
        mgr.hook_thread = Some(hook_thread);
    }

    Ok(())
}

/// Cleanly posts `WM_QUIT` to the hook thread, unhooks `WH_KEYBOARD_LL`, and stops the worker thread.
pub fn shutdown() {
    REPLACE_VOLUME_OSD_ENABLED.store(false, Ordering::Release);
    BRIGHTNESS_HOTKEY_ENABLED.store(false, Ordering::Release);

    if let Ok(mut slot) = sender_slot().lock() {
        *slot = None;
    }

    #[cfg(target_os = "windows")]
    {
        let tid = HOOK_THREAD_ID.swap(0, Ordering::AcqRel);
        if tid != 0 {
            // SAFETY: Posts `WM_QUIT` to our own hook thread ID to exit its `GetMessageW` loop.
            let _ = unsafe { PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0)) };
        }
    }

    if let Ok(mut mgr) = manager_lock().lock() {
        #[cfg(target_os = "windows")]
        if let Some(handle) = mgr.hook_thread.take() {
            let _ = handle.join();
        }
        if let Some(handle) = mgr.worker_thread.take() {
            let _ = handle.join();
        }
    }
    HOOK_ACTIVE.store(false, Ordering::Release);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compute_next_volume_percent_steps_by_even_two_and_clamps() {
        assert_eq!(compute_next_volume_percent(50, 2), 52);
        assert_eq!(compute_next_volume_percent(51, 2), 52);
        assert_eq!(compute_next_volume_percent(50, -2), 48);
        assert_eq!(compute_next_volume_percent(51, -2), 50);
        assert_eq!(compute_next_volume_percent(99, 2), 100);
        assert_eq!(compute_next_volume_percent(100, 2), 100);
        assert_eq!(compute_next_volume_percent(1, -2), 0);
        assert_eq!(compute_next_volume_percent(0, -2), 0);
    }

    #[test]
    fn compute_next_brightness_percent_steps_by_five_and_clamps() {
        assert_eq!(compute_next_brightness_percent(50, 5), 55);
        assert_eq!(compute_next_brightness_percent(50, -5), 45);
        assert_eq!(compute_next_brightness_percent(98, 5), 100);
        assert_eq!(compute_next_brightness_percent(100, 5), 100);
        assert_eq!(compute_next_brightness_percent(3, -5), 0);
        assert_eq!(compute_next_brightness_percent(0, -5), 0);
    }

    #[test]
    fn classify_osd_key_respects_toggles_modifiers_and_injected_flag() {
        // Volume keys enabled
        assert_eq!(
            classify_osd_key(VK_VOLUME_UP, false, false, false, false, true, false),
            Some(OsdKeyAction::VolumeUp)
        );
        assert_eq!(
            classify_osd_key(VK_VOLUME_DOWN, false, false, false, false, true, false),
            Some(OsdKeyAction::VolumeDown)
        );
        assert_eq!(
            classify_osd_key(VK_VOLUME_MUTE, false, false, false, false, true, false),
            Some(OsdKeyAction::VolumeMute)
        );

        // Volume keys disabled -> None
        assert_eq!(
            classify_osd_key(VK_VOLUME_UP, false, false, false, false, false, true),
            None
        );

        // Injected keys ALWAYS ignored
        assert_eq!(
            classify_osd_key(VK_VOLUME_UP, true, false, false, false, true, true),
            None
        );
        assert_eq!(
            classify_osd_key(VK_UP_KEY, true, true, true, false, true, true),
            None
        );

        // Brightness hotkeys (Ctrl+Alt+Up/Down without Shift)
        assert_eq!(
            classify_osd_key(VK_UP_KEY, false, true, true, false, false, true),
            Some(OsdKeyAction::BrightnessUp)
        );
        assert_eq!(
            classify_osd_key(VK_DOWN_KEY, false, true, true, false, false, true),
            Some(OsdKeyAction::BrightnessDown)
        );

        // Ctrl+Alt+Shift+Up ignored
        assert_eq!(
            classify_osd_key(VK_UP_KEY, false, true, true, true, true, true),
            None
        );

        // Brightness disabled or missing modifier -> None
        assert_eq!(
            classify_osd_key(VK_UP_KEY, false, true, true, false, true, false),
            None
        );
        assert_eq!(
            classify_osd_key(VK_UP_KEY, false, true, false, false, true, true),
            None
        );

        // Normal typing keys ignored
        assert_eq!(
            classify_osd_key(0x41, false, false, false, false, true, true),
            None
        );
        assert!(!is_hook_active());
    }
}
