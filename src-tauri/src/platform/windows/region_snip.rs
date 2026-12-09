//! Native Win32 frozen-screen drag-to-select Region Screenshot & Region OCR overlay (`FEAT-3.6.0`).
//! All `unsafe` blocks are strictly contained in this Windows platform module with `// SAFETY:` comments.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::core::CoreError;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RegionCaptureResult {
    pub file_path: String,
    pub width: u32,
    pub height: u32,
    pub data_url_preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RegionOcrResult {
    pub text: String,
    pub file_path: String,
    pub line_count: usize,
}

/// Normalizes any two drag endpoints into `(left, top, width, height)` with non-negative extents.
pub fn normalize_selection_rect(x1: i32, y1: i32, x2: i32, y2: i32) -> (i32, i32, i32, i32) {
    let left = x1.min(x2);
    let top = y1.min(y2);
    let right = x1.max(x2);
    let bottom = y1.max(y2);
    (
        left,
        top,
        right.saturating_sub(left),
        bottom.saturating_sub(top),
    )
}

/// Returns `true` when the selected region is large enough (`>= 8x8`) to save or OCR cleanly.
pub fn is_valid_selection_rect(width: i32, height: i32) -> bool {
    width >= 8 && height >= 8
}

/// Crops a `(left, top, width, height)` sub-rectangle from a top-down 32-bit BGRA buffer.
pub fn crop_bgra_buffer(
    src: &[u8],
    src_w: u32,
    src_h: u32,
    left: u32,
    top: u32,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, CoreError> {
    if width == 0
        || height == 0
        || left.saturating_add(width) > src_w
        || top.saturating_add(height) > src_h
    {
        return Err(CoreError::Validation(
            "Crop rectangle is outside captured desktop bounds".to_owned(),
        ));
    }
    let src_stride = (src_w as usize)
        .checked_mul(4)
        .ok_or_else(|| CoreError::Validation("Source stride overflow".to_owned()))?;
    let expected_src = src_stride
        .checked_mul(src_h as usize)
        .ok_or_else(|| CoreError::Validation("Source size overflow".to_owned()))?;
    if src.len() < expected_src {
        return Err(CoreError::Validation(
            "Source BGRA buffer smaller than expected".to_owned(),
        ));
    }

    let dst_stride = (width as usize) * 4;
    let mut out = vec![0u8; dst_stride * (height as usize)];
    for row in 0..(height as usize) {
        let src_off = ((top as usize) + row) * src_stride + (left as usize) * 4;
        let dst_off = row * dst_stride;
        out[dst_off..dst_off + dst_stride].copy_from_slice(&src[src_off..src_off + dst_stride]);
    }
    Ok(out)
}

pub fn region_captures_folder_path() -> Result<PathBuf, CoreError> {
    let profile = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .ok_or_else(|| {
            CoreError::Internal("USERPROFILE environment variable missing".to_owned())
        })?;
    Ok(profile.join("Pictures").join("GlassIsland Captures"))
}

#[cfg(target_os = "windows")]
mod win32_snip {
    use super::*;
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr::{null, null_mut};

    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateDIBSection,
        CreatePen, CreateSolidBrush, DeleteDC, DeleteObject, EndPaint, FillRect, GetDC,
        GetStockObject, InvalidateRect, Rectangle, ReleaseDC, SelectObject, SetBkMode,
        SetTextColor, TextOutW, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC,
        HGDIOBJ, NULL_BRUSH, PAINTSTRUCT, PS_SOLID, SRCCOPY, TRANSPARENT,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, VK_ESCAPE};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
        GetSystemMetrics, IsWindow, LoadCursorW, PostQuitMessage, RegisterClassW, SetCursor,
        SetForegroundWindow, ShowWindow, TranslateMessage, UnregisterClassW, CS_HREDRAW,
        CS_VREDRAW, IDC_CROSS, MSG, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN, SW_SHOW, WM_DESTROY, WM_ERASEBKGND, WM_KEYDOWN, WM_LBUTTONDOWN,
        WM_LBUTTONUP, WM_MOUSEMOVE, WM_PAINT, WM_RBUTTONDOWN, WM_SETCURSOR, WNDCLASSW,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP, WS_VISIBLE,
    };

    use crate::platform::windows::capture::{
        build_thumbnail_data_url, capture_region_bgra, encode_bgra_to_png,
        write_bgra_to_clipboard_dib,
    };

    struct OverlayState {
        width: i32,
        height: i32,
        dc_dimmed: HDC,
        bmp_dimmed: HBITMAP,
        old_dimmed: HGDIOBJ,
        dc_bright: HDC,
        bmp_bright: HBITMAP,
        old_bright: HGDIOBJ,
        dc_back: HDC,
        bmp_back: HBITMAP,
        old_back: HGDIOBJ,
        dragging: bool,
        start_x: i32,
        start_y: i32,
        curr_x: i32,
        curr_y: i32,
        confirmed: bool,
        cancelled: bool,
    }

    thread_local! {
        static ACTIVE_SNIP: RefCell<Option<OverlayState>> = const { RefCell::new(None) };
    }

    fn loword_i32(lparam: LPARAM) -> i32 {
        (lparam.0 as i16) as i32
    }

    fn hiword_i32(lparam: LPARAM) -> i32 {
        ((lparam.0 >> 16) as i16) as i32
    }

    fn create_dib_from_bgra(
        screen_dc: HDC,
        width: i32,
        height: i32,
        bgra: &[u8],
    ) -> Result<(HDC, HBITMAP, HGDIOBJ), CoreError> {
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height, // Top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                biSizeImage: bgra.len() as u32,
                ..Default::default()
            },
            ..Default::default()
        };

        // SAFETY: Allocates a compatible memory DC and top-down 32-bit DIB section, copies the
        // exact BGRA frame into `bits`, and cleans up all handles on failure.
        unsafe {
            let mem_dc = CreateCompatibleDC(Some(screen_dc));
            if mem_dc.is_invalid() {
                return Err(CoreError::Win32("CreateCompatibleDC failed".to_owned()));
            }
            let mut bits: *mut c_void = null_mut();
            let hbm = match CreateDIBSection(Some(mem_dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
            {
                Ok(bmp) if !bmp.is_invalid() && !bits.is_null() => bmp,
                _ => {
                    let _ = DeleteDC(mem_dc);
                    return Err(CoreError::Win32("CreateDIBSection failed".to_owned()));
                }
            };
            std::ptr::copy_nonoverlapping(bgra.as_ptr(), bits.cast::<u8>(), bgra.len());
            let old = SelectObject(mem_dc, hbm.into());
            Ok((mem_dc, hbm, old))
        }
    }

    unsafe extern "system" fn snip_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_SETCURSOR => {
                // SAFETY: `LoadCursorW` + `SetCursor` with standard system `IDC_CROSS`.
                unsafe {
                    if let Ok(cursor) = LoadCursorW(None, IDC_CROSS) {
                        let _ = SetCursor(Some(cursor));
                    }
                }
                LRESULT(1)
            }
            WM_ERASEBKGND => LRESULT(1),
            WM_LBUTTONDOWN => {
                let x = loword_i32(lparam);
                let y = hiword_i32(lparam);
                ACTIVE_SNIP.with(|cell| {
                    if let Some(st) = cell.borrow_mut().as_mut() {
                        st.dragging = true;
                        st.start_x = x;
                        st.start_y = y;
                        st.curr_x = x;
                        st.curr_y = y;
                    }
                });
                // SAFETY: Captures mouse pointer for the active modal overlay window.
                unsafe {
                    let _ = SetCapture(hwnd);
                    let _ = InvalidateRect(Some(hwnd), None, false);
                }
                LRESULT(0)
            }
            WM_MOUSEMOVE => {
                let mut should_repaint = false;
                let x = loword_i32(lparam);
                let y = hiword_i32(lparam);
                ACTIVE_SNIP.with(|cell| {
                    if let Some(st) = cell.borrow_mut().as_mut() {
                        if st.dragging {
                            st.curr_x = x.clamp(0, st.width);
                            st.curr_y = y.clamp(0, st.height);
                            should_repaint = true;
                        }
                    }
                });
                if should_repaint {
                    // SAFETY: Triggers redraw of the active overlay window.
                    unsafe {
                        let _ = InvalidateRect(Some(hwnd), None, false);
                    }
                }
                LRESULT(0)
            }
            WM_LBUTTONUP => {
                let x = loword_i32(lparam);
                let y = hiword_i32(lparam);
                let mut finish = false;
                ACTIVE_SNIP.with(|cell| {
                    if let Some(st) = cell.borrow_mut().as_mut() {
                        if st.dragging {
                            st.dragging = false;
                            st.curr_x = x.clamp(0, st.width);
                            st.curr_y = y.clamp(0, st.height);
                            st.confirmed = true;
                            finish = true;
                        }
                    }
                });
                // SAFETY: Releases mouse capture and closes overlay window once selection finishes.
                unsafe {
                    let _ = ReleaseCapture();
                    if finish {
                        let _ = DestroyWindow(hwnd);
                    }
                }
                LRESULT(0)
            }
            WM_RBUTTONDOWN => {
                ACTIVE_SNIP.with(|cell| {
                    if let Some(st) = cell.borrow_mut().as_mut() {
                        st.cancelled = true;
                    }
                });
                // SAFETY: Cancels overlay cleanly on right-click.
                unsafe {
                    let _ = ReleaseCapture();
                    let _ = DestroyWindow(hwnd);
                }
                LRESULT(0)
            }
            WM_KEYDOWN => {
                if wparam.0 as u16 == VK_ESCAPE.0 {
                    ACTIVE_SNIP.with(|cell| {
                        if let Some(st) = cell.borrow_mut().as_mut() {
                            st.cancelled = true;
                        }
                    });
                    // SAFETY: Cancels overlay cleanly on Escape.
                    unsafe {
                        let _ = ReleaseCapture();
                        let _ = DestroyWindow(hwnd);
                    }
                    return LRESULT(0);
                }
                // SAFETY: Default handling for other keys.
                unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
            }
            WM_PAINT => {
                // SAFETY: Double-buffered GDI paint using pre-allocated DCs and restoring all
                // selected pens/brushes before deleting them.
                unsafe {
                    let mut ps = PAINTSTRUCT::default();
                    let hdc = BeginPaint(hwnd, &mut ps);
                    ACTIVE_SNIP.with(|cell| {
                        if let Some(st) = cell.borrow().as_ref() {
                            let _ = BitBlt(
                                st.dc_back,
                                0,
                                0,
                                st.width,
                                st.height,
                                Some(st.dc_dimmed),
                                0,
                                0,
                                SRCCOPY,
                            );

                            if st.dragging {
                                let (left, top, w, h) = normalize_selection_rect(
                                    st.start_x, st.start_y, st.curr_x, st.curr_y,
                                );
                                if w >= 2 && h >= 2 {
                                    // Undimmed bright cutout inside selection rect
                                    let _ = BitBlt(
                                        st.dc_back,
                                        left,
                                        top,
                                        w,
                                        h,
                                        Some(st.dc_bright),
                                        left,
                                        top,
                                        SRCCOPY,
                                    );

                                    // Crisp 2px cyan (#38BDF8 -> COLORREF 0x00F8BD38) border
                                    let pen = CreatePen(PS_SOLID, 2, COLORREF(0x00F8_BD38));
                                    let old_pen = SelectObject(st.dc_back, pen.into());
                                    let old_brush =
                                        SelectObject(st.dc_back, GetStockObject(NULL_BRUSH));
                                    let _ = Rectangle(st.dc_back, left, top, left + w, top + h);
                                    let _ = SelectObject(st.dc_back, old_brush);
                                    let _ = SelectObject(st.dc_back, old_pen);
                                    let _ = DeleteObject(pen.into());

                                    // Clean W x H pixel badge near top-left corner
                                    let label = format!(" {w} × {h} ");
                                    let label_u16: Vec<u16> = label.encode_utf16().collect();
                                    let badge_w = ((label.len() as i32) * 8).max(58);
                                    let badge_h = 20;
                                    let bx = left.clamp(4, (st.width - badge_w - 4).max(4));
                                    let by = if top >= badge_h + 6 {
                                        top - badge_h - 4
                                    } else {
                                        (top + 6).min((st.height - badge_h - 4).max(4))
                                    };
                                    let badge_rect = RECT {
                                        left: bx,
                                        top: by,
                                        right: bx + badge_w,
                                        bottom: by + badge_h,
                                    };
                                    let badge_brush = CreateSolidBrush(COLORREF(0x0014_0D09));
                                    let _ = FillRect(st.dc_back, &badge_rect, badge_brush);
                                    let _ = DeleteObject(badge_brush.into());
                                    let _ = SetBkMode(st.dc_back, TRANSPARENT);
                                    let _ = SetTextColor(st.dc_back, COLORREF(0x00FF_FFFF));
                                    let _ = TextOutW(st.dc_back, bx + 4, by + 2, &label_u16);
                                }
                            }

                            let _ = BitBlt(
                                hdc,
                                0,
                                0,
                                st.width,
                                st.height,
                                Some(st.dc_back),
                                0,
                                0,
                                SRCCOPY,
                            );
                        }
                    });
                    let _ = EndPaint(hwnd, &ps);
                }
                LRESULT(0)
            }
            WM_DESTROY => {
                // SAFETY: Signals modal message loop on this thread to exit.
                unsafe { PostQuitMessage(0) };
                LRESULT(0)
            }
            _ => {
                // SAFETY: Standard fallback window procedure.
                unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
            }
        }
    }

    pub fn run_interactive_region_snip() -> Result<Option<RegionCaptureResult>, CoreError> {
        // SAFETY: `GetSystemMetrics` is a pure read-only Win32 query.
        let (vx, vy, vw, vh) = unsafe {
            let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let w = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let h = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            if w > 0 && h > 0 {
                (x, y, w, h)
            } else {
                (0, 0, 1920, 1080)
            }
        };

        let frozen_bgra = capture_region_bgra(vx, vy, vw, vh)?;

        // Pre-dim desktop frame by ~45% so WM_PAINT is pure zero-overhead BitBlt
        let mut dimmed_bgra = vec![0u8; frozen_bgra.len()];
        for (src, dst) in frozen_bgra
            .as_chunks::<4>()
            .0
            .iter()
            .zip(dimmed_bgra.as_chunks_mut::<4>().0.iter_mut())
        {
            dst[0] = ((u16::from(src[0]) * 140) >> 8) as u8;
            dst[1] = ((u16::from(src[1]) * 140) >> 8) as u8;
            dst[2] = ((u16::from(src[2]) * 140) >> 8) as u8;
            dst[3] = 255;
        }

        // SAFETY: Allocates GDI resources, registers a temporary modal overlay class, runs
        // a local message loop, and guarantees full cleanup of every GDI handle and window class.
        let selection: Option<(i32, i32, i32, i32)> = unsafe {
            let screen_dc = GetDC(None);
            if screen_dc.is_invalid() {
                return Err(CoreError::Win32("GetDC(None) failed".to_owned()));
            }

            let (dc_dimmed, bmp_dimmed, old_dimmed) =
                match create_dib_from_bgra(screen_dc, vw, vh, &dimmed_bgra) {
                    Ok(v) => v,
                    Err(e) => {
                        let _ = ReleaseDC(None, screen_dc);
                        return Err(e);
                    }
                };
            let (dc_bright, bmp_bright, old_bright) =
                match create_dib_from_bgra(screen_dc, vw, vh, &frozen_bgra) {
                    Ok(v) => v,
                    Err(e) => {
                        let _ = SelectObject(dc_dimmed, old_dimmed);
                        let _ = DeleteObject(bmp_dimmed.into());
                        let _ = DeleteDC(dc_dimmed);
                        let _ = ReleaseDC(None, screen_dc);
                        return Err(e);
                    }
                };
            let dc_back = CreateCompatibleDC(Some(screen_dc));
            let bmp_back = CreateCompatibleBitmap(screen_dc, vw, vh);
            let old_back = SelectObject(dc_back, bmp_back.into());
            let _ = ReleaseDC(None, screen_dc);

            let hinstance: HINSTANCE = GetModuleHandleW(None)
                .map(HINSTANCE::from)
                .unwrap_or_default();
            let class_name = w!("GlassIslandRegionSnipOverlay");
            let wc = WNDCLASSW {
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(snip_wnd_proc),
                hInstance: hinstance,
                hCursor: LoadCursorW(None, IDC_CROSS).unwrap_or_default(),
                lpszClassName: class_name,
                ..Default::default()
            };
            let _ = RegisterClassW(&wc);

            ACTIVE_SNIP.with(|cell| {
                *cell.borrow_mut() = Some(OverlayState {
                    width: vw,
                    height: vh,
                    dc_dimmed,
                    bmp_dimmed,
                    old_dimmed,
                    dc_bright,
                    bmp_bright,
                    old_bright,
                    dc_back,
                    bmp_back,
                    old_back,
                    dragging: false,
                    start_x: 0,
                    start_y: 0,
                    curr_x: 0,
                    curr_y: 0,
                    confirmed: false,
                    cancelled: false,
                });
            });

            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                class_name,
                PCWSTR(null()),
                WS_POPUP | WS_VISIBLE,
                vx,
                vy,
                vw,
                vh,
                None,
                None,
                Some(hinstance),
                None,
            );

            if let Ok(win) = hwnd {
                let _ = ShowWindow(win, SW_SHOW);
                let _ = SetForegroundWindow(win);
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                let _ = ReleaseCapture();
                if IsWindow(Some(win)).as_bool() {
                    let _ = DestroyWindow(win);
                }
            }

            let mut out_rect = None;
            ACTIVE_SNIP.with(|cell| {
                if let Some(st) = cell.borrow_mut().take() {
                    if st.confirmed && !st.cancelled {
                        let (l, t, w, h) =
                            normalize_selection_rect(st.start_x, st.start_y, st.curr_x, st.curr_y);
                        if is_valid_selection_rect(w, h) {
                            out_rect = Some((l, t, w, h));
                        }
                    }
                    let _ = SelectObject(st.dc_back, st.old_back);
                    let _ = DeleteObject(st.bmp_back.into());
                    let _ = DeleteDC(st.dc_back);

                    let _ = SelectObject(st.dc_bright, st.old_bright);
                    let _ = DeleteObject(st.bmp_bright.into());
                    let _ = DeleteDC(st.dc_bright);

                    let _ = SelectObject(st.dc_dimmed, st.old_dimmed);
                    let _ = DeleteObject(st.bmp_dimmed.into());
                    let _ = DeleteDC(st.dc_dimmed);
                }
            });

            let _ = UnregisterClassW(class_name, Some(hinstance));
            out_rect
        };

        let Some((left, top, width, height)) = selection else {
            return Ok(None);
        };

        let cropped = crop_bgra_buffer(
            &frozen_bgra,
            vw as u32,
            vh as u32,
            left.max(0) as u32,
            top.max(0) as u32,
            width as u32,
            height as u32,
        )?;

        let png_bytes = encode_bgra_to_png(&cropped, width as u32, height as u32)?;
        let folder = region_captures_folder_path()?;
        std::fs::create_dir_all(&folder).map_err(|err| {
            CoreError::Internal(format!("Failed to create captures folder: {err}"))
        })?;
        let filename = format!("snip_{}.png", chrono::Local::now().format("%Y%m%d_%H%M%S"));
        let file_path = folder.join(&filename);
        std::fs::write(&file_path, &png_bytes)
            .map_err(|err| CoreError::Internal(format!("Failed to save region snip PNG: {err}")))?;

        let _ = write_bgra_to_clipboard_dib(&cropped, width as u32, height as u32);
        let preview = build_thumbnail_data_url(&cropped, width as u32, height as u32)?;

        Ok(Some(RegionCaptureResult {
            file_path: file_path.to_string_lossy().into_owned(),
            width: width as u32,
            height: height as u32,
            data_url_preview: preview,
        }))
    }
}

pub fn capture_region_interactive() -> Result<Option<RegionCaptureResult>, CoreError> {
    #[cfg(target_os = "windows")]
    {
        win32_snip::run_interactive_region_snip()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err(CoreError::Win32(
            "Region snip is only supported on Windows".to_owned(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_selection_rect_in_all_drag_directions() {
        assert_eq!(
            normalize_selection_rect(10, 20, 110, 120),
            (10, 20, 100, 100)
        );
        assert_eq!(
            normalize_selection_rect(110, 120, 10, 20),
            (10, 20, 100, 100)
        );
        assert_eq!(
            normalize_selection_rect(110, 20, 10, 120),
            (10, 20, 100, 100)
        );
        assert_eq!(
            normalize_selection_rect(10, 120, 110, 20),
            (10, 20, 100, 100)
        );
        assert_eq!(normalize_selection_rect(50, 50, 50, 50), (50, 50, 0, 0));
    }

    #[test]
    fn validates_minimum_selection_size() {
        assert!(!is_valid_selection_rect(0, 0));
        assert!(!is_valid_selection_rect(7, 20));
        assert!(!is_valid_selection_rect(20, 7));
        assert!(!is_valid_selection_rect(-10, 20));
        assert!(is_valid_selection_rect(8, 8));
        assert!(is_valid_selection_rect(320, 180));
    }

    #[test]
    fn crops_bgra_sub_rectangle_accurately() {
        // 4x4 synthetic BGRA where pixel (x, y) has B=x, G=y, R=255, A=255
        let mut src = Vec::with_capacity(4 * 4 * 4);
        for y in 0u8..4 {
            for x in 0u8..4 {
                src.extend_from_slice(&[x, y, 255, 255]);
            }
        }
        let cropped = crop_bgra_buffer(&src, 4, 4, 1, 2, 2, 2).expect("crop 2x2");
        assert_eq!(cropped.len(), 2 * 2 * 4);
        assert_eq!(&cropped[0..4], &[1, 2, 255, 255]);
        assert_eq!(&cropped[4..8], &[2, 2, 255, 255]);
        assert_eq!(&cropped[8..12], &[1, 3, 255, 255]);
        assert_eq!(&cropped[12..16], &[2, 3, 255, 255]);

        // Reject out-of-bounds crop
        assert!(crop_bgra_buffer(&src, 4, 4, 3, 3, 2, 2).is_err());
    }
}
