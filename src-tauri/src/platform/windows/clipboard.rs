use std::ffi::c_void;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;
use tracing::{debug, warn};
#[cfg(target_os = "windows")]
use windows::core::{s, w};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::HWND;
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};

use crate::core::{
    CoreError, EventSeverity, IslandSystemEvent, SystemEventType, EVENT_CLIPBOARD_CHANGED,
    EVENT_ISLAND_SYSTEM,
};
use crate::storage::repositories::productivity_v2::{
    hash_clipboard_content, ClipboardRepository, MAX_CLIPBOARD_CHARS,
};
use crate::storage::Database;

const CLIPBOARD_POLL_INTERVAL_MS: u64 = 400;
#[cfg(target_os = "windows")]
const CF_UNICODETEXT: u32 = 13;
#[cfg(target_os = "windows")]
const GMEM_MOVEABLE: u32 = 0x0002;

/// Tracks the last hash written by `write_clipboard_text` so our own copy action never
/// triggers a duplicate capture or redundant `"Copied"` toast.
#[derive(Default)]
pub struct ClipboardSelfEchoGuard {
    last_written_hash: Mutex<Option<String>>,
}

impl ClipboardSelfEchoGuard {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn mark_written(&self, content: &str) {
        let hash = hash_clipboard_content(content);
        if let Ok(mut guard) = self.last_written_hash.lock() {
            *guard = Some(hash);
        }
    }

    pub fn consume_if_self_echo(&self, content: &str) -> bool {
        let hash = hash_clipboard_content(content);
        if let Ok(mut guard) = self.last_written_hash.lock() {
            if guard.as_deref() == Some(hash.as_str()) {
                *guard = None;
                return true;
            }
        }
        false
    }
}

#[cfg(target_os = "windows")]
pub fn clipboard_sequence_number() -> u32 {
    type GetClipboardSequenceNumberFn = unsafe extern "system" fn() -> u32;

    // SAFETY: `user32.dll` is permanently loaded in GUI processes; `GetClipboardSequenceNumber`
    // takes no arguments and returns a `DWORD` sequence counter with zero memory side effects.
    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
            return 0;
        };
        let Some(proc_addr) = GetProcAddress(user32, s!("GetClipboardSequenceNumber")) else {
            return 0;
        };
        let get_seq: GetClipboardSequenceNumberFn = std::mem::transmute(proc_addr);
        get_seq()
    }
}

#[cfg(not(target_os = "windows"))]
pub fn clipboard_sequence_number() -> u32 {
    0
}

#[cfg(target_os = "windows")]
pub fn read_clipboard_text() -> Option<String> {
    type OpenClipboardFn = unsafe extern "system" fn(HWND) -> i32;
    type CloseClipboardFn = unsafe extern "system" fn() -> i32;
    type GetClipboardDataFn = unsafe extern "system" fn(u32) -> *mut c_void;
    type GlobalLockFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;
    type GlobalUnlockFn = unsafe extern "system" fn(*mut c_void) -> i32;

    // SAFETY: All Win32 clipboard & global memory functions are dynamically resolved from
    // `user32.dll` and `kernel32.dll` with their documented `extern "system"` ABIs.
    // `OpenClipboard` is always paired with `CloseClipboard`, and `GlobalLock` is paired with
    // `GlobalUnlock` before closing. We cap UTF-16 scanning at `MAX_CLIPBOARD_CHARS + 1`.
    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else {
            return None;
        };
        let Ok(kernel32) = GetModuleHandleW(w!("kernel32.dll")) else {
            return None;
        };

        let open_clipboard: OpenClipboardFn =
            std::mem::transmute(GetProcAddress(user32, s!("OpenClipboard"))?);
        let close_clipboard: CloseClipboardFn =
            std::mem::transmute(GetProcAddress(user32, s!("CloseClipboard"))?);
        let get_clipboard_data: GetClipboardDataFn =
            std::mem::transmute(GetProcAddress(user32, s!("GetClipboardData"))?);
        let global_lock: GlobalLockFn =
            std::mem::transmute(GetProcAddress(kernel32, s!("GlobalLock"))?);
        let global_unlock: GlobalUnlockFn =
            std::mem::transmute(GetProcAddress(kernel32, s!("GlobalUnlock"))?);

        if open_clipboard(HWND(std::ptr::null_mut())) == 0 {
            return None;
        }

        let handle = get_clipboard_data(CF_UNICODETEXT);
        let result = if !handle.is_null() {
            let ptr = global_lock(handle) as *const u16;
            if !ptr.is_null() {
                let mut len = 0usize;
                let max_scan = MAX_CLIPBOARD_CHARS + 1;
                while len < max_scan && *ptr.add(len) != 0 {
                    len += 1;
                }
                let text = if len > 0 && len <= MAX_CLIPBOARD_CHARS {
                    let slice = std::slice::from_raw_parts(ptr, len);
                    Some(String::from_utf16_lossy(slice))
                } else {
                    None
                };
                let _ = global_unlock(handle);
                text
            } else {
                None
            }
        } else {
            None
        };

        let _ = close_clipboard();
        result
    }
}

#[cfg(not(target_os = "windows"))]
pub fn read_clipboard_text() -> Option<String> {
    None
}

#[cfg(target_os = "windows")]
pub fn write_clipboard_text(text: &str) -> Result<(), String> {
    type OpenClipboardFn = unsafe extern "system" fn(HWND) -> i32;
    type CloseClipboardFn = unsafe extern "system" fn() -> i32;
    type EmptyClipboardFn = unsafe extern "system" fn() -> i32;
    type SetClipboardDataFn = unsafe extern "system" fn(u32, *mut c_void) -> *mut c_void;
    type GlobalAllocFn = unsafe extern "system" fn(u32, usize) -> *mut c_void;
    type GlobalLockFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;
    type GlobalUnlockFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type GlobalFreeFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;

    let utf16: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let byte_len = utf16.len() * std::mem::size_of::<u16>();

    // SAFETY: Standard Win32 `CF_UNICODETEXT` clipboard write protocol: allocate `GMEM_MOVEABLE`,
    // copy NUL-terminated UTF-16 buffer into locked memory, unlock, then hand ownership to
    // `SetClipboardData`. On failure, free `hmem` and always close the clipboard.
    unsafe {
        let user32 = GetModuleHandleW(w!("user32.dll"))
            .map_err(|err| format!("user32.dll unavailable: {err}"))?;
        let kernel32 = GetModuleHandleW(w!("kernel32.dll"))
            .map_err(|err| format!("kernel32.dll unavailable: {err}"))?;

        let open_clipboard: OpenClipboardFn = std::mem::transmute(
            GetProcAddress(user32, s!("OpenClipboard"))
                .ok_or_else(|| "OpenClipboard symbol missing".to_owned())?,
        );
        let close_clipboard: CloseClipboardFn = std::mem::transmute(
            GetProcAddress(user32, s!("CloseClipboard"))
                .ok_or_else(|| "CloseClipboard symbol missing".to_owned())?,
        );
        let empty_clipboard: EmptyClipboardFn = std::mem::transmute(
            GetProcAddress(user32, s!("EmptyClipboard"))
                .ok_or_else(|| "EmptyClipboard symbol missing".to_owned())?,
        );
        let set_clipboard_data: SetClipboardDataFn = std::mem::transmute(
            GetProcAddress(user32, s!("SetClipboardData"))
                .ok_or_else(|| "SetClipboardData symbol missing".to_owned())?,
        );
        let global_alloc: GlobalAllocFn = std::mem::transmute(
            GetProcAddress(kernel32, s!("GlobalAlloc"))
                .ok_or_else(|| "GlobalAlloc symbol missing".to_owned())?,
        );
        let global_lock: GlobalLockFn = std::mem::transmute(
            GetProcAddress(kernel32, s!("GlobalLock"))
                .ok_or_else(|| "GlobalLock symbol missing".to_owned())?,
        );
        let global_unlock: GlobalUnlockFn = std::mem::transmute(
            GetProcAddress(kernel32, s!("GlobalUnlock"))
                .ok_or_else(|| "GlobalUnlock symbol missing".to_owned())?,
        );
        let global_free: GlobalFreeFn = std::mem::transmute(
            GetProcAddress(kernel32, s!("GlobalFree"))
                .ok_or_else(|| "GlobalFree symbol missing".to_owned())?,
        );

        let hmem = global_alloc(GMEM_MOVEABLE, byte_len);
        if hmem.is_null() {
            return Err("GlobalAlloc failed for clipboard text".to_owned());
        }

        let dst = global_lock(hmem) as *mut u16;
        if dst.is_null() {
            let _ = global_free(hmem);
            return Err("GlobalLock failed for clipboard text".to_owned());
        }
        std::ptr::copy_nonoverlapping(utf16.as_ptr(), dst, utf16.len());
        let _ = global_unlock(hmem);

        if open_clipboard(HWND(std::ptr::null_mut())) == 0 {
            let _ = global_free(hmem);
            return Err("OpenClipboard failed (clipboard busy)".to_owned());
        }

        let _ = empty_clipboard();
        let set_ok = !set_clipboard_data(CF_UNICODETEXT, hmem).is_null();
        let _ = close_clipboard();

        if !set_ok {
            let _ = global_free(hmem);
            return Err("SetClipboardData failed".to_owned());
        }
        Ok(())
    }
}

#[cfg(not(target_os = "windows"))]
pub fn write_clipboard_text(_text: &str) -> Result<(), String> {
    Err("Clipboard write is only supported on Windows".to_owned())
}

/// Spawns a lightweight 400ms Win32 clipboard sequence watcher.
/// Never logs clipboard contents; suppresses self-echo writes cleanly.
pub fn spawn_clipboard_watcher(
    app: AppHandle,
    db: Arc<Database>,
    echo_guard: Arc<ClipboardSelfEchoGuard>,
    cancel: CancellationToken,
) -> Result<std::thread::JoinHandle<()>, CoreError> {
    std::thread::Builder::new()
        .name("island-clipboard-watcher".to_owned())
        .spawn(move || {
            let mut last_seq = clipboard_sequence_number();
            debug!("Win32 clipboard sequence watcher started");

            while !cancel.is_cancelled() {
                std::thread::sleep(Duration::from_millis(CLIPBOARD_POLL_INTERVAL_MS));
                if cancel.is_cancelled() {
                    break;
                }

                let seq = clipboard_sequence_number();
                if seq == 0 || seq == last_seq {
                    continue;
                }
                last_seq = seq;

                let Some(text) = read_clipboard_text() else {
                    continue;
                };
                if echo_guard.consume_if_self_echo(&text) {
                    continue;
                }

                match ClipboardRepository::new(&db).record_capture(&text) {
                    Ok(Some(item)) => {
                        if let Err(err) = app.emit(EVENT_CLIPBOARD_CHANGED, &item) {
                            warn!(error = %err, "Failed to emit clipboard:changed event");
                        }
                        let _ = app.emit(
                            EVENT_ISLAND_SYSTEM,
                            IslandSystemEvent {
                                kind: SystemEventType::SplitPillToast,
                                message: Some("Copied".to_owned()),
                                severity: Some(EventSeverity::Info),
                            },
                        );
                    }
                    Ok(None) => {}
                    Err(err) => {
                        warn!(error = %err, "Failed to persist clipboard item");
                    }
                }
            }

            debug!("Win32 clipboard sequence watcher stopped");
        })
        .map_err(|err| CoreError::Win32(format!("Failed to spawn clipboard watcher: {err}")))
}
