//! System-wide Windows Toast Notification Listener using WinRT `UserNotificationListener`.
//! Captures new toast notifications from all installed apps (Zalo, Messenger, Discord, Gmail,
//! Outlook, Browsers, Windows Security, Calendar, etc.) on a lightweight MTA worker thread
//! (`~750ms` cadence) with seed-on-boot deduplication so pre-existing toasts never spam on launch.

use std::collections::HashSet;
use std::sync::RwLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;
use tracing::{debug, warn};

use crate::platform::windows::action_hud_monitor::EVENT_NOTCH_HUD;

const MAX_SEEN_NOTIFICATION_IDS: usize = 512;

static NOTIFICATION_ACCESS_STATUS: RwLock<&'static str> = RwLock::new("pending");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct NotificationHudEvent {
    pub kind: String,
    pub id: u32,
    pub title: String,
    pub detail: Option<String>,
    #[serde(rename = "appName")]
    pub app_name: String,
    pub body: String,
    #[serde(rename = "timestampMs")]
    pub timestamp_ms: u64,
}

fn set_access_status(status: &'static str) {
    if let Ok(mut guard) = NOTIFICATION_ACCESS_STATUS.write() {
        *guard = status;
    }
}

pub fn get_notification_access_status() -> String {
    NOTIFICATION_ACCESS_STATUS
        .read()
        .map(|s| (*s).to_owned())
        .unwrap_or_else(|_| "pending".to_owned())
}

fn collapse_whitespace(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    if input.chars().count() <= max_chars {
        input.to_owned()
    } else if max_chars <= 1 {
        "…".to_owned()
    } else {
        let prefix: String = input.chars().take(max_chars - 1).collect();
        format!("{prefix}…")
    }
}

/// Normalizes whitespace, falls back empty app/title cleanly, and truncates long fields
/// into `(clean_app_name, clean_title, clean_body)`.
pub fn format_notification_payload(
    app_name: &str,
    title: &str,
    body: &str,
) -> (String, String, String) {
    let app_compact = collapse_whitespace(app_name);
    let clean_app = if app_compact.is_empty() {
        "Windows".to_owned()
    } else {
        truncate_chars(&app_compact, 32)
    };

    let title_compact = collapse_whitespace(title);
    let clean_title = if title_compact.is_empty() {
        clean_app.clone()
    } else {
        truncate_chars(&title_compact, 72)
    };

    let body_compact = collapse_whitespace(body);
    let clean_body = truncate_chars(&body_compact, 180);

    (clean_app, clean_title, clean_body)
}

/// Tracks seen Windows notification IDs with boot-seed suppression and bounded memory (`<= 512`).
/// - When `seeded == false`: records `id` without emitting (`false`).
/// - When `seeded == true`: emits (`true`) only for unseen IDs, pruning when `seen_ids` exceeds cap.
pub fn should_emit_notification_id(id: u32, seeded: bool, seen_ids: &mut HashSet<u32>) -> bool {
    if seen_ids.contains(&id) {
        return false;
    }
    if seen_ids.len() >= MAX_SEEN_NOTIFICATION_IDS {
        seen_ids.clear();
    }
    seen_ids.insert(id);
    seeded
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(target_os = "windows")]
fn map_access_status(
    status: windows::UI::Notifications::Management::UserNotificationListenerAccessStatus,
) -> &'static str {
    use windows::UI::Notifications::Management::UserNotificationListenerAccessStatus;
    match status {
        UserNotificationListenerAccessStatus::Allowed => "allowed",
        UserNotificationListenerAccessStatus::Denied => "denied",
        UserNotificationListenerAccessStatus::Unspecified => "pending",
        _ => "unsupported",
    }
}

/// Requests Windows notification listener access on demand (used by Settings "Grant Access").
pub fn request_notification_access() -> String {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
        use windows::UI::Notifications::Management::UserNotificationListener;

        // SAFETY: Initializing COM/WinRT MTA on the calling blocking thread and pairing with
        // `CoUninitialize` before returning is the documented WinRT contract.
        let com_ok = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };

        let status = match UserNotificationListener::Current() {
            Ok(listener) => match listener.RequestAccessAsync().and_then(|op| op.join()) {
                Ok(st) => map_access_status(st),
                Err(_) => match listener.GetAccessStatus() {
                    Ok(st) => map_access_status(st),
                    Err(_) => "unsupported",
                },
            },
            Err(_) => "unsupported",
        };

        if com_ok {
            // SAFETY: Paired with `CoInitializeEx` above.
            unsafe { CoUninitialize() };
        }

        set_access_status(status);
        status.to_owned()
    }
    #[cfg(not(target_os = "windows"))]
    {
        set_access_status("unsupported");
        "unsupported".to_owned()
    }
}

pub fn spawn_notification_monitor(app: AppHandle, cancel: CancellationToken) {
    #[cfg(target_os = "windows")]
    {
        if let Err(err) = std::thread::Builder::new()
            .name("winrt-toast-notification-monitor".to_owned())
            .spawn(move || {
                run_notification_monitor_loop(app, cancel);
            })
        {
            warn!(error = %err, "Failed to spawn Windows notification monitor thread");
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, cancel);
        set_access_status("unsupported");
    }
}

#[cfg(target_os = "windows")]
fn run_notification_monitor_loop(app: AppHandle, cancel: CancellationToken) {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    use windows::UI::Notifications::Management::{
        UserNotificationListener, UserNotificationListenerAccessStatus,
    };
    use windows::UI::Notifications::{KnownNotificationBindings, NotificationKinds};

    // SAFETY: Dedicated background thread initializes COM/WinRT MTA once and balances with
    // `CoUninitialize` before thread exit.
    let com_ok = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };

    let listener = match UserNotificationListener::Current() {
        Ok(l) => l,
        Err(err) => {
            warn!(error = %err, "Windows UserNotificationListener unavailable");
            set_access_status("unsupported");
            if com_ok {
                // SAFETY: Paired with `CoInitializeEx` above.
                unsafe { CoUninitialize() };
            }
            return;
        }
    };

    // Query initial permission status; request once on startup if Unspecified
    let mut access = listener
        .GetAccessStatus()
        .unwrap_or(UserNotificationListenerAccessStatus::Unspecified);
    if access == UserNotificationListenerAccessStatus::Unspecified {
        if let Ok(req) = listener.RequestAccessAsync().and_then(|op| op.join()) {
            access = req;
        }
    }
    set_access_status(map_access_status(access));

    let mut seen_ids: HashSet<u32> = HashSet::with_capacity(64);
    let mut seeded = false;
    let toast_binding_name = KnownNotificationBindings::ToastGeneric().ok();

    debug!(status = %get_notification_access_status(), "Windows toast notification monitor started");

    while !cancel.is_cancelled() {
        if let Ok(current_access) = listener.GetAccessStatus() {
            access = current_access;
            set_access_status(map_access_status(access));
        }

        if access == UserNotificationListenerAccessStatus::Allowed {
            if let Ok(notifications) = listener
                .GetNotificationsAsync(NotificationKinds::Toast)
                .and_then(|op| op.join())
            {
                let count = notifications.Size().unwrap_or(0);
                for idx in 0..count {
                    let Ok(notif) = notifications.GetAt(idx) else {
                        continue;
                    };
                    let Ok(id) = notif.Id() else {
                        continue;
                    };
                    if !should_emit_notification_id(id, seeded, &mut seen_ids) {
                        continue;
                    }

                    let raw_app = notif
                        .AppInfo()
                        .and_then(|info| info.DisplayInfo())
                        .and_then(|disp| disp.DisplayName())
                        .map(|s| s.to_string_lossy())
                        .unwrap_or_default();

                    let mut text_lines: Vec<String> = Vec::new();
                    if let (Some(binding_name), Ok(inner)) =
                        (&toast_binding_name, notif.Notification())
                    {
                        if let Ok(binding) = inner
                            .Visual()
                            .and_then(|visual| visual.GetBinding(binding_name))
                        {
                            if let Ok(elements) = binding.GetTextElements() {
                                let el_count = elements.Size().unwrap_or(0);
                                for e_idx in 0..el_count {
                                    if let Ok(el) = elements.GetAt(e_idx) {
                                        if let Ok(txt) = el.Text() {
                                            let s = txt.to_string_lossy();
                                            let trimmed = s.trim();
                                            if !trimmed.is_empty() {
                                                text_lines.push(trimmed.to_owned());
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    let raw_title = text_lines.first().map(String::as_str).unwrap_or("");
                    let raw_body = if text_lines.len() > 1 {
                        text_lines[1..].join(" · ")
                    } else {
                        String::new()
                    };

                    let (clean_app, clean_title, clean_body) =
                        format_notification_payload(&raw_app, raw_title, &raw_body);
                    let preview_detail = if clean_body.is_empty() {
                        None
                    } else {
                        Some(truncate_chars(&clean_body, 60))
                    };

                    let _ = app.emit(
                        EVENT_NOTCH_HUD,
                        NotificationHudEvent {
                            kind: "notification".to_owned(),
                            id,
                            title: clean_title,
                            detail: preview_detail,
                            app_name: clean_app,
                            body: clean_body,
                            timestamp_ms: now_unix_ms(),
                        },
                    );
                }
                seeded = true;
            }
        }

        std::thread::sleep(Duration::from_millis(750));
    }

    if com_ok {
        // SAFETY: Paired with `CoInitializeEx` above.
        unsafe { CoUninitialize() };
    }
    debug!("Windows toast notification monitor stopped");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_notification_payload_normalizes_whitespace_fallbacks_and_truncates() {
        // Normal multi-line whitespace cleanup
        let (app, title, body) =
            format_notification_payload("  Discord  ", "  New   Message  ", "Line 1\n  Line 2  ");
        assert_eq!(app, "Discord");
        assert_eq!(title, "New Message");
        assert_eq!(body, "Line 1 Line 2");

        // Empty app falls back to "Windows", empty title falls back to clean app name
        let (app2, title2, body2) = format_notification_payload("   ", "  ", "Hello");
        assert_eq!(app2, "Windows");
        assert_eq!(title2, "Windows");
        assert_eq!(body2, "Hello");

        // Long body truncates cleanly with ellipsis
        let long_body = "a".repeat(240);
        let (_, _, trunc_body) = format_notification_payload("Zalo", "Alert", &long_body);
        assert_eq!(trunc_body.chars().count(), 180);
        assert!(trunc_body.ends_with('…'));
    }

    #[test]
    fn should_emit_notification_id_suppresses_seed_dedupes_and_prunes_at_cap() {
        let mut seen = HashSet::new();
        // First-seed suppresses existing notifications
        assert!(!should_emit_notification_id(10, false, &mut seen));
        assert!(seen.contains(&10));

        // After seeding, already-seen ID is suppressed
        assert!(!should_emit_notification_id(10, true, &mut seen));
        // Unseen ID emits once then dedupes
        assert!(should_emit_notification_id(11, true, &mut seen));
        assert!(!should_emit_notification_id(11, true, &mut seen));

        // Bounded pruning when exceeding 512 entries
        for id in 100..(100 + MAX_SEEN_NOTIFICATION_IDS as u32) {
            seen.insert(id);
        }
        assert!(seen.len() >= MAX_SEEN_NOTIFICATION_IDS);
        assert!(should_emit_notification_id(9_999, true, &mut seen));
        assert_eq!(seen.len(), 1);
        assert!(seen.contains(&9_999));
    }
}
