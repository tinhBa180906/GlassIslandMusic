#[cfg(target_os = "windows")]
use std::sync::atomic::{AtomicUsize, Ordering};
#[cfg(target_os = "windows")]
use std::sync::{Arc, RwLock};

#[cfg(target_os = "windows")]
use tauri::{AppHandle, Emitter, Manager};
#[cfg(target_os = "windows")]
use tokio_util::sync::CancellationToken;
#[cfg(target_os = "windows")]
use tracing::{debug, warn};
#[cfg(target_os = "windows")]
use windows::core::PCWSTR;
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
#[cfg(target_os = "windows")]
use windows::Win32::System::Power::{
    GetSystemPowerStatus, RegisterPowerSettingNotification, UnregisterPowerSettingNotification,
    POWERBROADCAST_SETTING, SYSTEM_POWER_STATUS,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::RemoteDesktop::{
    WTSRegisterSessionNotification, WTSUnRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::SystemServices::GUID_CONSOLE_DISPLAY_STATE;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetWindowLongPtrW,
    MsgWaitForMultipleObjects, PeekMessageW, RegisterClassW, SetWindowLongPtrW, TranslateMessage,
    UnregisterClassW, GWLP_USERDATA, HWND_MESSAGE, MSG, PBT_APMPOWERSTATUSCHANGE,
    PBT_POWERSETTINGCHANGE, PM_REMOVE, QS_ALLINPUT, REGISTER_NOTIFICATION_FLAGS, WINDOW_EX_STYLE,
    WINDOW_STYLE, WM_DISPLAYCHANGE, WM_POWERBROADCAST, WM_WTSSESSION_CHANGE, WNDCLASSW,
    WTS_SESSION_LOCK, WTS_SESSION_UNLOCK,
};

use crate::core::GlassMode;
#[cfg(target_os = "windows")]
use crate::core::{
    CoreError, EventSeverity, IslandSystemEvent, SystemEventType, EVENT_ISLAND_SYSTEM,
};
#[cfg(target_os = "windows")]
use crate::platform::windows::runtime_flags::PlatformRuntimeFlags;
#[cfg(target_os = "windows")]
use crate::platform::windows::win32_window::{
    configure_island_window_for_monitor, hwnd_from_raw, set_window_visible_no_activate,
};

/// Evaluates whether Battery Saver transitions should auto-toggle Eco Mode (`FR-B05`).
/// Returns `Some(true)` to engage Eco Mode, `Some(false)` to restore Liquid Glass,
/// or `None` when the user explicitly locked `GlassMode::Liquid` or `GlassMode::Eco`.
pub fn evaluate_eco_auto_toggle(battery_saver: bool, glass_mode: GlassMode) -> Option<bool> {
    match glass_mode {
        GlassMode::Auto => Some(battery_saver),
        GlassMode::Liquid | GlassMode::Eco => None,
    }
}

#[cfg(target_os = "windows")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PowerSessionEvent {
    SessionLockChanged(bool),
    DisplayOffChanged(bool),
    BatterySaverChanged(bool),
    DisplayChanged,
}

#[cfg(target_os = "windows")]
type PowerEventCallback = Arc<dyn Fn(PowerSessionEvent) + Send + Sync>;

#[cfg(target_os = "windows")]
struct MessageWindowContext {
    runtime_flags: Arc<PlatformRuntimeFlags>,
    on_event: PowerEventCallback,
}

#[cfg(target_os = "windows")]
static CLASS_COUNTER: AtomicUsize = AtomicUsize::new(1);

#[cfg(target_os = "windows")]
fn query_battery_saver_active() -> bool {
    let mut status = SYSTEM_POWER_STATUS::default();
    // SAFETY: `status` is a valid stack-allocated out-parameter for GetSystemPowerStatus.
    if unsafe { GetSystemPowerStatus(&mut status) }.is_ok() {
        status.SystemStatusFlag == 1
    } else {
        false
    }
}

#[cfg(target_os = "windows")]
pub fn spawn_power_session_watcher(
    app_handle: AppHandle,
    island_hwnd_raw: isize,
    runtime_flags: Arc<PlatformRuntimeFlags>,
    glass_mode: Arc<RwLock<GlassMode>>,
    cancel: CancellationToken,
) -> Result<std::thread::JoinHandle<()>, CoreError> {
    let flags_for_cb = Arc::clone(&runtime_flags);
    let callback: PowerEventCallback = Arc::new(move |evt| {
        let island_hwnd = hwnd_from_raw(island_hwnd_raw);
        match evt {
            PowerSessionEvent::SessionLockChanged(_) | PowerSessionEvent::DisplayOffChanged(_) => {
                let should_show = !flags_for_cb.should_hide_island();
                if let Err(err) = set_window_visible_no_activate(island_hwnd, should_show) {
                    warn!(error = %err, "Failed to sync island visibility on power/session change");
                }
            }
            PowerSessionEvent::DisplayChanged => {
                let (target_monitor_id, top_margin_px) =
                    if let Some(state) = app_handle.try_state::<crate::AppState>() {
                        let prefs = crate::commands::window::hydrate_startup_preferences(&state.db);
                        (prefs.target_monitor_id, prefs.top_margin_px)
                    } else {
                        ("PRIMARY".to_owned(), 8)
                    };

                if let Err(err) = configure_island_window_for_monitor(
                    island_hwnd,
                    &target_monitor_id,
                    top_margin_px,
                ) {
                    warn!(error = %err, "Failed to re-center island on WM_DISPLAYCHANGE");
                }

                let payload = IslandSystemEvent {
                    kind: SystemEventType::GlassModeFallback,
                    message: Some("Display configuration updated".to_owned()),
                    severity: Some(EventSeverity::Info),
                };
                if let Err(err) = app_handle.emit(EVENT_ISLAND_SYSTEM, payload) {
                    warn!(error = %err, "Failed to emit display-change system event");
                }
            }
            PowerSessionEvent::BatterySaverChanged(active) => {
                let current_mode = glass_mode.read().map(|g| *g).unwrap_or(GlassMode::Auto);
                let Some(eco_active) = evaluate_eco_auto_toggle(active, current_mode) else {
                    return;
                };
                let message = if eco_active {
                    "Windows Battery Saver active — switching to Eco Mode"
                } else {
                    "Windows Battery Saver off — restoring Auto Glass Mode"
                };
                let payload = IslandSystemEvent {
                    kind: SystemEventType::GlassModeFallback,
                    message: Some(message.to_owned()),
                    severity: Some(if eco_active {
                        EventSeverity::Warn
                    } else {
                        EventSeverity::Info
                    }),
                };
                if let Err(err) = app_handle.emit(EVENT_ISLAND_SYSTEM, payload) {
                    warn!(error = %err, "Failed to emit battery saver glass fallback event");
                }
            }
        }
    });

    spawn_power_session_watcher_with_callback(runtime_flags, cancel, callback)
}

#[cfg(target_os = "windows")]
pub fn spawn_power_session_watcher_with_callback(
    runtime_flags: Arc<PlatformRuntimeFlags>,
    cancel: CancellationToken,
    on_event: PowerEventCallback,
) -> Result<std::thread::JoinHandle<()>, CoreError> {
    let initial_battery_saver = query_battery_saver_active();
    runtime_flags.set_battery_saver(initial_battery_saver);

    std::thread::Builder::new()
        .name("island-power-session".to_owned())
        .spawn(move || {
            if let Err(err) = run_message_window_loop(runtime_flags, cancel, on_event) {
                warn!(error = %err, "Power/session message-only window exited with error");
            }
        })
        .map_err(|err| CoreError::Win32(format!("Failed to spawn power/session watcher: {err}")))
}

#[cfg(target_os = "windows")]
fn run_message_window_loop(
    runtime_flags: Arc<PlatformRuntimeFlags>,
    cancel: CancellationToken,
    on_event: PowerEventCallback,
) -> Result<(), CoreError> {
    let class_id = CLASS_COUNTER.fetch_add(1, Ordering::Relaxed);
    let class_name_wide: Vec<u16> = format!("GlassIslandPowerMsgWnd_{class_id}\0")
        .encode_utf16()
        .collect();

    // SAFETY: `GetModuleHandleW(None)` returns the current executable module handle.
    let hinstance = unsafe { GetModuleHandleW(None) }
        .map_err(|err| CoreError::Win32(format!("GetModuleHandleW failed: {err}")))?;

    let wnd_class = WNDCLASSW {
        lpfnWndProc: Some(power_wnd_proc),
        hInstance: hinstance.into(),
        lpszClassName: PCWSTR(class_name_wide.as_ptr()),
        ..Default::default()
    };

    // SAFETY: `wnd_class` holds a valid static wndproc and null-terminated UTF-16 class name.
    let atom = unsafe { RegisterClassW(&wnd_class) };
    if atom == 0 {
        return Err(CoreError::Win32(
            "RegisterClassW failed for power/session message window".to_owned(),
        ));
    }

    // SAFETY: Creates a hidden message-only window (`HWND_MESSAGE`) owned by this thread.
    let msg_hwnd = unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            PCWSTR(class_name_wide.as_ptr()),
            PCWSTR::null(),
            WINDOW_STYLE(0),
            0,
            0,
            0,
            0,
            Some(HWND_MESSAGE),
            None,
            Some(hinstance.into()),
            None,
        )
    }
    .map_err(|err| {
        // SAFETY: Unregister class on creation failure to avoid leaking the window class atom.
        unsafe {
            let _ = UnregisterClassW(PCWSTR(class_name_wide.as_ptr()), Some(hinstance.into()));
        }
        CoreError::Win32(format!("CreateWindowExW(HWND_MESSAGE) failed: {err}"))
    })?;

    let ctx = Box::new(MessageWindowContext {
        runtime_flags,
        on_event,
    });
    let ctx_ptr = Box::into_raw(ctx);

    // SAFETY: `ctx_ptr` remains alive until after `DestroyWindow(msg_hwnd)` below, and is only
    // dereferenced inside `power_wnd_proc` on this exact thread.
    unsafe {
        SetWindowLongPtrW(msg_hwnd, GWLP_USERDATA, ctx_ptr as isize);
    }

    // SAFETY: Registers WTS session lock/unlock notifications for our valid `msg_hwnd`.
    let wts_registered =
        unsafe { WTSRegisterSessionNotification(msg_hwnd, NOTIFY_FOR_THIS_SESSION).is_ok() };
    if !wts_registered {
        warn!("WTSRegisterSessionNotification failed; session lock detection degraded");
    }

    // SAFETY: Registers console display power state notifications for our valid `msg_hwnd`.
    let power_notify = unsafe {
        RegisterPowerSettingNotification(
            windows::Win32::Foundation::HANDLE(msg_hwnd.0),
            &GUID_CONSOLE_DISPLAY_STATE,
            REGISTER_NOTIFICATION_FLAGS(0),
        )
    }
    .ok();

    debug!("Power & session message-only window started");

    let mut msg = MSG::default();
    while !cancel.is_cancelled() {
        // SAFETY: `MsgWaitForMultipleObjects` wakes immediately on any window message or after 50ms
        // so `cancel.is_cancelled()` terminates the loop promptly without hangs.
        unsafe {
            let _ = MsgWaitForMultipleObjects(None, false, 50, QS_ALLINPUT);
            while PeekMessageW(&mut msg, Some(msg_hwnd), 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    // Deterministic cleanup in reverse order of registration
    if let Some(handle) = power_notify {
        // SAFETY: `handle` was returned by `RegisterPowerSettingNotification` above.
        unsafe {
            let _ = UnregisterPowerSettingNotification(handle);
        }
    }
    if wts_registered {
        // SAFETY: `msg_hwnd` was registered with `WTSRegisterSessionNotification` above.
        unsafe {
            let _ = WTSUnRegisterSessionNotification(msg_hwnd);
        }
    }

    // SAFETY: Clear GWLP_USERDATA before destroying the window, then reclaim `Box<MessageWindowContext>`.
    unsafe {
        SetWindowLongPtrW(msg_hwnd, GWLP_USERDATA, 0);
        let _ = DestroyWindow(msg_hwnd);
        let _ = UnregisterClassW(PCWSTR(class_name_wide.as_ptr()), Some(hinstance.into()));
        drop(Box::from_raw(ctx_ptr));
    }

    debug!("Power & session message-only window stopped cleanly");
    Ok(())
}

// SAFETY: Win32 window procedure invoked exclusively on the `island-power-session` OS thread
// that owns `msg_hwnd` and its `MessageWindowContext`.
#[cfg(target_os = "windows")]
unsafe extern "system" fn power_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: `GWLP_USERDATA` is either 0 or the valid `MessageWindowContext` pointer owned by
    // `run_message_window_loop` on this exact thread.
    let ptr = unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) } as *const MessageWindowContext;
    if !ptr.is_null() {
        // SAFETY: `ptr` is non-null, properly aligned, and valid for the lifetime of `msg_hwnd`.
        let ctx = unsafe { &*ptr };
        match msg {
            WM_WTSSESSION_CHANGE => {
                let code = wparam.0 as u32;
                if code == WTS_SESSION_LOCK {
                    if !ctx.runtime_flags.is_session_locked() {
                        ctx.runtime_flags.set_session_locked(true);
                        (ctx.on_event)(PowerSessionEvent::SessionLockChanged(true));
                    }
                } else if code == WTS_SESSION_UNLOCK && ctx.runtime_flags.is_session_locked() {
                    ctx.runtime_flags.set_session_locked(false);
                    (ctx.on_event)(PowerSessionEvent::SessionLockChanged(false));
                }
            }
            WM_POWERBROADCAST => {
                let event_type = wparam.0 as u32;
                if event_type == PBT_APMPOWERSTATUSCHANGE {
                    let active = query_battery_saver_active();
                    if active != ctx.runtime_flags.is_battery_saver() {
                        ctx.runtime_flags.set_battery_saver(active);
                        (ctx.on_event)(PowerSessionEvent::BatterySaverChanged(active));
                    }
                } else if event_type == PBT_POWERSETTINGCHANGE && lparam.0 != 0 {
                    // SAFETY: Windows guarantees `lparam` points to a valid `POWERBROADCAST_SETTING`
                    // during `PBT_POWERSETTINGCHANGE` dispatch.
                    let setting = unsafe { &*(lparam.0 as *const POWERBROADCAST_SETTING) };
                    if setting.PowerSetting == GUID_CONSOLE_DISPLAY_STATE && setting.DataLength >= 1
                    {
                        let display_off = setting.Data[0] == 0;
                        if display_off != ctx.runtime_flags.is_display_off() {
                            ctx.runtime_flags.set_display_off(display_off);
                            (ctx.on_event)(PowerSessionEvent::DisplayOffChanged(display_off));
                        }
                    }
                }
            }
            WM_DISPLAYCHANGE => {
                (ctx.on_event)(PowerSessionEvent::DisplayChanged);
            }
            _ => {}
        }
    }

    // SAFETY: Standard Win32 default window procedure fallback.
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn evaluates_eco_auto_toggle_for_all_glass_modes() {
        assert_eq!(evaluate_eco_auto_toggle(true, GlassMode::Auto), Some(true));
        assert_eq!(
            evaluate_eco_auto_toggle(false, GlassMode::Auto),
            Some(false)
        );
        assert_eq!(evaluate_eco_auto_toggle(true, GlassMode::Liquid), None);
        assert_eq!(evaluate_eco_auto_toggle(false, GlassMode::Liquid), None);
        assert_eq!(evaluate_eco_auto_toggle(true, GlassMode::Eco), None);
        assert_eq!(evaluate_eco_auto_toggle(false, GlassMode::Eco), None);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn power_message_window_shuts_down_cleanly_on_cancel() {
        let flags = Arc::new(PlatformRuntimeFlags::new());
        let cancel = CancellationToken::new();
        let cb: PowerEventCallback = Arc::new(|_| {});

        let handle = spawn_power_session_watcher_with_callback(flags, cancel.clone(), cb)
            .expect("spawn power/session message window");

        std::thread::sleep(std::time::Duration::from_millis(60));
        let start = Instant::now();
        cancel.cancel();

        handle.join().expect("power watcher thread exited cleanly");
        assert!(
            start.elapsed() < std::time::Duration::from_secs(1),
            "power watcher should exit within < 1s after cancellation"
        );
    }
}
