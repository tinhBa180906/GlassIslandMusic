use std::collections::HashMap;
use std::time::Duration;

use image::imageops::FilterType;
use reqwest::Client;

use crate::core::CoreError;

const THUMBNAIL_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_THUMBNAIL_BYTES: usize = 2 * 1024 * 1024;
const SAMPLE_SIZE: u32 = 32;

#[derive(Default)]
struct ColorBucket {
    weight: f64,
    sum_r: u64,
    sum_g: u64,
    sum_b: u64,
    count: u64,
}

/// Extracts a vibrant `#RRGGBB` dominant color from JPEG/PNG/WebP bytes (`FR-B04` Ambient Glow).
/// Downscales to `32x32` and scores quantized RGB buckets favoring saturated, mid-luminance colors,
/// falling back to mean RGB for monochrome artwork.
pub fn extract_dominant_color_from_bytes(image_bytes: &[u8]) -> Result<String, CoreError> {
    if image_bytes.is_empty() {
        return Err(CoreError::Validation(
            "Empty image buffer for dominant color extraction".to_owned(),
        ));
    }

    let decoded = image::load_from_memory(image_bytes)
        .map_err(|err| CoreError::Provider(format!("Failed to decode album artwork: {err}")))?;
    let thumb = decoded
        .resize_exact(SAMPLE_SIZE, SAMPLE_SIZE, FilterType::Triangle)
        .to_rgb8();

    let mut buckets: HashMap<(u8, u8, u8), ColorBucket> = HashMap::new();
    let mut sum_r: u64 = 0;
    let mut sum_g: u64 = 0;
    let mut sum_b: u64 = 0;
    let mut total_pixels: u64 = 0;

    for pixel in thumb.pixels() {
        let [r, g, b] = pixel.0;
        sum_r += u64::from(r);
        sum_g += u64::from(g);
        sum_b += u64::from(b);
        total_pixels += 1;

        let max_c = r.max(g).max(b);
        let min_c = r.min(g).min(b);

        // Skip near-black and near-white pixels when scoring vibrant Ambient Glow candidates.
        if max_c < 25 || min_c > 235 {
            continue;
        }

        let saturation = if max_c > 0 {
            f64::from(max_c - min_c) / f64::from(max_c)
        } else {
            0.0
        };
        let weight = 0.25 + saturation * saturation * 3.0;

        // Quantize to 5-bit buckets (step 8) for crisp clustering.
        let key = (r >> 3, g >> 3, b >> 3);
        let entry = buckets.entry(key).or_default();
        entry.weight += weight;
        entry.sum_r += u64::from(r);
        entry.sum_g += u64::from(g);
        entry.sum_b += u64::from(b);
        entry.count += 1;
    }

    if let Some((_, best)) = buckets
        .into_iter()
        .max_by(|a, b| a.1.weight.total_cmp(&b.1.weight))
    {
        if let (Some(r), Some(g), Some(b)) = (
            best.sum_r.checked_div(best.count),
            best.sum_g.checked_div(best.count),
            best.sum_b.checked_div(best.count),
        ) {
            return Ok(format!("#{:02X}{:02X}{:02X}", r as u8, g as u8, b as u8));
        }
    }

    // Monochrome fallback: mean RGB.
    if let (Some(r), Some(g), Some(b)) = (
        sum_r.checked_div(total_pixels),
        sum_g.checked_div(total_pixels),
        sum_b.checked_div(total_pixels),
    ) {
        Ok(format!("#{:02X}{:02X}{:02X}", r as u8, g as u8, b as u8))
    } else {
        Ok("#1E293B".to_owned())
    }
}

/// Downloads an album art thumbnail (max 2 MiB, 5s timeout) and extracts its dominant `#RRGGBB` hex.
pub async fn fetch_dominant_color_hex(
    client: &Client,
    thumbnail_url: &str,
) -> Result<String, CoreError> {
    let resp = tokio::time::timeout(THUMBNAIL_TIMEOUT, client.get(thumbnail_url).send())
        .await
        .map_err(|_| CoreError::Network("Thumbnail download timed out".to_owned()))?
        .map_err(|err| CoreError::Network(format!("Thumbnail request failed: {err}")))?;

    if !resp.status().is_success() {
        return Err(CoreError::Network(format!(
            "Thumbnail HTTP {}",
            resp.status()
        )));
    }

    if let Some(len) = resp.content_length() {
        if len as usize > MAX_THUMBNAIL_BYTES {
            return Err(CoreError::Validation(format!(
                "Thumbnail exceeds 2 MiB limit ({len} bytes)"
            )));
        }
    }

    let bytes = tokio::time::timeout(THUMBNAIL_TIMEOUT, resp.bytes())
        .await
        .map_err(|_| CoreError::Network("Thumbnail body read timed out".to_owned()))?
        .map_err(|err| CoreError::Network(format!("Thumbnail read failed: {err}")))?;

    if bytes.len() > MAX_THUMBNAIL_BYTES {
        return Err(CoreError::Validation(format!(
            "Thumbnail body exceeds 2 MiB limit ({} bytes)",
            bytes.len()
        )));
    }

    extract_dominant_color_from_bytes(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};
    use std::io::Cursor;

    #[test]
    fn extracts_vibrant_dominant_color_ignoring_dark_border() {
        let mut img = RgbImage::new(64, 64);
        for (x, y, px) in img.enumerate_pixels_mut() {
            if !(12..52).contains(&x) || !(12..52).contains(&y) {
                // Dark border (#0A0A0A)
                *px = Rgb([10, 10, 10]);
            } else {
                // Vibrant Spotify green (#1DB954)
                *px = Rgb([0x1D, 0xB9, 0x54]);
            }
        }

        let mut png_bytes = Vec::new();
        img.write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
            .expect("encode test png");

        let hex = extract_dominant_color_from_bytes(&png_bytes).expect("extract color");
        assert_eq!(hex.len(), 7);
        assert!(hex.starts_with('#'));

        let r = u8::from_str_radix(&hex[1..3], 16).expect("r");
        let g = u8::from_str_radix(&hex[3..5], 16).expect("g");
        let b = u8::from_str_radix(&hex[5..7], 16).expect("b");

        // Must land closely on vibrant green (#1DB954), NOT dark border (#0A0A0A)
        assert!(
            g > 150 && g > r * 2 && g > b,
            "unexpected extracted color: {hex}"
        );
    }
}
