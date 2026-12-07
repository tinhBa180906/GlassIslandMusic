use std::ffi::c_void;
use std::path::Path;

use serde::{Deserialize, Serialize};
#[cfg(target_os = "windows")]
use windows::core::{s, w};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::HWND;
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};

use crate::core::CoreError;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ShelfFileItem {
    pub path: String,
    pub name: String,
    pub extension: String,
    pub size_bytes: u64,
    pub is_dir: bool,
    pub category: String,
}

pub fn classify_file_category(extension: &str, is_dir: bool) -> &'static str {
    if is_dir {
        return "folder";
    }
    match extension.trim().to_ascii_lowercase().as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "ico" | "avif" => "image",
        "mp3" | "wav" | "flac" | "ogg" | "m4a" | "aac" | "opus" => "audio",
        "mp4" | "mkv" | "webm" | "mov" | "avi" => "video",
        "pdf" | "doc" | "docx" | "txt" | "md" | "rtf" | "xls" | "xlsx" | "ppt" | "pptx" | "csv" => {
            "document"
        }
        "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "json" | "toml" | "yaml" | "yml" | "html"
        | "css" | "sql" | "c" | "cpp" | "h" | "go" | "java" | "sh" | "ps1" => "code",
        "zip" | "rar" | "7z" | "tar" | "gz" | "xz" => "archive",
        _ => "other",
    }
}

pub fn inspect_shelf_files(paths: &[String]) -> Vec<ShelfFileItem> {
    let mut items = Vec::new();
    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = Path::new(trimmed);
        let Ok(meta) = std::fs::metadata(path) else {
            continue;
        };
        let is_dir = meta.is_dir();
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(trimmed)
            .to_owned();
        let extension = if is_dir {
            String::new()
        } else {
            path.extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
        };
        let category = classify_file_category(&extension, is_dir).to_owned();
        items.push(ShelfFileItem {
            path: trimmed.to_owned(),
            name,
            extension,
            size_bytes: if is_dir { 0 } else { meta.len() },
            is_dir,
            category,
        });
    }
    items
}

#[repr(C)]
struct DropFilesHeader {
    p_files: u32,
    pt_x: i32,
    pt_y: i32,
    f_nc: i32,
    f_wide: i32,
}

/// Builds the exact Win32 `CF_HDROP` (`DROPFILES` + double-NUL-terminated UTF-16 path list) payload.
pub fn build_cf_hdrop_payload(paths: &[String]) -> Vec<u8> {
    let header_size = std::mem::size_of::<DropFilesHeader>();
    let header = DropFilesHeader {
        p_files: header_size as u32,
        pt_x: 0,
        pt_y: 0,
        f_nc: 0,
        f_wide: 1,
    };

    let mut utf16_units: Vec<u16> = Vec::new();
    for p in paths {
        utf16_units.extend(p.encode_utf16());
        utf16_units.push(0);
    }
    utf16_units.push(0); // Double-NUL terminator

    let mut out = Vec::with_capacity(header_size + utf16_units.len() * 2);
    // SAFETY: `DropFilesHeader` is `#[repr(C)]` POD of 5 integers (20 bytes) with no padding.
    let header_bytes = unsafe {
        std::slice::from_raw_parts(
            (&header as *const DropFilesHeader).cast::<u8>(),
            header_size,
        )
    };
    out.extend_from_slice(header_bytes);
    for unit in utf16_units {
        out.extend_from_slice(&unit.to_le_bytes());
    }
    out
}

#[cfg(target_os = "windows")]
const CF_HDROP: u32 = 15;
#[cfg(target_os = "windows")]
const GMEM_MOVEABLE: u32 = 0x0002;

#[cfg(target_os = "windows")]
pub fn copy_files_to_clipboard_hdrop(paths: &[String]) -> Result<usize, CoreError> {
    let valid: Vec<String> = paths
        .iter()
        .map(|p| p.trim().to_owned())
        .filter(|p| !p.is_empty() && Path::new(p).exists())
        .collect();
    if valid.is_empty() {
        return Err(CoreError::Validation(
            "No existing files to copy to clipboard".to_owned(),
        ));
    }

    let payload = build_cf_hdrop_payload(&valid);

    type OpenClipboardFn = unsafe extern "system" fn(HWND) -> i32;
    type CloseClipboardFn = unsafe extern "system" fn() -> i32;
    type EmptyClipboardFn = unsafe extern "system" fn() -> i32;
    type SetClipboardDataFn = unsafe extern "system" fn(u32, *mut c_void) -> *mut c_void;
    type GlobalAllocFn = unsafe extern "system" fn(u32, usize) -> *mut c_void;
    type GlobalLockFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;
    type GlobalUnlockFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type GlobalFreeFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;

    // SAFETY: Standard Win32 `CF_HDROP` clipboard write protocol; `hmem` is freed on failure and
    // `CloseClipboard` is always paired with `OpenClipboard`.
    unsafe {
        let user32 = GetModuleHandleW(w!("user32.dll"))
            .map_err(|err| CoreError::Win32(format!("user32.dll missing: {err}")))?;
        let kernel32 = GetModuleHandleW(w!("kernel32.dll"))
            .map_err(|err| CoreError::Win32(format!("kernel32.dll missing: {err}")))?;

        let open_clipboard: OpenClipboardFn = std::mem::transmute(
            GetProcAddress(user32, s!("OpenClipboard"))
                .ok_or_else(|| CoreError::Win32("OpenClipboard missing".to_owned()))?,
        );
        let close_clipboard: CloseClipboardFn = std::mem::transmute(
            GetProcAddress(user32, s!("CloseClipboard"))
                .ok_or_else(|| CoreError::Win32("CloseClipboard missing".to_owned()))?,
        );
        let empty_clipboard: EmptyClipboardFn = std::mem::transmute(
            GetProcAddress(user32, s!("EmptyClipboard"))
                .ok_or_else(|| CoreError::Win32("EmptyClipboard missing".to_owned()))?,
        );
        let set_clipboard_data: SetClipboardDataFn = std::mem::transmute(
            GetProcAddress(user32, s!("SetClipboardData"))
                .ok_or_else(|| CoreError::Win32("SetClipboardData missing".to_owned()))?,
        );
        let global_alloc: GlobalAllocFn = std::mem::transmute(
            GetProcAddress(kernel32, s!("GlobalAlloc"))
                .ok_or_else(|| CoreError::Win32("GlobalAlloc missing".to_owned()))?,
        );
        let global_lock: GlobalLockFn = std::mem::transmute(
            GetProcAddress(kernel32, s!("GlobalLock"))
                .ok_or_else(|| CoreError::Win32("GlobalLock missing".to_owned()))?,
        );
        let global_unlock: GlobalUnlockFn = std::mem::transmute(
            GetProcAddress(kernel32, s!("GlobalUnlock"))
                .ok_or_else(|| CoreError::Win32("GlobalUnlock missing".to_owned()))?,
        );
        let global_free: GlobalFreeFn = std::mem::transmute(
            GetProcAddress(kernel32, s!("GlobalFree"))
                .ok_or_else(|| CoreError::Win32("GlobalFree missing".to_owned()))?,
        );

        let hmem = global_alloc(GMEM_MOVEABLE, payload.len());
        if hmem.is_null() {
            return Err(CoreError::Win32(
                "GlobalAlloc failed for CF_HDROP".to_owned(),
            ));
        }
        let dst = global_lock(hmem) as *mut u8;
        if dst.is_null() {
            let _ = global_free(hmem);
            return Err(CoreError::Win32(
                "GlobalLock failed for CF_HDROP".to_owned(),
            ));
        }
        std::ptr::copy_nonoverlapping(payload.as_ptr(), dst, payload.len());
        let _ = global_unlock(hmem);

        if open_clipboard(HWND(std::ptr::null_mut())) == 0 {
            let _ = global_free(hmem);
            return Err(CoreError::Win32(
                "OpenClipboard failed for CF_HDROP".to_owned(),
            ));
        }
        let _ = empty_clipboard();
        let ok = !set_clipboard_data(CF_HDROP, hmem).is_null();
        let _ = close_clipboard();
        if !ok {
            let _ = global_free(hmem);
            return Err(CoreError::Win32(
                "SetClipboardData(CF_HDROP) failed".to_owned(),
            ));
        }
    }

    Ok(valid.len())
}

#[cfg(not(target_os = "windows"))]
pub fn copy_files_to_clipboard_hdrop(_paths: &[String]) -> Result<usize, CoreError> {
    Err(CoreError::Win32(
        "CF_HDROP clipboard copy is only supported on Windows".to_owned(),
    ))
}

#[cfg(target_os = "windows")]
pub fn open_file_with_shell(raw_path: &str) -> Result<(), CoreError> {
    let trimmed = raw_path.trim();
    let path = Path::new(trimmed);
    if trimmed.is_empty() || !path.exists() {
        return Err(CoreError::NotFound(format!("File not found: {trimmed}")));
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

    // SAFETY: `ShellExecuteW` receives valid NUL-terminated UTF-16 buffers for `"open"` and the
    // validated existing path; never invokes `cmd /C`.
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
            1, // SW_SHOWNORMAL
        );
        if code <= 32 {
            return Err(CoreError::Win32(format!(
                "ShellExecuteW failed with code {code}"
            )));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn open_file_with_shell(_raw_path: &str) -> Result<(), CoreError> {
    Err(CoreError::Win32("Only supported on Windows".to_owned()))
}

pub fn reveal_file_in_explorer(raw_path: &str) -> Result<(), CoreError> {
    let trimmed = raw_path.trim();
    let path = Path::new(trimmed);
    if trimmed.is_empty() || !path.exists() {
        return Err(CoreError::NotFound(format!("File not found: {trimmed}")));
    }
    std::process::Command::new("explorer.exe")
        .arg(format!("/select,{trimmed}"))
        .spawn()
        .map_err(|err| CoreError::Win32(format!("Failed to reveal file: {err}")))?;
    Ok(())
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct OpenFileNameW {
    l_struct_size: u32,
    hwnd_owner: HWND,
    h_instance: *mut c_void,
    lpstr_filter: *const u16,
    lpstr_custom_filter: *mut u16,
    n_max_cust_filter: u32,
    n_filter_index: u32,
    lpstr_file: *mut u16,
    n_max_file: u32,
    lpstr_file_title: *mut u16,
    n_max_file_title: u32,
    lpstr_initial_dir: *const u16,
    lpstr_title: *const u16,
    flags: u32,
    n_file_offset: u16,
    n_file_extension: u16,
    lpstr_def_ext: *const u16,
    l_cust_data: isize,
    lpfn_hook: *const c_void,
    lp_template_name: *const u16,
    pv_reserved: *mut c_void,
    dw_reserved: u32,
    flags_ex: u32,
}

#[cfg(target_os = "windows")]
pub fn pick_files_native_dialog() -> Result<Vec<String>, CoreError> {
    type GetOpenFileNameWFn = unsafe extern "system" fn(*mut OpenFileNameW) -> i32;

    const OFN_ALLOWMULTISELECT: u32 = 0x0000_0200;
    const OFN_EXPLORER: u32 = 0x0008_0000;
    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;

    let filter: Vec<u16> = "All Files\0*.*\0\0".encode_utf16().collect();
    let title: Vec<u16> = "Add Files to GlassIsland Shelf\0".encode_utf16().collect();
    let mut file_buf = vec![0u16; 32_768];

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: HWND(std::ptr::null_mut()),
        h_instance: std::ptr::null_mut(),
        lpstr_filter: filter.as_ptr(),
        lpstr_custom_filter: std::ptr::null_mut(),
        n_max_cust_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: file_buf.len() as u32,
        lpstr_file_title: std::ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: std::ptr::null(),
        lpstr_title: title.as_ptr(),
        flags: OFN_ALLOWMULTISELECT
            | OFN_EXPLORER
            | OFN_FILEMUSTEXIST
            | OFN_PATHMUSTEXIST
            | OFN_NOCHANGEDIR,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: std::ptr::null(),
        l_cust_data: 0,
        lpfn_hook: std::ptr::null(),
        lp_template_name: std::ptr::null(),
        pv_reserved: std::ptr::null_mut(),
        dw_reserved: 0,
        flags_ex: 0,
    };

    // SAFETY: `OpenFileNameW` points to live stack/heap UTF-16 buffers with valid sizes for the
    // duration of `GetOpenFileNameW`.
    let accepted = unsafe {
        let comdlg32 = LoadLibraryW(w!("comdlg32.dll"))
            .map_err(|err| CoreError::Win32(format!("comdlg32.dll unavailable: {err}")))?;
        let get_open: GetOpenFileNameWFn = std::mem::transmute(
            GetProcAddress(comdlg32, s!("GetOpenFileNameW"))
                .ok_or_else(|| CoreError::Win32("GetOpenFileNameW missing".to_owned()))?,
        );
        get_open(&mut ofn) != 0
    };

    if !accepted {
        return Ok(Vec::new());
    }

    // Parse single-file or multi-file double-NUL-terminated result
    let mut parts: Vec<String> = Vec::new();
    let mut start = 0usize;
    while start < file_buf.len() {
        let Some(rel_end) = file_buf[start..].iter().position(|&c| c == 0) else {
            break;
        };
        if rel_end == 0 {
            break;
        }
        parts.push(String::from_utf16_lossy(&file_buf[start..start + rel_end]));
        start += rel_end + 1;
    }

    if parts.len() <= 1 {
        Ok(parts)
    } else {
        let dir = &parts[0];
        let joined = parts[1..]
            .iter()
            .map(|name| Path::new(dir).join(name).to_string_lossy().into_owned())
            .collect();
        Ok(joined)
    }
}

#[cfg(not(target_os = "windows"))]
pub fn pick_files_native_dialog() -> Result<Vec<String>, CoreError> {
    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_file_categories_and_builds_valid_cf_hdrop_payload() {
        assert_eq!(classify_file_category("png", false), "image");
        assert_eq!(classify_file_category("rs", false), "code");
        assert_eq!(classify_file_category("tsx", false), "code");
        assert_eq!(classify_file_category("pdf", false), "document");
        assert_eq!(classify_file_category("zip", false), "archive");
        assert_eq!(classify_file_category("mp3", false), "audio");
        assert_eq!(classify_file_category("mp4", false), "video");
        assert_eq!(classify_file_category("", true), "folder");
        assert_eq!(classify_file_category("xyz", false), "other");

        let paths = vec![
            "C:\\Users\\Demo\\a.png".to_owned(),
            "C:\\Users\\Demo\\b.txt".to_owned(),
        ];
        let payload = build_cf_hdrop_payload(&paths);
        // Header is 20 bytes: pFiles=20, fWide=1
        assert_eq!(
            u32::from_le_bytes([payload[0], payload[1], payload[2], payload[3]]),
            20
        );
        assert_eq!(
            i32::from_le_bytes([payload[16], payload[17], payload[18], payload[19]]),
            1
        );
        // Ends with double-NUL UTF-16 (4 zero bytes)
        assert_eq!(&payload[payload.len() - 4..], &[0, 0, 0, 0]);
    }
}
