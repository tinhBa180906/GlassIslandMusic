//! Offline native Windows WinRT OCR engine (`Windows.Media.Ocr`) for extracting text from
//! screenshots, picked image files, and clipboard images (`CF_DIB` / `PNG`) with zero
//! third-party crates. All `unsafe` blocks are strictly inside `platform/windows/`.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::core::CoreError;

const MAX_OCR_IMAGE_BYTES: usize = 25 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OcrResult {
    pub text: String,
    pub source_path: Option<String>,
}

/// Normalizes and joins OCR lines cleanly, skipping blank lines.
pub fn join_ocr_lines(lines: &[String]) -> String {
    lines
        .iter()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Wraps raw Win32 clipboard `CF_DIB` (`BITMAPINFOHEADER` + optional palette + pixel bits)
/// in a valid 14-byte `BITMAPFILEHEADER` (`"BM"`) so WinRT `BitmapDecoder` decodes it cleanly.
pub fn wrap_dib_as_bmp(dib_bytes: &[u8]) -> Result<Vec<u8>, CoreError> {
    if dib_bytes.len() < 40 {
        return Err(CoreError::Validation(
            "Clipboard DIB data is too small to contain BITMAPINFOHEADER".to_owned(),
        ));
    }

    let header_size = u32::from_le_bytes([dib_bytes[0], dib_bytes[1], dib_bytes[2], dib_bytes[3]]);
    if header_size < 40 || (header_size as usize) > dib_bytes.len() {
        return Err(CoreError::Validation(
            "Invalid BITMAPINFOHEADER size in clipboard DIB".to_owned(),
        ));
    }

    let bit_count = u16::from_le_bytes([dib_bytes[14], dib_bytes[15]]);
    let compression =
        u32::from_le_bytes([dib_bytes[16], dib_bytes[17], dib_bytes[18], dib_bytes[19]]);
    let clr_used = u32::from_le_bytes([dib_bytes[32], dib_bytes[33], dib_bytes[34], dib_bytes[35]]);

    let palette_bytes = if clr_used > 0 {
        clr_used.saturating_mul(4)
    } else if bit_count <= 8 {
        (1u32 << u32::from(bit_count)).saturating_mul(4)
    } else if compression == 3 && header_size == 40 {
        // BI_BITFIELDS appends 3 DWORD color masks immediately after 40-byte header
        12
    } else {
        0
    };

    let pixel_offset = 14u32
        .saturating_add(header_size)
        .saturating_add(palette_bytes);
    let file_size = 14u32.saturating_add(dib_bytes.len() as u32);

    let mut out = Vec::with_capacity(14 + dib_bytes.len());
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&file_size.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes()); // reserved
    out.extend_from_slice(&pixel_offset.to_le_bytes());
    out.extend_from_slice(dib_bytes);
    Ok(out)
}

#[cfg(target_os = "windows")]
mod win32_ocr {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::core::{h, s, w};
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::BitmapDecoder;
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};

    pub fn run_winrt_ocr_bytes(bytes: &[u8]) -> Result<String, CoreError> {
        if bytes.is_empty() || bytes.len() > MAX_OCR_IMAGE_BYTES {
            return Err(CoreError::Validation(
                "Image payload is empty or exceeds 25 MB OCR limit".to_owned(),
            ));
        }

        // SAFETY: Initializes an MTA COM/WinRT apartment on the current blocking thread and
        // pairs with `CoUninitialize` before returning.
        let com_init = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };

        let result = (|| -> Result<String, CoreError> {
            let stream = InMemoryRandomAccessStream::new()
                .map_err(|e| CoreError::Win32(format!("InMemoryRandomAccessStream failed: {e}")))?;
            let writer = DataWriter::CreateDataWriter(&stream)
                .map_err(|e| CoreError::Win32(format!("DataWriter failed: {e}")))?;
            writer
                .WriteBytes(bytes)
                .map_err(|e| CoreError::Win32(format!("WriteBytes failed: {e}")))?;
            let _ = writer
                .StoreAsync()
                .map_err(|e| CoreError::Win32(format!("StoreAsync failed: {e}")))?
                .join()
                .map_err(|e| CoreError::Win32(format!("StoreAsync join failed: {e}")))?;
            let _ = writer.DetachStream();
            stream
                .Seek(0)
                .map_err(|e| CoreError::Win32(format!("Stream seek failed: {e}")))?;

            let decoder = BitmapDecoder::CreateAsync(&stream)
                .map_err(|e| CoreError::Win32(format!("BitmapDecoder::CreateAsync failed: {e}")))?
                .join()
                .map_err(|e| CoreError::Win32(format!("BitmapDecoder join failed: {e}")))?;
            let bitmap = decoder
                .GetSoftwareBitmapAsync()
                .map_err(|e| CoreError::Win32(format!("GetSoftwareBitmapAsync failed: {e}")))?
                .join()
                .map_err(|e| CoreError::Win32(format!("GetSoftwareBitmap join failed: {e}")))?;

            let engine = OcrEngine::TryCreateFromUserProfileLanguages()
                .or_else(|_| {
                    let lang = Language::CreateLanguage(h!("en-US"))?;
                    OcrEngine::TryCreateFromLanguage(&lang)
                })
                .map_err(|e| {
                    CoreError::Win32(format!(
                        "Windows OCR engine unavailable (install a Windows OCR language pack): {e}"
                    ))
                })?;

            let ocr_res = engine
                .RecognizeAsync(&bitmap)
                .map_err(|e| CoreError::Win32(format!("OcrEngine::RecognizeAsync failed: {e}")))?
                .join()
                .map_err(|e| CoreError::Win32(format!("OCR recognition join failed: {e}")))?;

            let lines_vec = ocr_res
                .Lines()
                .map_err(|e| CoreError::Win32(format!("OCR Lines() failed: {e}")))?;
            let count = lines_vec.Size().unwrap_or(0);
            let mut lines = Vec::with_capacity(count as usize);
            for idx in 0..count {
                if let Ok(line) = lines_vec.GetAt(idx) {
                    if let Ok(text) = line.Text() {
                        lines.push(text.to_string_lossy());
                    }
                }
            }

            Ok(join_ocr_lines(&lines))
        })();

        if com_init {
            // SAFETY: Paired with the `CoInitializeEx` above on this same thread.
            unsafe { CoUninitialize() };
        }

        result
    }

    pub fn write_text_to_clipboard(text: &str) -> Result<(), CoreError> {
        type OpenClipFn = unsafe extern "system" fn(HWND) -> i32;
        type EmptyClipFn = unsafe extern "system" fn() -> i32;
        type SetClipDataFn = unsafe extern "system" fn(u32, *mut c_void) -> *mut c_void;
        type CloseClipFn = unsafe extern "system" fn() -> i32;
        type GlobalAllocFn = unsafe extern "system" fn(u32, usize) -> *mut c_void;
        type GlobalLockFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;
        type GlobalUnlockFn = unsafe extern "system" fn(*mut c_void) -> i32;
        type GlobalFreeFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;

        const CF_UNICODETEXT: u32 = 13;
        const GMEM_MOVEABLE: u32 = 0x0002;

        let utf16: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let byte_len = utf16.len() * size_of::<u16>();

        // SAFETY: Allocates movable global memory, copies NUL-terminated UTF-16 text, and
        // transfers ownership to Windows via `SetClipboardData(CF_UNICODETEXT)`.
        unsafe {
            let user32 = GetModuleHandleW(w!("user32.dll"))
                .map_err(|e| CoreError::Win32(format!("user32.dll missing: {e}")))?;
            let k32 = GetModuleHandleW(w!("kernel32.dll"))
                .map_err(|e| CoreError::Win32(format!("kernel32.dll missing: {e}")))?;

            let open_clip: OpenClipFn = std::mem::transmute(
                GetProcAddress(user32, s!("OpenClipboard"))
                    .ok_or_else(|| CoreError::Win32("OpenClipboard missing".to_owned()))?,
            );
            let empty_clip: EmptyClipFn = std::mem::transmute(
                GetProcAddress(user32, s!("EmptyClipboard"))
                    .ok_or_else(|| CoreError::Win32("EmptyClipboard missing".to_owned()))?,
            );
            let set_clip: SetClipDataFn = std::mem::transmute(
                GetProcAddress(user32, s!("SetClipboardData"))
                    .ok_or_else(|| CoreError::Win32("SetClipboardData missing".to_owned()))?,
            );
            let close_clip: CloseClipFn = std::mem::transmute(
                GetProcAddress(user32, s!("CloseClipboard"))
                    .ok_or_else(|| CoreError::Win32("CloseClipboard missing".to_owned()))?,
            );
            let global_alloc: GlobalAllocFn = std::mem::transmute(
                GetProcAddress(k32, s!("GlobalAlloc"))
                    .ok_or_else(|| CoreError::Win32("GlobalAlloc missing".to_owned()))?,
            );
            let global_lock: GlobalLockFn = std::mem::transmute(
                GetProcAddress(k32, s!("GlobalLock"))
                    .ok_or_else(|| CoreError::Win32("GlobalLock missing".to_owned()))?,
            );
            let global_unlock: GlobalUnlockFn = std::mem::transmute(
                GetProcAddress(k32, s!("GlobalUnlock"))
                    .ok_or_else(|| CoreError::Win32("GlobalUnlock missing".to_owned()))?,
            );
            let global_free: GlobalFreeFn = std::mem::transmute(
                GetProcAddress(k32, s!("GlobalFree"))
                    .ok_or_else(|| CoreError::Win32("GlobalFree missing".to_owned()))?,
            );

            if open_clip(HWND(std::ptr::null_mut())) == 0 {
                return Err(CoreError::Win32("OpenClipboard failed".to_owned()));
            }
            let _ = empty_clip();
            let hmem = global_alloc(GMEM_MOVEABLE, byte_len);
            if hmem.is_null() {
                let _ = close_clip();
                return Err(CoreError::Win32("GlobalAlloc failed".to_owned()));
            }
            let dst = global_lock(hmem).cast::<u16>();
            if dst.is_null() {
                let _ = global_free(hmem);
                let _ = close_clip();
                return Err(CoreError::Win32("GlobalLock failed".to_owned()));
            }
            std::ptr::copy_nonoverlapping(utf16.as_ptr(), dst, utf16.len());
            let _ = global_unlock(hmem);
            if set_clip(CF_UNICODETEXT, hmem).is_null() {
                let _ = global_free(hmem);
            }
            let _ = close_clip();
        }
        Ok(())
    }

    pub fn read_clipboard_image_bytes() -> Result<Vec<u8>, CoreError> {
        type RegisterClipFmtWFn = unsafe extern "system" fn(*const u16) -> u32;
        type IsClipFmtFn = unsafe extern "system" fn(u32) -> i32;
        type OpenClipFn = unsafe extern "system" fn(HWND) -> i32;
        type CloseClipFn = unsafe extern "system" fn() -> i32;
        type GetClipDataFn = unsafe extern "system" fn(u32) -> *mut c_void;
        type GlobalLockFn = unsafe extern "system" fn(*mut c_void) -> *const c_void;
        type GlobalUnlockFn = unsafe extern "system" fn(*mut c_void) -> i32;
        type GlobalSizeFn = unsafe extern "system" fn(*mut c_void) -> usize;

        const CF_DIB: u32 = 8;

        // SAFETY: Reads registered `PNG` or `CF_DIB` clipboard memory safely within
        // `GlobalSize` bounds while the clipboard is open, then unlocks and closes.
        unsafe {
            let user32 = GetModuleHandleW(w!("user32.dll"))
                .map_err(|e| CoreError::Win32(format!("user32.dll missing: {e}")))?;
            let k32 = GetModuleHandleW(w!("kernel32.dll"))
                .map_err(|e| CoreError::Win32(format!("kernel32.dll missing: {e}")))?;

            let reg_fmt: RegisterClipFmtWFn = std::mem::transmute(
                GetProcAddress(user32, s!("RegisterClipboardFormatW")).ok_or_else(|| {
                    CoreError::Win32("RegisterClipboardFormatW missing".to_owned())
                })?,
            );
            let is_fmt: IsClipFmtFn = std::mem::transmute(
                GetProcAddress(user32, s!("IsClipboardFormatAvailable")).ok_or_else(|| {
                    CoreError::Win32("IsClipboardFormatAvailable missing".to_owned())
                })?,
            );
            let open_clip: OpenClipFn = std::mem::transmute(
                GetProcAddress(user32, s!("OpenClipboard"))
                    .ok_or_else(|| CoreError::Win32("OpenClipboard missing".to_owned()))?,
            );
            let close_clip: CloseClipFn = std::mem::transmute(
                GetProcAddress(user32, s!("CloseClipboard"))
                    .ok_or_else(|| CoreError::Win32("CloseClipboard missing".to_owned()))?,
            );
            let get_clip: GetClipDataFn = std::mem::transmute(
                GetProcAddress(user32, s!("GetClipboardData"))
                    .ok_or_else(|| CoreError::Win32("GetClipboardData missing".to_owned()))?,
            );
            let global_lock: GlobalLockFn = std::mem::transmute(
                GetProcAddress(k32, s!("GlobalLock"))
                    .ok_or_else(|| CoreError::Win32("GlobalLock missing".to_owned()))?,
            );
            let global_unlock: GlobalUnlockFn = std::mem::transmute(
                GetProcAddress(k32, s!("GlobalUnlock"))
                    .ok_or_else(|| CoreError::Win32("GlobalUnlock missing".to_owned()))?,
            );
            let global_size: GlobalSizeFn = std::mem::transmute(
                GetProcAddress(k32, s!("GlobalSize"))
                    .ok_or_else(|| CoreError::Win32("GlobalSize missing".to_owned()))?,
            );

            let png_name: Vec<u16> = "PNG".encode_utf16().chain(std::iter::once(0)).collect();
            let cf_png = reg_fmt(png_name.as_ptr());

            let use_png = cf_png != 0 && is_fmt(cf_png) != 0;
            let use_dib = !use_png && is_fmt(CF_DIB) != 0;
            if !use_png && !use_dib {
                return Err(CoreError::Validation(
                    "No image found in Windows Clipboard".to_owned(),
                ));
            }

            if open_clip(HWND(std::ptr::null_mut())) == 0 {
                return Err(CoreError::Win32("OpenClipboard failed".to_owned()));
            }

            let fmt = if use_png { cf_png } else { CF_DIB };
            let handle = get_clip(fmt);
            if handle.is_null() {
                let _ = close_clip();
                return Err(CoreError::Win32(
                    "GetClipboardData returned null".to_owned(),
                ));
            }
            let size = global_size(handle);
            if size == 0 || size > MAX_OCR_IMAGE_BYTES {
                let _ = close_clip();
                return Err(CoreError::Validation(
                    "Clipboard image is empty or exceeds 25 MB limit".to_owned(),
                ));
            }
            let ptr = global_lock(handle).cast::<u8>();
            if ptr.is_null() {
                let _ = close_clip();
                return Err(CoreError::Win32("GlobalLock failed".to_owned()));
            }
            let raw = std::slice::from_raw_parts(ptr, size).to_vec();
            let _ = global_unlock(handle);
            let _ = close_clip();

            if use_png {
                Ok(raw)
            } else {
                wrap_dib_as_bmp(&raw)
            }
        }
    }

    pub fn pick_image_file_dialog() -> Result<Option<String>, CoreError> {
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

        type GetOpenFileNameWFn = unsafe extern "system" fn(*mut OpenFileNameW) -> i32;
        const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
        const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
        const OFN_NOCHANGEDIR: u32 = 0x0000_0008;

        let filter: Vec<u16> = "Images (*.png;*.jpg;*.jpeg;*.bmp;*.webp)\0*.png;*.jpg;*.jpeg;*.bmp;*.webp\0All Files (*.*)\0*.*\0\0"
            .encode_utf16()
            .collect();
        let title: Vec<u16> = "Select Image for OCR"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let mut file_buf = vec![0u16; 1024];

        // SAFETY: `GetOpenFileNameW` in `comdlg32.dll` operates on stack-allocated `OpenFileNameW`
        // with valid UTF-16 filter/title/output buffers.
        unsafe {
            let comdlg32 = GetModuleHandleW(w!("comdlg32.dll"))
                .or_else(|_| LoadLibraryW(w!("comdlg32.dll")))
                .map_err(|e| CoreError::Win32(format!("comdlg32.dll unavailable: {e}")))?;
            let open_fn: GetOpenFileNameWFn = std::mem::transmute(
                GetProcAddress(comdlg32, s!("GetOpenFileNameW"))
                    .ok_or_else(|| CoreError::Win32("GetOpenFileNameW missing".to_owned()))?,
            );

            let mut ofn = OpenFileNameW {
                l_struct_size: size_of::<OpenFileNameW>() as u32,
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
                flags: OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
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

            if open_fn(&mut ofn) == 0 {
                return Ok(None);
            }
            let nul_pos = file_buf
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(file_buf.len());
            let selected = String::from_utf16_lossy(&file_buf[..nul_pos]);
            if selected.trim().is_empty() {
                Ok(None)
            } else {
                Ok(Some(selected))
            }
        }
    }
}

pub fn ocr_extract_from_image_bytes(bytes: &[u8]) -> Result<String, CoreError> {
    #[cfg(target_os = "windows")]
    {
        let text = win32_ocr::run_winrt_ocr_bytes(bytes)?;
        if !text.is_empty() {
            let _ = win32_ocr::write_text_to_clipboard(&text);
        }
        Ok(text)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = bytes;
        Err(CoreError::Win32(
            "OCR is only supported on Windows".to_owned(),
        ))
    }
}

pub fn ocr_extract_from_file(path: &str) -> Result<String, CoreError> {
    let trimmed = path.trim();
    if trimmed.is_empty() || !Path::new(trimmed).is_file() {
        return Err(CoreError::Validation(
            "Image file does not exist".to_owned(),
        ));
    }
    let meta = std::fs::metadata(trimmed)
        .map_err(|e| CoreError::Internal(format!("Failed to stat image file: {e}")))?;
    if meta.len() as usize > MAX_OCR_IMAGE_BYTES {
        return Err(CoreError::Validation(
            "Image file exceeds 25 MB OCR limit".to_owned(),
        ));
    }
    let bytes = std::fs::read(trimmed)
        .map_err(|e| CoreError::Internal(format!("Failed to read image file: {e}")))?;
    ocr_extract_from_image_bytes(&bytes)
}

pub fn ocr_extract_from_clipboard() -> Result<String, CoreError> {
    #[cfg(target_os = "windows")]
    {
        let bytes = win32_ocr::read_clipboard_image_bytes()?;
        ocr_extract_from_image_bytes(&bytes)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err(CoreError::Win32(
            "OCR is only supported on Windows".to_owned(),
        ))
    }
}

pub fn ocr_pick_and_extract_image() -> Result<Option<OcrResult>, CoreError> {
    #[cfg(target_os = "windows")]
    {
        let Some(path) = win32_ocr::pick_image_file_dialog()? else {
            return Ok(None);
        };
        let text = ocr_extract_from_file(&path)?;
        Ok(Some(OcrResult {
            text,
            source_path: Some(path),
        }))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err(CoreError::Win32(
            "OCR is only supported on Windows".to_owned(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_ocr_lines_trimming_whitespace_and_skipping_blanks() {
        let lines = vec![
            "  Hello World  ".to_owned(),
            "   ".to_owned(),
            "Line Two".to_owned(),
            "".to_owned(),
            "\tLine Three\t".to_owned(),
        ];
        assert_eq!(join_ocr_lines(&lines), "Hello World\nLine Two\nLine Three");
        assert_eq!(join_ocr_lines(&[]), "");
    }

    #[test]
    fn wraps_dib_bytes_with_valid_bmp_file_header() {
        // Minimal 40-byte BITMAPINFOHEADER (32-bit BI_RGB) + 4 bytes pixel data
        let mut dib = vec![0u8; 44];
        dib[0..4].copy_from_slice(&40u32.to_le_bytes()); // biSize = 40
        dib[14..16].copy_from_slice(&32u16.to_le_bytes()); // biBitCount = 32
        let bmp = wrap_dib_as_bmp(&dib).expect("valid DIB should wrap into BMP");
        assert_eq!(&bmp[0..2], b"BM");
        assert_eq!(u32::from_le_bytes([bmp[2], bmp[3], bmp[4], bmp[5]]), 58);
        assert_eq!(u32::from_le_bytes([bmp[10], bmp[11], bmp[12], bmp[13]]), 54);
        assert_eq!(bmp.len(), 58);

        // Reject truncated DIB
        assert!(wrap_dib_as_bmp(&[0u8; 16]).is_err());
    }
}
