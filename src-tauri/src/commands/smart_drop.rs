//! Local Smart Drop Zone media processing engine (`FEAT-3.9.0`):
//! - Compress images (JPEG quality 30..=95)
//! - Convert images between PNG, WebP, and JPEG (alpha-safe white flattening for JPEG)
//! - Merge 1+ images into a standard PDF 1.4 document with exact `xref` table (pure Rust, zero new crates)
//! - Inspect dropped files & reveal outputs in Windows Explorer

use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
use serde::{Deserialize, Serialize};

use crate::core::{AppError, AppResult, CoreError};

const MAX_BATCH_FILES: usize = 50;
const MAX_SINGLE_FILE_BYTES: u64 = 100 * 1024 * 1024;
const PDF_MAX_PAGE_WIDTH_PT: f64 = 595.28; // Standard A4 width in PDF points

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SmartDropFileInfo {
    pub path: String,
    pub file_name: String,
    pub extension: String,
    pub size_bytes: u64,
    pub is_image: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SmartDropFileResult {
    pub input_path: String,
    pub output_path: String,
    pub file_name: String,
    pub input_bytes: u64,
    pub output_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SmartDropBatchResult {
    pub outputs: Vec<SmartDropFileResult>,
    pub total_input_bytes: u64,
    pub total_output_bytes: u64,
    pub saved_percent: f64,
    pub output_dir: String,
}

/// Returns `true` for image extensions supported by the local `image` encoder/decoder.
pub fn is_supported_image_extension(ext: &str) -> bool {
    matches!(
        ext.trim()
            .trim_start_matches('.')
            .to_ascii_lowercase()
            .as_str(),
        "png" | "jpg" | "jpeg" | "webp"
    )
}

/// Returns a collision-safe output path inside `dir` that never overwrites an existing file
/// (`stem.ext`, then `stem-1.ext`, `stem-2.ext`, ...).
pub fn next_non_colliding_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let clean_stem = if stem.trim().is_empty() {
        "output"
    } else {
        stem.trim()
    };
    let clean_ext = ext.trim().trim_start_matches('.');
    let first = dir.join(format!("{clean_stem}.{clean_ext}"));
    if !first.exists() {
        return first;
    }
    for idx in 1..=9999u32 {
        let candidate = dir.join(format!("{clean_stem}-{idx}.{clean_ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    let ts = chrono::Utc::now().timestamp_millis();
    dir.join(format!("{clean_stem}-{ts}.{clean_ext}"))
}

/// Sanitizes an optional PDF filename stem to safe Windows filename characters.
pub fn sanitize_pdf_stem(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .strip_suffix(".pdf")
        .or_else(|| raw.trim().strip_suffix(".PDF"))
        .unwrap_or(raw.trim());
    let cleaned: String = trimmed
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == ' ' {
                ch
            } else {
                '-'
            }
        })
        .collect();
    let collapsed = cleaned.trim().trim_matches('-');
    if collapsed.is_empty() {
        let ts = chrono::Local::now().format("%Y%m%d-%H%M%S");
        format!("GlassIsland-Merged-{ts}")
    } else {
        collapsed.to_owned()
    }
}

/// Flattens any `DynamicImage` (including RGBA with transparency) onto a crisp white background.
pub fn flatten_to_rgb8(img: &DynamicImage) -> RgbImage {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut rgb = RgbImage::new(w, h);
    for (x, y, px) in rgba.enumerate_pixels() {
        let [r, g, b, a] = px.0;
        if a == 255 {
            rgb.put_pixel(x, y, Rgb([r, g, b]));
        } else if a == 0 {
            rgb.put_pixel(x, y, Rgb([255, 255, 255]));
        } else {
            let alpha = u16::from(a);
            let inv = 255u16.saturating_sub(alpha);
            let out_r = ((u16::from(r) * alpha + 255 * inv) / 255) as u8;
            let out_g = ((u16::from(g) * alpha + 255 * inv) / 255) as u8;
            let out_b = ((u16::from(b) * alpha + 255 * inv) / 255) as u8;
            rgb.put_pixel(x, y, Rgb([out_r, out_g, out_b]));
        }
    }
    rgb
}

fn encode_rgb8_as_jpeg(rgb: &RgbImage, quality: u8) -> Result<Vec<u8>, CoreError> {
    let mut out = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(&mut out, quality.clamp(30, 95));
    encoder
        .encode_image(rgb)
        .map_err(|err| CoreError::Internal(format!("JPEG encode failed: {err}")))?;
    Ok(out)
}

/// Pure-Rust, zero-crate PDF 1.4 builder embedding JPEG pages proportionally (`A4` max width)
/// with exact byte-offset `xref` table, `trailer`, `startxref`, and `%%EOF`.
pub fn build_pdf_from_jpeg_pages(pages: &[(u32, u32, Vec<u8>)]) -> Vec<u8> {
    let mut pdf: Vec<u8> = Vec::new();
    pdf.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

    let page_count = pages.len();
    let total_objects = 2 + page_count * 3;
    let mut offsets: Vec<usize> = vec![0; total_objects + 1];

    // Object 1: Catalog
    offsets[1] = pdf.len();
    pdf.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    // Object 2: Pages
    offsets[2] = pdf.len();
    let mut kids = String::new();
    for idx in 0..page_count {
        let page_obj_id = 3 + idx * 3;
        if !kids.is_empty() {
            kids.push(' ');
        }
        kids.push_str(&format!("{page_obj_id} 0 R"));
    }
    pdf.extend_from_slice(
        format!("2 0 obj\n<< /Type /Pages /Kids [{kids}] /Count {page_count} >>\nendobj\n")
            .as_bytes(),
    );

    // Objects 3..: Per-page (Page, Image XObject, Content stream)
    for (idx, (px_w, px_h, jpeg_bytes)) in pages.iter().enumerate() {
        let safe_w = (*px_w).max(1) as f64;
        let safe_h = (*px_h).max(1) as f64;
        let pt_w = safe_w.min(PDF_MAX_PAGE_WIDTH_PT);
        let pt_h = pt_w * (safe_h / safe_w);

        let page_obj_id = 3 + idx * 3;
        let img_obj_id = 4 + idx * 3;
        let content_obj_id = 5 + idx * 3;

        // Page object
        offsets[page_obj_id] = pdf.len();
        let page_dict = format!(
            "{page_obj_id} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {pt_w:.2} {pt_h:.2}] /Resources << /XObject << /Im{idx} {img_obj_id} 0 R >> >> /Contents {content_obj_id} 0 R >>\nendobj\n"
        );
        pdf.extend_from_slice(page_dict.as_bytes());

        // Image XObject
        offsets[img_obj_id] = pdf.len();
        let img_header = format!(
            "{img_obj_id} 0 obj\n<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
            (*px_w).max(1),
            (*px_h).max(1),
            jpeg_bytes.len()
        );
        pdf.extend_from_slice(img_header.as_bytes());
        pdf.extend_from_slice(jpeg_bytes);
        pdf.extend_from_slice(b"\nendstream\nendobj\n");

        // Content stream
        let content = format!("q {pt_w:.2} 0 0 {pt_h:.2} 0 0 cm /Im{idx} Do Q\n");
        offsets[content_obj_id] = pdf.len();
        let content_obj = format!(
            "{content_obj_id} 0 obj\n<< /Length {} >>\nstream\n{content}endstream\nendobj\n",
            content.len()
        );
        pdf.extend_from_slice(content_obj.as_bytes());
    }

    // Exact xref table
    let xref_offset = pdf.len();
    let xref_count = total_objects + 1;
    pdf.extend_from_slice(format!("xref\n0 {xref_count}\n").as_bytes());
    pdf.extend_from_slice(b"0000000000 65535 f \n");
    for offset in offsets.iter().skip(1) {
        pdf.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
    }

    let trailer =
        format!("trailer\n<< /Size {xref_count} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n");
    pdf.extend_from_slice(trailer.as_bytes());
    pdf
}

fn validate_image_paths(paths: &[String]) -> Result<Vec<PathBuf>, CoreError> {
    if paths.is_empty() {
        return Err(CoreError::Validation(
            "Select or drop at least one image file".to_owned(),
        ));
    }
    if paths.len() > MAX_BATCH_FILES {
        return Err(CoreError::Validation(format!(
            "Too many files (maximum {MAX_BATCH_FILES} per batch)"
        )));
    }
    let mut valid = Vec::with_capacity(paths.len());
    for raw in paths {
        let p = PathBuf::from(raw.trim());
        let meta = fs::metadata(&p)
            .map_err(|_| CoreError::Validation(format!("File not found: {}", p.display())))?;
        if !meta.is_file() {
            return Err(CoreError::Validation(format!(
                "Path is not a file: {}",
                p.display()
            )));
        }
        if meta.len() > MAX_SINGLE_FILE_BYTES {
            return Err(CoreError::Validation(format!(
                "File exceeds 100 MB limit: {}",
                p.display()
            )));
        }
        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
        if !is_supported_image_extension(ext) {
            return Err(CoreError::Validation(format!(
                "Unsupported image format (.{ext}). Supported: PNG, JPG/JPEG, WebP"
            )));
        }
        valid.push(p);
    }
    Ok(valid)
}

fn compute_saved_percent(total_in: u64, total_out: u64) -> f64 {
    if total_in == 0 || total_out >= total_in {
        return 0.0;
    }
    let saved = (total_in - total_out) as f64 / total_in as f64 * 100.0;
    (saved * 10.0).round() / 10.0
}

pub fn compress_images_sync(
    paths: &[String],
    quality: u8,
) -> Result<SmartDropBatchResult, CoreError> {
    let valid_paths = validate_image_paths(paths)?;
    let clamped_quality = quality.clamp(30, 95);
    let mut outputs = Vec::with_capacity(valid_paths.len());
    let mut total_in = 0u64;
    let mut total_out = 0u64;

    for path in &valid_paths {
        let input_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        let decoded = image::open(path).map_err(|err| {
            CoreError::Validation(format!("Failed to decode {}: {err}", path.display()))
        })?;
        let rgb = flatten_to_rgb8(&decoded);
        let encoded = encode_rgb8_as_jpeg(&rgb, clamped_quality)?;

        let parent = path.parent().unwrap_or_else(|| Path::new("."));
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("image");
        let out_path = next_non_colliding_path(parent, &format!("{stem}-compressed"), "jpg");
        fs::write(&out_path, &encoded).map_err(|err| {
            CoreError::Internal(format!("Failed to write {}: {err}", out_path.display()))
        })?;

        let output_bytes = encoded.len() as u64;
        total_in = total_in.saturating_add(input_bytes);
        total_out = total_out.saturating_add(output_bytes);
        outputs.push(SmartDropFileResult {
            input_path: path.to_string_lossy().into_owned(),
            output_path: out_path.to_string_lossy().into_owned(),
            file_name: out_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("output.jpg")
                .to_owned(),
            input_bytes,
            output_bytes,
        });
    }

    let output_dir = valid_paths
        .first()
        .and_then(|p| p.parent())
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();

    Ok(SmartDropBatchResult {
        outputs,
        total_input_bytes: total_in,
        total_output_bytes: total_out,
        saved_percent: compute_saved_percent(total_in, total_out),
        output_dir,
    })
}

pub fn convert_images_sync(
    paths: &[String],
    target_format: &str,
) -> Result<SmartDropBatchResult, CoreError> {
    let valid_paths = validate_image_paths(paths)?;
    let normalized = target_format.trim().to_ascii_lowercase();
    let (ext, fmt) = match normalized.as_str() {
        "png" => ("png", ImageFormat::Png),
        "webp" => ("webp", ImageFormat::WebP),
        "jpg" | "jpeg" => ("jpg", ImageFormat::Jpeg),
        other => {
            return Err(CoreError::Validation(format!(
                "Unsupported target format '{other}'. Use png, webp, or jpeg"
            )));
        }
    };

    let mut outputs = Vec::with_capacity(valid_paths.len());
    let mut total_in = 0u64;
    let mut total_out = 0u64;

    for path in &valid_paths {
        let input_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        let decoded = image::open(path).map_err(|err| {
            CoreError::Validation(format!("Failed to decode {}: {err}", path.display()))
        })?;

        let encoded = match fmt {
            ImageFormat::Jpeg => {
                let rgb = flatten_to_rgb8(&decoded);
                encode_rgb8_as_jpeg(&rgb, 90)?
            }
            ImageFormat::Png | ImageFormat::WebP => {
                let mut cursor = Cursor::new(Vec::new());
                decoded.write_to(&mut cursor, fmt).map_err(|err| {
                    CoreError::Internal(format!("Failed to encode as {ext}: {err}"))
                })?;
                cursor.into_inner()
            }
            _ => Vec::new(),
        };

        let parent = path.parent().unwrap_or_else(|| Path::new("."));
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("image");
        let out_path = next_non_colliding_path(parent, stem, ext);
        fs::write(&out_path, &encoded).map_err(|err| {
            CoreError::Internal(format!("Failed to write {}: {err}", out_path.display()))
        })?;

        let output_bytes = encoded.len() as u64;
        total_in = total_in.saturating_add(input_bytes);
        total_out = total_out.saturating_add(output_bytes);
        outputs.push(SmartDropFileResult {
            input_path: path.to_string_lossy().into_owned(),
            output_path: out_path.to_string_lossy().into_owned(),
            file_name: out_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("output")
                .to_owned(),
            input_bytes,
            output_bytes,
        });
    }

    let output_dir = valid_paths
        .first()
        .and_then(|p| p.parent())
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();

    Ok(SmartDropBatchResult {
        outputs,
        total_input_bytes: total_in,
        total_output_bytes: total_out,
        saved_percent: compute_saved_percent(total_in, total_out),
        output_dir,
    })
}

pub fn merge_images_to_pdf_sync(
    paths: &[String],
    output_name: Option<String>,
) -> Result<SmartDropBatchResult, CoreError> {
    let valid_paths = validate_image_paths(paths)?;
    let mut pages = Vec::with_capacity(valid_paths.len());
    let mut total_in = 0u64;

    for path in &valid_paths {
        let input_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        total_in = total_in.saturating_add(input_bytes);
        let decoded = image::open(path).map_err(|err| {
            CoreError::Validation(format!("Failed to decode {}: {err}", path.display()))
        })?;
        let rgb = flatten_to_rgb8(&decoded);
        let (w, h) = rgb.dimensions();
        let jpeg_bytes = encode_rgb8_as_jpeg(&rgb, 88)?;
        pages.push((w, h, jpeg_bytes));
    }

    let pdf_bytes = build_pdf_from_jpeg_pages(&pages);
    let parent = valid_paths
        .first()
        .and_then(|p| p.parent())
        .unwrap_or_else(|| Path::new("."));
    let stem = output_name
        .as_deref()
        .map(sanitize_pdf_stem)
        .unwrap_or_else(|| sanitize_pdf_stem(""));
    let out_path = next_non_colliding_path(parent, &stem, "pdf");
    fs::write(&out_path, &pdf_bytes).map_err(|err| {
        CoreError::Internal(format!("Failed to write PDF {}: {err}", out_path.display()))
    })?;

    let output_bytes = pdf_bytes.len() as u64;
    let first_input = valid_paths
        .first()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();

    Ok(SmartDropBatchResult {
        outputs: vec![SmartDropFileResult {
            input_path: first_input,
            output_path: out_path.to_string_lossy().into_owned(),
            file_name: out_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("merged.pdf")
                .to_owned(),
            input_bytes: total_in,
            output_bytes,
        }],
        total_input_bytes: total_in,
        total_output_bytes: output_bytes,
        saved_percent: compute_saved_percent(total_in, output_bytes),
        output_dir: parent.to_string_lossy().into_owned(),
    })
}

#[tauri::command(rename_all = "snake_case")]
pub fn smart_drop_inspect_files(paths: Vec<String>) -> AppResult<Vec<SmartDropFileInfo>> {
    let mut results = Vec::new();
    for raw in paths.into_iter().take(MAX_BATCH_FILES) {
        let p = PathBuf::from(raw.trim());
        let Ok(meta) = fs::metadata(&p) else {
            continue;
        };
        let file_name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
            .to_owned();
        let extension = p
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let is_image = meta.is_file() && is_supported_image_extension(&extension);
        results.push(SmartDropFileInfo {
            path: p.to_string_lossy().into_owned(),
            file_name,
            extension,
            size_bytes: if meta.is_file() { meta.len() } else { 0 },
            is_image,
        });
    }
    Ok(results)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn smart_drop_compress_images(
    paths: Vec<String>,
    quality: u8,
) -> AppResult<SmartDropBatchResult> {
    tokio::task::spawn_blocking(move || compress_images_sync(&paths, quality))
        .await
        .map_err(|err| AppError::from(CoreError::Internal(format!("Task join error: {err}"))))?
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn smart_drop_convert_images(
    paths: Vec<String>,
    target_format: String,
) -> AppResult<SmartDropBatchResult> {
    tokio::task::spawn_blocking(move || convert_images_sync(&paths, &target_format))
        .await
        .map_err(|err| AppError::from(CoreError::Internal(format!("Task join error: {err}"))))?
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn smart_drop_merge_images_to_pdf(
    paths: Vec<String>,
    output_name: Option<String>,
) -> AppResult<SmartDropBatchResult> {
    tokio::task::spawn_blocking(move || merge_images_to_pdf_sync(&paths, output_name))
        .await
        .map_err(|err| AppError::from(CoreError::Internal(format!("Task join error: {err}"))))?
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn smart_drop_reveal_in_explorer(path: String) -> AppResult<()> {
    let trimmed = path.trim();
    if trimmed.is_empty() || !Path::new(trimmed).exists() {
        return Err(AppError::from(CoreError::Validation(
            "Target path does not exist".to_owned(),
        )));
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(format!("/select,{trimmed}"))
            .spawn()
            .map_err(|err| {
                AppError::from(CoreError::Internal(format!(
                    "Failed to open Explorer: {err}"
                )))
            })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "glassisland-smart-drop-{label}-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn write_synthetic_png(path: &Path, w: u32, h: u32, r: u8, g: u8, b: u8) {
        let mut img = RgbaImage::new(w, h);
        for (x, y, px) in img.enumerate_pixels_mut() {
            let alpha = if x == 0 && y == 0 { 128 } else { 255 };
            *px = Rgba([r, g, b, alpha]);
        }
        img.save_with_format(path, ImageFormat::Png)
            .expect("save synthetic png");
    }

    #[test]
    fn pdf_builder_emits_valid_pdf14_with_exact_xref_and_two_pages() {
        let rgb1 = RgbImage::from_pixel(120, 80, Rgb([20, 140, 220]));
        let rgb2 = RgbImage::from_pixel(80, 120, Rgb([220, 90, 40]));
        let jpg1 = encode_rgb8_as_jpeg(&rgb1, 88).expect("encode jpg1");
        let jpg2 = encode_rgb8_as_jpeg(&rgb2, 88).expect("encode jpg2");

        let pdf = build_pdf_from_jpeg_pages(&[(120, 80, jpg1), (80, 120, jpg2)]);
        assert!(pdf.starts_with(b"%PDF-1.4\n"));
        assert!(pdf.ends_with(b"%%EOF\n"));

        let text = String::from_utf8_lossy(&pdf);
        assert!(text.contains("/Count 2"));
        assert!(text.contains("/Kids [3 0 R 6 0 R]"));
        assert!(text.contains("xref\n0 9\n"));
        assert!(text.contains("/Size 9 /Root 1 0 R"));
        assert!(text.contains("/Im0 4 0 R"));
        assert!(text.contains("/Im1 7 0 R"));
    }

    #[test]
    fn compress_and_convert_images_verify_headers_and_non_overwrite_collision() {
        let dir = make_temp_dir("conv");
        let src = dir.join("sample.png");
        write_synthetic_png(&src, 64, 48, 40, 180, 120);
        let src_str = src.to_string_lossy().into_owned();

        // Compress twice -> second run must NOT overwrite first (appends -1)
        let c1 = compress_images_sync(std::slice::from_ref(&src_str), 75).expect("compress 1");
        let c2 = compress_images_sync(std::slice::from_ref(&src_str), 75).expect("compress 2");
        assert_ne!(c1.outputs[0].output_path, c2.outputs[0].output_path);
        assert!(c2.outputs[0].file_name.ends_with("-1.jpg"));
        let jpg_bytes = fs::read(&c1.outputs[0].output_path).expect("read jpg");
        assert_eq!(&jpg_bytes[..3], &[0xFF, 0xD8, 0xFF]);

        // Convert to PNG, WebP, JPEG and verify format magic headers
        let png_res = convert_images_sync(std::slice::from_ref(&src_str), "png").expect("png");
        let png_bytes = fs::read(&png_res.outputs[0].output_path).expect("read png");
        assert_eq!(&png_bytes[..4], b"\x89PNG");

        let webp_res = convert_images_sync(std::slice::from_ref(&src_str), "webp").expect("webp");
        let webp_bytes = fs::read(&webp_res.outputs[0].output_path).expect("read webp");
        assert_eq!(&webp_bytes[..4], b"RIFF");
        assert_eq!(&webp_bytes[8..12], b"WEBP");

        let jpeg_res = convert_images_sync(std::slice::from_ref(&src_str), "jpeg").expect("jpeg");
        let jpeg_bytes = fs::read(&jpeg_res.outputs[0].output_path).expect("read jpeg");
        assert_eq!(&jpeg_bytes[..3], &[0xFF, 0xD8, 0xFF]);

        // Merge 2 images to PDF
        let src2 = dir.join("sample2.png");
        write_synthetic_png(&src2, 96, 64, 210, 80, 160);
        let pdf_res = merge_images_to_pdf_sync(
            &[src_str, src2.to_string_lossy().into_owned()],
            Some("My Deck".to_owned()),
        )
        .expect("merge pdf");
        assert!(pdf_res.outputs[0].file_name.ends_with(".pdf"));
        let pdf_bytes = fs::read(&pdf_res.outputs[0].output_path).expect("read pdf");
        assert!(pdf_bytes.starts_with(b"%PDF-1.4\n"));
        assert!(pdf_bytes.ends_with(b"%%EOF\n"));

        let _ = fs::remove_dir_all(&dir);
    }
}
