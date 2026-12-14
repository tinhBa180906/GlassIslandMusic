use std::collections::HashSet;
use std::ffi::c_void;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use image::imageops::{overlay, resize, FilterType};
use image::{ImageFormat, RgbaImage};
use serde::{Deserialize, Serialize};
#[cfg(target_os = "windows")]
use windows::core::{s, w};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::HWND;
#[cfg(target_os = "windows")]
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress, LoadLibraryW};

use crate::core::CoreError;
use crate::platform::windows::shelf::open_file_with_shell;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PinnedAppCandidate {
    pub name: String,
    pub path: String,
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DiscoveredApp {
    pub name: String,
    pub path: String,
}

pub fn normalize_app_display_name(raw_name: &str) -> String {
    let mut trimmed = raw_name.trim().to_owned();
    let lower = trimmed.to_ascii_lowercase();
    for ext in [".lnk", ".exe", ".bat", ".cmd"] {
        if lower.ends_with(ext) && trimmed.len() > ext.len() {
            trimmed.truncate(trimmed.len() - ext.len());
            break;
        }
    }
    trimmed.trim().to_owned()
}

pub fn is_uninstaller_shortcut(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    const SKIP_TOKENS: &[&str] = &[
        "uninstall",
        "remove ",
        "readme",
        "help",
        "documentation",
        "website",
        "license",
        "release notes",
        "manual",
    ];
    SKIP_TOKENS.iter().any(|tok| lower.contains(tok))
}

fn collect_lnk_files(dir: &Path, depth: usize, max_depth: usize, out: &mut Vec<PathBuf>) {
    if depth > max_depth {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_lnk_files(&path, depth + 1, max_depth, out);
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("lnk"))
        {
            out.push(path);
        }
    }
}

pub fn scan_installed_start_menu_apps() -> Vec<DiscoveredApp> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(pd) = std::env::var_os("PROGRAMDATA") {
        roots.push(
            PathBuf::from(pd)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs"),
        );
    }
    if let Some(ad) = std::env::var_os("APPDATA") {
        roots.push(
            PathBuf::from(ad)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs"),
        );
    }

    let mut raw_paths = Vec::new();
    for root in &roots {
        collect_lnk_files(root, 0, 3, &mut raw_paths);
    }

    let mut seen_names = HashSet::new();
    let mut apps = Vec::new();
    for path in raw_paths {
        let Some(fname) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let display = normalize_app_display_name(fname);
        if display.is_empty() || is_uninstaller_shortcut(&display) {
            continue;
        }
        let key = display.to_ascii_lowercase();
        if seen_names.insert(key) {
            apps.push(DiscoveredApp {
                name: display,
                path: path.to_string_lossy().into_owned(),
            });
        }
    }

    apps.sort_by(|a, b| {
        a.name
            .to_ascii_lowercase()
            .cmp(&b.name.to_ascii_lowercase())
    });
    apps
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct ShFileInfoW {
    h_icon: *mut c_void,
    i_icon: i32,
    dw_attributes: u32,
    sz_display_name: [u16; 260],
    sz_type_name: [u16; 80],
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct IconInfo {
    f_icon: i32,
    x_hotspot: u32,
    y_hotspot: u32,
    hbm_mask: *mut c_void,
    hbm_color: *mut c_void,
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
#[repr(C)]
struct WinBitmap {
    bm_type: i32,
    bm_width: i32,
    bm_height: i32,
    bm_width_bytes: i32,
    bm_planes: u16,
    bm_bits_pixel: u16,
    bm_bits: *mut c_void,
}

/// Pure RGBA icon normalizer (`HOTFIX-3.7.6`):
/// Finds the tight bounding box of non-transparent pixels (`alpha > 8`), scales proportionally
/// into an ~84% inner safe zone (~8% inset per side), and blits dead-center into a clean
/// `target_size x target_size` RGBA buffer so asymmetrically padded or HiDPI-shifted Windows
/// shell icons are always optically centered with zero clipping.
pub fn normalize_and_center_rgba_icon(
    pixels: &[u8],
    width: u32,
    height: u32,
    target_size: u32,
) -> Vec<u8> {
    let out_len = (target_size as usize)
        .saturating_mul(target_size as usize)
        .saturating_mul(4);
    if target_size == 0
        || width == 0
        || height == 0
        || pixels.len()
            < (width as usize)
                .saturating_mul(height as usize)
                .saturating_mul(4)
    {
        return vec![0u8; out_len];
    }

    let mut min_x = width;
    let mut min_y = height;
    let mut max_x = 0u32;
    let mut max_y = 0u32;
    let mut found = false;

    for y in 0..height {
        let row_base = (y as usize) * (width as usize) * 4;
        for x in 0..width {
            let alpha = pixels[row_base + (x as usize) * 4 + 3];
            if alpha > 8 {
                if !found {
                    min_x = x;
                    max_x = x;
                    min_y = y;
                    max_y = y;
                    found = true;
                } else {
                    if x < min_x {
                        min_x = x;
                    }
                    if x > max_x {
                        max_x = x;
                    }
                    if y < min_y {
                        min_y = y;
                    }
                    if y > max_y {
                        max_y = y;
                    }
                }
            }
        }
    }

    if !found {
        return vec![0u8; out_len];
    }

    let crop_w = max_x - min_x + 1;
    let crop_h = max_y - min_y + 1;
    let mut cropped = RgbaImage::new(crop_w, crop_h);
    for cy in 0..crop_h {
        let src_y = min_y + cy;
        let src_row = (src_y as usize) * (width as usize) * 4;
        for cx in 0..crop_w {
            let src_x = min_x + cx;
            let idx = src_row + (src_x as usize) * 4;
            cropped.put_pixel(
                cx,
                cy,
                image::Rgba([
                    pixels[idx],
                    pixels[idx + 1],
                    pixels[idx + 2],
                    pixels[idx + 3],
                ]),
            );
        }
    }

    // Reserve ~8% inset on each side (84% inner box) so rounded corners never clip icon artwork
    let max_inner = ((target_size as f32) * 0.84).round().max(1.0);
    let scale = (max_inner / (crop_w as f32)).min(max_inner / (crop_h as f32));
    let scaled_w = ((crop_w as f32) * scale)
        .round()
        .clamp(1.0, target_size as f32) as u32;
    let scaled_h = ((crop_h as f32) * scale)
        .round()
        .clamp(1.0, target_size as f32) as u32;

    let scaled = resize(&cropped, scaled_w, scaled_h, FilterType::Lanczos3);
    let mut canvas = RgbaImage::new(target_size, target_size);
    let offset_x = i64::from((target_size - scaled_w) / 2);
    let offset_y = i64::from((target_size - scaled_h) / 2);
    overlay(&mut canvas, &scaled, offset_x, offset_y);
    canvas.into_raw()
}

#[cfg(target_os = "windows")]
pub fn extract_shell_icon_data_url(raw_path: &str) -> Option<String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() || !Path::new(trimmed).exists() {
        return None;
    }

    const SHGFI_ICON: u32 = 0x0000_0100;
    const SHGFI_LARGEICON: u32 = 0x0000_0000;
    const BI_RGB: u32 = 0;
    const DIB_RGB_COLORS: u32 = 0;
    const OUTPUT_ICON_SIZE: u32 = 64;

    type ShGetFileInfoWFn =
        unsafe extern "system" fn(*const u16, u32, *mut ShFileInfoW, u32, u32) -> usize;
    type GetIconInfoFn = unsafe extern "system" fn(*mut c_void, *mut IconInfo) -> i32;
    type DestroyIconFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type GetDcFn = unsafe extern "system" fn(HWND) -> *mut c_void;
    type ReleaseDcFn = unsafe extern "system" fn(HWND, *mut c_void) -> i32;
    type DeleteObjFn = unsafe extern "system" fn(*mut c_void) -> i32;
    type GetObjectWFn = unsafe extern "system" fn(*mut c_void, i32, *mut c_void) -> i32;
    type GetDiBitsFn = unsafe extern "system" fn(
        *mut c_void,
        *mut c_void,
        u32,
        u32,
        *mut c_void,
        *mut BitmapInfoHeader,
        u32,
    ) -> i32;

    let wide_path: Vec<u16> = trimmed.encode_utf16().chain(std::iter::once(0)).collect();

    // SAFETY: Dynamically resolves documented Win32 shell/GDI functions; queries the true
    // HiDPI bitmap dimensions via `GetObjectW` before `GetDIBits`, and deterministically
    // releases every acquired `HICON`, `HBITMAP`, and `HDC` handle before returning.
    unsafe {
        let shell32 = GetModuleHandleW(w!("shell32.dll"))
            .or_else(|_| LoadLibraryW(w!("shell32.dll")))
            .ok()?;
        let user32 = GetModuleHandleW(w!("user32.dll")).ok()?;
        let gdi32 = GetModuleHandleW(w!("gdi32.dll")).ok()?;

        let sh_get_file_info: ShGetFileInfoWFn =
            std::mem::transmute(GetProcAddress(shell32, s!("SHGetFileInfoW"))?);
        let get_icon_info: GetIconInfoFn =
            std::mem::transmute(GetProcAddress(user32, s!("GetIconInfo"))?);
        let destroy_icon: DestroyIconFn =
            std::mem::transmute(GetProcAddress(user32, s!("DestroyIcon"))?);
        let get_dc: GetDcFn = std::mem::transmute(GetProcAddress(user32, s!("GetDC"))?);
        let release_dc: ReleaseDcFn = std::mem::transmute(GetProcAddress(user32, s!("ReleaseDC"))?);
        let delete_obj: DeleteObjFn =
            std::mem::transmute(GetProcAddress(gdi32, s!("DeleteObject"))?);
        let get_object_w: GetObjectWFn =
            std::mem::transmute(GetProcAddress(gdi32, s!("GetObjectW"))?);
        let get_di_bits: GetDiBitsFn = std::mem::transmute(GetProcAddress(gdi32, s!("GetDIBits"))?);

        let mut shfi = ShFileInfoW {
            h_icon: std::ptr::null_mut(),
            i_icon: 0,
            dw_attributes: 0,
            sz_display_name: [0; 260],
            sz_type_name: [0; 80],
        };

        let ok = sh_get_file_info(
            wide_path.as_ptr(),
            0,
            &mut shfi,
            std::mem::size_of::<ShFileInfoW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        );
        if ok == 0 || shfi.h_icon.is_null() {
            return None;
        }

        let mut info = IconInfo {
            f_icon: 0,
            x_hotspot: 0,
            y_hotspot: 0,
            hbm_mask: std::ptr::null_mut(),
            hbm_color: std::ptr::null_mut(),
        };
        let got_info = get_icon_info(shfi.h_icon, &mut info) != 0;
        let _ = destroy_icon(shfi.h_icon);
        if !got_info {
            return None;
        }

        let mut src_w: i32 = 32;
        let mut src_h: i32 = 32;
        if !info.hbm_color.is_null() {
            let mut bm = WinBitmap {
                bm_type: 0,
                bm_width: 0,
                bm_height: 0,
                bm_width_bytes: 0,
                bm_planes: 0,
                bm_bits_pixel: 0,
                bm_bits: std::ptr::null_mut(),
            };
            let got_bm = get_object_w(
                info.hbm_color,
                std::mem::size_of::<WinBitmap>() as i32,
                (&mut bm as *mut WinBitmap).cast(),
            );
            if got_bm > 0 && bm.bm_width > 0 && bm.bm_height > 0 {
                src_w = bm.bm_width.clamp(16, 256);
                src_h = bm.bm_height.clamp(16, 256);
            }
        }

        let screen_dc = get_dc(HWND(std::ptr::null_mut()));
        let mut bgra = vec![0u8; (src_w as usize) * (src_h as usize) * 4];
        let mut dib_ok = false;

        if !screen_dc.is_null() && !info.hbm_color.is_null() {
            let mut bmi = BitmapInfoHeader {
                bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                bi_width: src_w,
                bi_height: -src_h, // Top-down matching true HiDPI bitmap size
                bi_planes: 1,
                bi_bit_count: 32,
                bi_compression: BI_RGB,
                bi_size_image: bgra.len() as u32,
                bi_x_pels_per_meter: 0,
                bi_y_pels_per_meter: 0,
                bi_clr_used: 0,
                bi_clr_important: 0,
            };
            dib_ok = get_di_bits(
                screen_dc,
                info.hbm_color,
                0,
                src_h as u32,
                bgra.as_mut_ptr().cast(),
                &mut bmi,
                DIB_RGB_COLORS,
            ) != 0;
        }

        if !screen_dc.is_null() {
            let _ = release_dc(HWND(std::ptr::null_mut()), screen_dc);
        }
        if !info.hbm_color.is_null() {
            let _ = delete_obj(info.hbm_color);
        }
        if !info.hbm_mask.is_null() {
            let _ = delete_obj(info.hbm_mask);
        }

        if !dib_ok {
            return None;
        }

        let has_alpha = bgra.as_chunks::<4>().0.iter().any(|px| px[3] != 0);
        let mut rgba = Vec::with_capacity(bgra.len());
        for px in bgra.as_chunks::<4>().0 {
            rgba.push(px[2]); // R
            rgba.push(px[1]); // G
            rgba.push(px[0]); // B
            rgba.push(if has_alpha { px[3] } else { 255 });
        }

        let centered_rgba =
            normalize_and_center_rgba_icon(&rgba, src_w as u32, src_h as u32, OUTPUT_ICON_SIZE);
        let img = RgbaImage::from_raw(OUTPUT_ICON_SIZE, OUTPUT_ICON_SIZE, centered_rgba)?;
        let mut png_bytes = Cursor::new(Vec::new());
        img.write_to(&mut png_bytes, ImageFormat::Png).ok()?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(png_bytes.into_inner());
        Some(format!("data:image/png;base64,{b64}"))
    }
}

#[cfg(not(target_os = "windows"))]
pub fn extract_shell_icon_data_url(_raw_path: &str) -> Option<String> {
    None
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
pub fn pick_app_native_dialog() -> Result<Option<PinnedAppCandidate>, CoreError> {
    type GetOpenFileNameWFn = unsafe extern "system" fn(*mut OpenFileNameW) -> i32;

    const OFN_EXPLORER: u32 = 0x0008_0000;
    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;

    let filter: Vec<u16> =
        "Applications (*.exe;*.lnk;*.bat;*.cmd)\0*.exe;*.lnk;*.bat;*.cmd\0All Files (*.*)\0*.*\0\0"
            .encode_utf16()
            .collect();
    let title: Vec<u16> = "Pin Application to GlassIsland\0".encode_utf16().collect();
    let mut file_buf = vec![0u16; 4096];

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
        flags: OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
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

    // SAFETY: `OpenFileNameW` points to valid UTF-16 buffers for the duration of `GetOpenFileNameW`.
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
        return Ok(None);
    }

    let end = file_buf.iter().position(|&c| c == 0).unwrap_or(0);
    if end == 0 {
        return Ok(None);
    }
    let path_str = String::from_utf16_lossy(&file_buf[..end]);
    let raw_name = Path::new(&path_str)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&path_str);
    let name = normalize_app_display_name(raw_name);
    let icon_data_url = extract_shell_icon_data_url(&path_str);

    Ok(Some(PinnedAppCandidate {
        name,
        path: path_str,
        icon_data_url,
    }))
}

#[cfg(not(target_os = "windows"))]
pub fn pick_app_native_dialog() -> Result<Option<PinnedAppCandidate>, CoreError> {
    Ok(None)
}

pub fn launch_app_path(path: &str) -> Result<(), CoreError> {
    let trimmed = path.trim();
    if trimmed.is_empty() || !Path::new(trimmed).exists() {
        return Err(CoreError::NotFound(format!(
            "Application not found: {trimmed}"
        )));
    }
    open_file_with_shell(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_display_names_and_filters_uninstallers() {
        assert_eq!(
            normalize_app_display_name("Visual Studio Code.lnk"),
            "Visual Studio Code"
        );
        assert_eq!(normalize_app_display_name("  Discord.EXE "), "Discord");
        assert_eq!(normalize_app_display_name("run_dev.bat"), "run_dev");
        assert_eq!(normalize_app_display_name("Spotify"), "Spotify");

        assert!(is_uninstaller_shortcut("Uninstall Visual Studio Code"));
        assert!(is_uninstaller_shortcut("Git Documentation"));
        assert!(is_uninstaller_shortcut("App Help & Readme"));
        assert!(!is_uninstaller_shortcut("Visual Studio Code"));
        assert!(!is_uninstaller_shortcut("Google Chrome"));
    }

    #[test]
    fn normalize_and_center_rgba_icon_recenters_bottom_right_shifted_artwork() {
        // Construct a 48x48 RGBA canvas with a 20x20 opaque square shifted into the bottom-right quadrant (x=28..48, y=28..48)
        let src_w = 48u32;
        let src_h = 48u32;
        let mut src = vec![0u8; (src_w * src_h * 4) as usize];
        for y in 28..48 {
            for x in 28..48 {
                let idx = ((y * src_w + x) * 4) as usize;
                src[idx] = 56;
                src[idx + 1] = 189;
                src[idx + 2] = 248;
                src[idx + 3] = 255;
            }
        }

        let target = 64u32;
        let out = normalize_and_center_rgba_icon(&src, src_w, src_h, target);
        assert_eq!(out.len(), (target * target * 4) as usize);

        let mut min_x = target;
        let mut max_x = 0u32;
        let mut min_y = target;
        let mut max_y = 0u32;
        let mut sum_x = 0.0f64;
        let mut sum_y = 0.0f64;
        let mut count = 0.0f64;

        for y in 0..target {
            for x in 0..target {
                let a = out[((y * target + x) * 4 + 3) as usize];
                if a > 8 {
                    min_x = min_x.min(x);
                    max_x = max_x.max(x);
                    min_y = min_y.min(y);
                    max_y = max_y.max(y);
                    sum_x += f64::from(x);
                    sum_y += f64::from(y);
                    count += 1.0;
                }
            }
        }

        assert!(count > 0.0, "centered icon must contain opaque pixels");
        // Verify zero edge clipping (~8% inset on every side of 64x64)
        assert!(min_x >= 4 && max_x <= target - 5);
        assert!(min_y >= 4 && max_y <= target - 5);
        // Verify optical centroid is dead-center at (31.5, 31.5) within <= 1px
        let cx = sum_x / count;
        let cy = sum_y / count;
        assert!((cx - 31.5).abs() <= 1.0, "expected cx ~31.5, got {cx}");
        assert!((cy - 31.5).abs() <= 1.0, "expected cy ~31.5, got {cy}");
    }
}
