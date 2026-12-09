use std::ffi::c_void;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use image::{ImageFormat, RgbaImage};
use serde::{Deserialize, Serialize};
#[cfg(target_os = "windows")]
use windows::core::{s, w};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{HWND, POINT, RECT};
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetForegroundWindow, GetSystemMetrics, GetWindowRect, SM_CXVIRTUALSCREEN,
    SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
};

use crate::core::CoreError;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScreenshotResult {
    pub path: String,
    pub filename: String,
    pub width: u32,
    pub height: u32,
    pub thumbnail_data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SampledColor {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub hex: String,
    pub rgb: String,
    pub hsl: String,
    pub x: i32,
    pub y: i32,
    pub left_button_down: bool,
    pub escape_down: bool,
}

pub fn format_rgb_to_hex(r: u8, g: u8, b: u8) -> String {
    format!("#{r:02X}{g:02X}{b:02X}")
}

pub fn format_rgb_to_hsl(r: u8, g: u8, b: u8) -> String {
    let rf = f64::from(r) / 255.0;
    let gf = f64::from(g) / 255.0;
    let bf = f64::from(b) / 255.0;
    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let l = (max + min) * 0.5;
    let d = max - min;

    let (h, s) = if d.abs() < 1e-6 {
        (0.0, 0.0)
    } else {
        let s_val = if l > 0.5 {
            d / (2.0 - max - min)
        } else {
            d / (max + min)
        };
        let mut h_val = if (max - rf).abs() < 1e-6 {
            (gf - bf) / d + if gf < bf { 6.0 } else { 0.0 }
        } else if (max - gf).abs() < 1e-6 {
            (bf - rf) / d + 2.0
        } else {
            (rf - gf) / d + 4.0
        };
        h_val *= 60.0;
        (h_val, s_val)
    };

    format!(
        "hsl({}, {}%, {}%)",
        h.round() as u16,
        (s * 100.0).round() as u8,
        (l * 100.0).round() as u8
    )
}

pub fn generate_screenshot_filename(now: chrono::DateTime<chrono::Local>) -> String {
    format!("GlassIsland_{}.png", now.format("%Y%m%d_%H%M%S"))
}

pub fn screenshots_folder_path() -> Result<PathBuf, CoreError> {
    let profile = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .ok_or_else(|| {
            CoreError::Internal("USERPROFILE environment variable missing".to_owned())
        })?;
    Ok(profile.join("Pictures").join("GlassIsland Screenshots"))
}

/// Converts a top-down 32-bit BGRA pixel buffer to a lossless PNG byte vector.
pub fn encode_bgra_to_png(bgra: &[u8], width: u32, height: u32) -> Result<Vec<u8>, CoreError> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| CoreError::Validation("Screenshot dimensions overflow".to_owned()))?;
    if bgra.len() < expected || width == 0 || height == 0 {
        return Err(CoreError::Validation(
            "Invalid BGRA screenshot buffer dimensions".to_owned(),
        ));
    }

    let mut rgba = Vec::with_capacity(expected);
    for chunk in bgra[..expected].as_chunks::<4>().0 {
        rgba.push(chunk[2]); // R
        rgba.push(chunk[1]); // G
        rgba.push(chunk[0]); // B
        rgba.push(255); // Opaque A
    }

    let img = RgbaImage::from_raw(width, height, rgba)
        .ok_or_else(|| CoreError::Internal("Failed to construct RgbaImage".to_owned()))?;
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, ImageFormat::Png)
        .map_err(|err| CoreError::Internal(format!("PNG encode failed: {err}")))?;
    Ok(out.into_inner())
}

pub(crate) fn build_thumbnail_data_url(
    bgra: &[u8],
    width: u32,
    height: u32,
) -> Result<String, CoreError> {
    let expected = (width as usize) * (height as usize) * 4;
    let mut rgba = Vec::with_capacity(expected);
    for chunk in bgra[..expected].as_chunks::<4>().0 {
        rgba.push(chunk[2]);
        rgba.push(chunk[1]);
        rgba.push(chunk[0]);
        rgba.push(255);
    }
    let img = RgbaImage::from_raw(width, height, rgba)
        .ok_or_else(|| CoreError::Internal("Failed to build thumbnail image".to_owned()))?;
    let max_w = 320u32;
    let max_h = 180u32;
    let thumb = if width > max_w || height > max_h {
        let scale = (f64::from(max_w) / f64::from(width))
            .min(f64::from(max_h) / f64::from(height))
            .max(0.05);
        let tw = ((f64::from(width) * scale).round() as u32).max(1);
        let th = ((f64::from(height) * scale).round() as u32).max(1);
        image::imageops::thumbnail(&img, tw, th)
    } else {
        img
    };
    let mut png_bytes = Cursor::new(Vec::new());
    thumb
        .write_to(&mut png_bytes, ImageFormat::Png)
        .map_err(|err| CoreError::Internal(format!("Thumbnail PNG encode failed: {err}")))?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(png_bytes.into_inner());
    Ok(format!("data:image/png;base64,{b64}"))
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct BitmapInfoHeader {
    bi_size: u32,
    bi_width: i32,
    bi_height: i32,
    bi_planes: u16,
    bi_bit_count: u16,
    bi_compression: u32,
    bi_size_image: u32,
    bi_x_pels_per_meter: i32,
    bi_y_pels_per_meter: i32,
    bi_clr_used: u32,
    bi_clr_important: u32,
}

#[cfg(target_os = "windows")]
const BI_RGB: u32 = 0;
#[cfg(target_os = "windows")]
const DIB_RGB_COLORS: u32 = 0;
#[cfg(target_os = "windows")]
const SRCCOPY: u32 = 0x00CC_0020;
#[cfg(target_os = "windows")]
const CF_DIB: u32 = 8;
#[cfg(target_os = "windows")]
const GMEM_MOVEABLE: u32 = 0x0002;
#[cfg(target_os = "windows")]
const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
#[cfg(target_os = "windows")]
const VK_LBUTTON: i32 = 0x01;

#[cfg(target_os = "windows")]
fn resolve_capture_rect(active_window: bool) -> (i32, i32, i32, i32) {
    if active_window {
        // SAFETY: `GetForegroundWindow`, `DwmGetWindowAttribute`, and `GetWindowRect` are standard
        // read-only Win32 queries writing into stack-allocated `RECT`.
        unsafe {
            let fg = GetForegroundWindow();
            if !fg.0.is_null() {
                let mut rect = RECT::default();
                let mut got_dwm = false;
                if let Ok(dwmapi) =
                    GetModuleHandleW(w!("dwmapi.dll")).or_else(|_| LoadLibraryW(w!("dwmapi.dll")))
                {
                    if let Some(proc_addr) = GetProcAddress(dwmapi, s!("DwmGetWindowAttribute")) {
                        type DwmGetAttrFn =
                            unsafe extern "system" fn(HWND, u32, *mut c_void, u32) -> i32;
                        let dwm_get: DwmGetAttrFn = std::mem::transmute(proc_addr);
                        if dwm_get(
                            fg,
                            DWMWA_EXTENDED_FRAME_BOUNDS,
                            (&mut rect as *mut RECT).cast(),
                            std::mem::size_of::<RECT>() as u32,
                        ) == 0
                        {
                            got_dwm = true;
                        }
                    }
                }
                if !got_dwm {
                    let _ = GetWindowRect(fg, &mut rect);
                }
                let w = rect.right - rect.left;
                let h = rect.bottom - rect.top;
                if w > 16 && h > 16 {
                    return (rect.left, rect.top, w, h);
                }
            }
        }
    }

    // SAFETY: `GetSystemMetrics` is a pure read-only Win32 query.
    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if vw > 0 && vh > 0 {
            (vx, vy, vw, vh)
        } else {
            (0, 0, 1920, 1080)
        }
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn capture_region_bgra(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<Vec<u8>, CoreError> {
    if width <= 0 || height <= 0 {
        return Err(CoreError::Validation("Capture region is empty".to_owned()));
    }

    type GetDcFn = unsafe extern "system" fn(HWND) -> *mut c_void;
    type ReleaseDcFn = unsafe extern "system" fn(HWND, *mut c_void) -> i32;
    type CreateCompatDcFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;
    type DeleteDcFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type CreateCompatBmpFn = unsafe extern "system" fn(*mut c_void, i32, i32) -> *mut c_void;
    type SelectObjFn = unsafe extern "system" fn(*mut c_void, *mut c_void) -> *mut c_void;
    type DeleteObjFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type BitBltFn = unsafe extern "system" fn(
        *mut c_void,
        i32,
        i32,
        i32,
        i32,
        *mut c_void,
        i32,
        i32,
        u32,
    ) -> i32;
    type GetDiBitsFn = unsafe extern "system" fn(
        *mut c_void,
        *mut c_void,
        u32,
        u32,
        *mut c_void,
        *mut BitmapInfoHeader,
        u32,
    ) -> i32;

    // SAFETY: All GDI objects (`screen_dc`, `mem_dc`, `bmp`, `old_obj`) are explicitly restored
    // and freed on every exit path to guarantee zero GDI handle leaks.
    unsafe {
        let user32 = GetModuleHandleW(w!("user32.dll"))
            .map_err(|err| CoreError::Win32(format!("user32.dll missing: {err}")))?;
        let gdi32 = GetModuleHandleW(w!("gdi32.dll"))
            .map_err(|err| CoreError::Win32(format!("gdi32.dll missing: {err}")))?;

        let get_dc: GetDcFn = std::mem::transmute(
            GetProcAddress(user32, s!("GetDC"))
                .ok_or_else(|| CoreError::Win32("GetDC missing".to_owned()))?,
        );
        let release_dc: ReleaseDcFn = std::mem::transmute(
            GetProcAddress(user32, s!("ReleaseDC"))
                .ok_or_else(|| CoreError::Win32("ReleaseDC missing".to_owned()))?,
        );
        let create_compat_dc: CreateCompatDcFn = std::mem::transmute(
            GetProcAddress(gdi32, s!("CreateCompatibleDC"))
                .ok_or_else(|| CoreError::Win32("CreateCompatibleDC missing".to_owned()))?,
        );
        let delete_dc: DeleteDcFn = std::mem::transmute(
            GetProcAddress(gdi32, s!("DeleteDC"))
                .ok_or_else(|| CoreError::Win32("DeleteDC missing".to_owned()))?,
        );
        let create_compat_bmp: CreateCompatBmpFn = std::mem::transmute(
            GetProcAddress(gdi32, s!("CreateCompatibleBitmap"))
                .ok_or_else(|| CoreError::Win32("CreateCompatibleBitmap missing".to_owned()))?,
        );
        let select_obj: SelectObjFn = std::mem::transmute(
            GetProcAddress(gdi32, s!("SelectObject"))
                .ok_or_else(|| CoreError::Win32("SelectObject missing".to_owned()))?,
        );
        let delete_obj: DeleteObjFn = std::mem::transmute(
            GetProcAddress(gdi32, s!("DeleteObject"))
                .ok_or_else(|| CoreError::Win32("DeleteObject missing".to_owned()))?,
        );
        let bit_blt: BitBltFn = std::mem::transmute(
            GetProcAddress(gdi32, s!("BitBlt"))
                .ok_or_else(|| CoreError::Win32("BitBlt missing".to_owned()))?,
        );
        let get_di_bits: GetDiBitsFn = std::mem::transmute(
            GetProcAddress(gdi32, s!("GetDIBits"))
                .ok_or_else(|| CoreError::Win32("GetDIBits missing".to_owned()))?,
        );

        let screen_dc = get_dc(HWND(std::ptr::null_mut()));
        if screen_dc.is_null() {
            return Err(CoreError::Win32("GetDC(0) returned null".to_owned()));
        }

        let mem_dc = create_compat_dc(screen_dc);
        if mem_dc.is_null() {
            let _ = release_dc(HWND(std::ptr::null_mut()), screen_dc);
            return Err(CoreError::Win32("CreateCompatibleDC failed".to_owned()));
        }

        let bmp = create_compat_bmp(screen_dc, width, height);
        if bmp.is_null() {
            let _ = delete_dc(mem_dc);
            let _ = release_dc(HWND(std::ptr::null_mut()), screen_dc);
            return Err(CoreError::Win32("CreateCompatibleBitmap failed".to_owned()));
        }

        let old_obj = select_obj(mem_dc, bmp);
        let blt_ok = bit_blt(mem_dc, 0, 0, width, height, screen_dc, x, y, SRCCOPY) != 0;

        let mut buf = vec![0u8; (width as usize) * (height as usize) * 4];
        let mut bmi = BitmapInfoHeader {
            bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
            bi_width: width,
            bi_height: -height, // Top-down DIB
            bi_planes: 1,
            bi_bit_count: 32,
            bi_compression: BI_RGB,
            bi_size_image: buf.len() as u32,
            bi_x_pels_per_meter: 0,
            bi_y_pels_per_meter: 0,
            bi_clr_used: 0,
            bi_clr_important: 0,
        };

        let dib_ok = if blt_ok {
            get_di_bits(
                mem_dc,
                bmp,
                0,
                height as u32,
                buf.as_mut_ptr().cast(),
                &mut bmi,
                DIB_RGB_COLORS,
            ) != 0
        } else {
            false
        };

        let _ = select_obj(mem_dc, old_obj);
        let _ = delete_obj(bmp);
        let _ = delete_dc(mem_dc);
        let _ = release_dc(HWND(std::ptr::null_mut()), screen_dc);

        if !blt_ok || !dib_ok {
            return Err(CoreError::Win32("BitBlt or GetDIBits failed".to_owned()));
        }
        Ok(buf)
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn write_bgra_to_clipboard_dib(
    bgra: &[u8],
    width: u32,
    height: u32,
) -> Result<(), CoreError> {
    type OpenClipboardFn = unsafe extern "system" fn(HWND) -> i32;
    type CloseClipboardFn = unsafe extern "system" fn() -> i32;
    type EmptyClipboardFn = unsafe extern "system" fn() -> i32;
    type SetClipboardDataFn = unsafe extern "system" fn(u32, *mut c_void) -> *mut c_void;
    type GlobalAllocFn = unsafe extern "system" fn(u32, usize) -> *mut c_void;
    type GlobalLockFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;
    type GlobalUnlockFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type GlobalFreeFn = unsafe extern "system" fn(*mut c_void) -> *mut c_void;

    let header_size = std::mem::size_of::<BitmapInfoHeader>();
    let row_bytes = (width as usize) * 4;
    let total_size = header_size + row_bytes * (height as usize);
    let header = BitmapInfoHeader {
        bi_size: header_size as u32,
        bi_width: width as i32,
        bi_height: height as i32, // Bottom-up DIB for maximum app compatibility (Discord/Zalo/Paint)
        bi_planes: 1,
        bi_bit_count: 32,
        bi_compression: BI_RGB,
        bi_size_image: (row_bytes * (height as usize)) as u32,
        bi_x_pels_per_meter: 0,
        bi_y_pels_per_meter: 0,
        bi_clr_used: 0,
        bi_clr_important: 0,
    };

    // SAFETY: Standard Win32 `CF_DIB` clipboard protocol; `hmem` is freed on failure and
    // `CloseClipboard` is always called once opened.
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

        let hmem = global_alloc(GMEM_MOVEABLE, total_size);
        if hmem.is_null() {
            return Err(CoreError::Win32("GlobalAlloc failed for CF_DIB".to_owned()));
        }
        let dst = global_lock(hmem) as *mut u8;
        if dst.is_null() {
            let _ = global_free(hmem);
            return Err(CoreError::Win32("GlobalLock failed for CF_DIB".to_owned()));
        }

        std::ptr::copy_nonoverlapping(
            (&header as *const BitmapInfoHeader).cast::<u8>(),
            dst,
            header_size,
        );
        // Flip top-down BGRA into bottom-up DIB rows
        for row in 0..(height as usize) {
            let src_off = ((height as usize) - 1 - row) * row_bytes;
            let dst_off = header_size + row * row_bytes;
            std::ptr::copy_nonoverlapping(bgra.as_ptr().add(src_off), dst.add(dst_off), row_bytes);
        }
        let _ = global_unlock(hmem);

        if open_clipboard(HWND(std::ptr::null_mut())) == 0 {
            let _ = global_free(hmem);
            return Err(CoreError::Win32(
                "OpenClipboard failed for CF_DIB".to_owned(),
            ));
        }
        let _ = empty_clipboard();
        let ok = !set_clipboard_data(CF_DIB, hmem).is_null();
        let _ = close_clipboard();
        if !ok {
            let _ = global_free(hmem);
            return Err(CoreError::Win32(
                "SetClipboardData(CF_DIB) failed".to_owned(),
            ));
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
pub fn capture_screen_and_save(active_window: bool) -> Result<ScreenshotResult, CoreError> {
    let (x, y, w, h) = resolve_capture_rect(active_window);
    let bgra = capture_region_bgra(x, y, w, h)?;
    let width = w as u32;
    let height = h as u32;

    let png_bytes = encode_bgra_to_png(&bgra, width, height)?;
    let folder = screenshots_folder_path()?;
    std::fs::create_dir_all(&folder).map_err(|err| {
        CoreError::Internal(format!("Failed to create screenshots folder: {err}"))
    })?;
    let filename = generate_screenshot_filename(chrono::Local::now());
    let file_path = folder.join(&filename);
    std::fs::write(&file_path, &png_bytes)
        .map_err(|err| CoreError::Internal(format!("Failed to save screenshot PNG: {err}")))?;

    // Best-effort CF_DIB clipboard write
    let _ = write_bgra_to_clipboard_dib(&bgra, width, height);

    let thumbnail_data_url = build_thumbnail_data_url(&bgra, width, height)?;
    Ok(ScreenshotResult {
        path: file_path.to_string_lossy().into_owned(),
        filename,
        width,
        height,
        thumbnail_data_url,
    })
}

#[cfg(not(target_os = "windows"))]
pub fn capture_screen_and_save(_active_window: bool) -> Result<ScreenshotResult, CoreError> {
    Err(CoreError::Win32(
        "Screen capture is only supported on Windows".to_owned(),
    ))
}

#[cfg(target_os = "windows")]
pub fn sample_cursor_pixel() -> Result<SampledColor, CoreError> {
    type GetDcFn = unsafe extern "system" fn(HWND) -> *mut c_void;
    type ReleaseDcFn = unsafe extern "system" fn(HWND, *mut c_void) -> i32;
    type GetPixelFn = unsafe extern "system" fn(*mut c_void, i32, i32) -> u32;

    // SAFETY: `GetCursorPos`, `GetDC(0)`, `GetPixel`, `ReleaseDC`, and `GetAsyncKeyState` are
    // read-only Win32 queries; `screen_dc` is always released immediately.
    unsafe {
        let mut pt = POINT::default();
        GetCursorPos(&mut pt)
            .map_err(|err| CoreError::Win32(format!("GetCursorPos failed: {err}")))?;

        let user32 = GetModuleHandleW(w!("user32.dll"))
            .map_err(|err| CoreError::Win32(format!("user32.dll missing: {err}")))?;
        let gdi32 = GetModuleHandleW(w!("gdi32.dll"))
            .map_err(|err| CoreError::Win32(format!("gdi32.dll missing: {err}")))?;

        let get_dc: GetDcFn = std::mem::transmute(
            GetProcAddress(user32, s!("GetDC"))
                .ok_or_else(|| CoreError::Win32("GetDC missing".to_owned()))?,
        );
        let release_dc: ReleaseDcFn = std::mem::transmute(
            GetProcAddress(user32, s!("ReleaseDC"))
                .ok_or_else(|| CoreError::Win32("ReleaseDC missing".to_owned()))?,
        );
        let get_pixel: GetPixelFn = std::mem::transmute(
            GetProcAddress(gdi32, s!("GetPixel"))
                .ok_or_else(|| CoreError::Win32("GetPixel missing".to_owned()))?,
        );

        let screen_dc = get_dc(HWND(std::ptr::null_mut()));
        if screen_dc.is_null() {
            return Err(CoreError::Win32("GetDC(0) returned null".to_owned()));
        }
        let colorref = get_pixel(screen_dc, pt.x, pt.y);
        let _ = release_dc(HWND(std::ptr::null_mut()), screen_dc);

        let r = (colorref & 0xFF) as u8;
        let g = ((colorref >> 8) & 0xFF) as u8;
        let b = ((colorref >> 16) & 0xFF) as u8;
        const VK_ESCAPE: i32 = 0x1B;
        let left_button_down = (GetAsyncKeyState(VK_LBUTTON) as u16 & 0x8000) != 0;
        let escape_down = (GetAsyncKeyState(VK_ESCAPE) as u16 & 0x8000) != 0;

        Ok(SampledColor {
            r,
            g,
            b,
            hex: format_rgb_to_hex(r, g, b),
            rgb: format!("rgb({r}, {g}, {b})"),
            hsl: format_rgb_to_hsl(r, g, b),
            x: pt.x,
            y: pt.y,
            left_button_down,
            escape_down,
        })
    }
}

#[cfg(not(target_os = "windows"))]
pub fn sample_cursor_pixel() -> Result<SampledColor, CoreError> {
    Err(CoreError::Win32(
        "Eyedropper is only supported on Windows".to_owned(),
    ))
}

pub fn open_folder_in_explorer(folder: &Path) -> Result<(), CoreError> {
    std::fs::create_dir_all(folder)
        .map_err(|err| CoreError::Internal(format!("Failed to ensure folder: {err}")))?;
    std::process::Command::new("explorer.exe")
        .arg(folder)
        .spawn()
        .map_err(|err| CoreError::Win32(format!("Failed to launch Explorer: {err}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_colors_and_encodes_valid_png_signature() {
        assert_eq!(format_rgb_to_hex(56, 189, 248), "#38BDF8");
        assert_eq!(format_rgb_to_hsl(255, 0, 0), "hsl(0, 100%, 50%)");
        assert_eq!(format_rgb_to_hsl(128, 128, 128), "hsl(0, 0%, 50%)");

        // 4x4 synthetic BGRA buffer -> valid PNG signature \x89PNG\r\n\x1a\n
        let bgra = [248u8, 189, 56, 255].repeat(16);
        let png = encode_bgra_to_png(&bgra, 4, 4).expect("encode 4x4 png");
        assert!(png.len() > 24);
        assert_eq!(
            &png[0..8],
            &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]
        );

        let filename = generate_screenshot_filename(chrono::Local::now());
        assert!(filename.starts_with("GlassIsland_"));
        assert!(filename.ends_with(".png"));
    }
}
