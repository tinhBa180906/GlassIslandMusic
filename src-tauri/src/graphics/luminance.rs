//! Pure-Rust, zero-allocation BGRA->RGBA ROI downsampler, perceptual luminance calculator,
//! and static-scene capture cadence controller (`FR-B01`, `FR-B03`, `NFR-02`).

use std::time::{Duration, Instant};

use crate::core::{CoreError, DXGI_DEFAULT_HEIGHT, DXGI_DEFAULT_WIDTH, DXGI_HEADER_BYTES};

pub const DXGI_TARGET_WIDTH: usize = DXGI_DEFAULT_WIDTH as usize;
pub const DXGI_TARGET_HEIGHT: usize = DXGI_DEFAULT_HEIGHT as usize;
pub const DXGI_RGBA_BYTES: usize = DXGI_TARGET_WIDTH * DXGI_TARGET_HEIGHT * 4;
pub const DXGI_PACKET_BYTES: usize = DXGI_HEADER_BYTES + DXGI_RGBA_BYTES;

pub const ACTIVE_CAPTURE_INTERVAL_MS: u64 = 33;
pub const STATIC_CAPTURE_INTERVAL_MS: u64 = 100;
pub const STATIC_HASH_THRESHOLD: u32 = 3;
pub const LUMINANCE_REFRESH_INTERVAL: Duration = Duration::from_millis(200);

/// Clamped ROI rectangle in local DXGI output coordinates (`[0..output_w) x [0..output_h)`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RoiCropRect {
    pub src_x: u32,
    pub src_y: u32,
    pub width: u32,
    pub height: u32,
}

/// Clamps the Island window's physical desktop bounds into the active DXGI output's local
/// coordinate space. Handles negative multi-monitor coordinates and partial off-screen edges
/// without overflow. Returns `None` when the window does not intersect the output.
#[allow(clippy::too_many_arguments)]
pub fn compute_clamped_roi(
    win_left: i32,
    win_top: i32,
    win_w: i32,
    win_h: i32,
    output_left: i32,
    output_top: i32,
    output_w: u32,
    output_h: u32,
) -> Option<RoiCropRect> {
    if win_w <= 0 || win_h <= 0 || output_w == 0 || output_h == 0 {
        return None;
    }

    let w_left = i64::from(win_left);
    let w_top = i64::from(win_top);
    let w_right = w_left + i64::from(win_w);
    let w_bottom = w_top + i64::from(win_h);

    let o_left = i64::from(output_left);
    let o_top = i64::from(output_top);
    let o_right = o_left + i64::from(output_w);
    let o_bottom = o_top + i64::from(output_h);

    let clamped_left = w_left.max(o_left);
    let clamped_top = w_top.max(o_top);
    let clamped_right = w_right.min(o_right);
    let clamped_bottom = w_bottom.min(o_bottom);

    if clamped_right <= clamped_left || clamped_bottom <= clamped_top {
        return None;
    }

    Some(RoiCropRect {
        src_x: (clamped_left - o_left) as u32,
        src_y: (clamped_top - o_top) as u32,
        width: (clamped_right - clamped_left) as u32,
        height: (clamped_bottom - clamped_top) as u32,
    })
}

/// Downsamples an arbitrary physical BGRA ROI (`src_width x src_height` with `src_row_pitch`
/// byte stride) into a fixed `280x140` RGBA8 buffer (`dst_rgba`, 156,800 bytes) using a
/// zero-allocation box filter and setting alpha to `255`.
pub fn downsample_bgra_to_rgba_280x140(
    bgra_src: &[u8],
    src_width: usize,
    src_height: usize,
    src_row_pitch: usize,
    dst_rgba: &mut [u8],
) -> Result<(), CoreError> {
    if src_width == 0 || src_height == 0 {
        return Err(CoreError::Validation(
            "Source ROI dimensions must be non-zero".to_owned(),
        ));
    }
    let min_row_bytes = src_width
        .checked_mul(4)
        .ok_or_else(|| CoreError::Validation("Source ROI row byte overflow".to_owned()))?;
    if src_row_pitch < min_row_bytes {
        return Err(CoreError::Validation(format!(
            "Source row pitch ({src_row_pitch}) is smaller than row width ({min_row_bytes})"
        )));
    }
    let required_src_bytes = (src_height - 1)
        .checked_mul(src_row_pitch)
        .and_then(|v| v.checked_add(min_row_bytes))
        .ok_or_else(|| CoreError::Validation("Source buffer size overflow".to_owned()))?;
    if bgra_src.len() < required_src_bytes {
        return Err(CoreError::Validation(format!(
            "Source BGRA buffer too small: got {}, need at least {}",
            bgra_src.len(),
            required_src_bytes
        )));
    }
    if dst_rgba.len() != DXGI_RGBA_BYTES {
        return Err(CoreError::Validation(format!(
            "Destination RGBA buffer must be exactly {} bytes, got {}",
            DXGI_RGBA_BYTES,
            dst_rgba.len()
        )));
    }

    for dy in 0..DXGI_TARGET_HEIGHT {
        let sy0 = (dy * src_height) / DXGI_TARGET_HEIGHT;
        let sy1 = (((dy + 1) * src_height) / DXGI_TARGET_HEIGHT)
            .max(sy0 + 1)
            .min(src_height);

        let dst_row_base = dy * DXGI_TARGET_WIDTH * 4;

        for dx in 0..DXGI_TARGET_WIDTH {
            let sx0 = (dx * src_width) / DXGI_TARGET_WIDTH;
            let sx1 = (((dx + 1) * src_width) / DXGI_TARGET_WIDTH)
                .max(sx0 + 1)
                .min(src_width);

            let mut sum_r: u32 = 0;
            let mut sum_g: u32 = 0;
            let mut sum_b: u32 = 0;
            let mut count: u32 = 0;

            for sy in sy0..sy1 {
                let row_offset = sy * src_row_pitch;
                for sx in sx0..sx1 {
                    let idx = row_offset + sx * 4;
                    sum_b += u32::from(bgra_src[idx]);
                    sum_g += u32::from(bgra_src[idx + 1]);
                    sum_r += u32::from(bgra_src[idx + 2]);
                    count += 1;
                }
            }

            let dst_idx = dst_row_base + dx * 4;
            dst_rgba[dst_idx] = sum_r.checked_div(count).unwrap_or(0) as u8;
            dst_rgba[dst_idx + 1] = sum_g.checked_div(count).unwrap_or(0) as u8;
            dst_rgba[dst_idx + 2] = sum_b.checked_div(count).unwrap_or(0) as u8;
            dst_rgba[dst_idx + 3] = 255;
        }
    }

    Ok(())
}

/// Computes mean perceptual luminance `L = (0.2126*R + 0.7152*G + 0.0722*B) / 255.0`
/// across an RGBA8 buffer (sampling every 4th pixel for ultra-low CPU), clamped to `[0.0, 1.0]`.
pub fn compute_perceptual_luminance_rgba(rgba: &[u8]) -> f32 {
    if rgba.len() < 4 {
        return 0.0;
    }

    let mut sum: f64 = 0.0;
    let mut samples: u64 = 0;
    let mut idx = 0usize;
    let limit = rgba.len() - 3;

    while idx < limit {
        let r = f64::from(rgba[idx]);
        let g = f64::from(rgba[idx + 1]);
        let b = f64::from(rgba[idx + 2]);
        sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        samples += 1;
        idx += 16; // Every 4th RGBA pixel
    }

    if samples == 0 {
        return 0.0;
    }

    let mean = (sum / (samples as f64 * 255.0)) as f32;
    if mean.is_finite() {
        mean.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// Computes a fast sampled 64-bit FNV-1a hash across an RGBA buffer (every 64 bytes)
/// to detect static backgrounds and throttle capture from 30 FPS to 10 FPS (`NFR-02`).
pub fn compute_fast_frame_hash(rgba: &[u8]) -> u64 {
    const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
    const FNV_PRIME: u64 = 0x0100_0000_01b3;

    let mut hash = FNV_OFFSET;
    let mut idx = 0usize;
    while idx + 3 < rgba.len() {
        let packed = u32::from_le_bytes([rgba[idx], rgba[idx + 1], rgba[idx + 2], rgba[idx + 3]]);
        hash ^= u64::from(packed);
        hash = hash.wrapping_mul(FNV_PRIME);
        idx += 64;
    }
    hash
}

/// Tracks static-frame throttling (`33ms` active -> `100ms` static after 3 identical hashes)
/// and throttled perceptual luminance refresh (`200ms` cadence, `FR-B03`).
#[derive(Debug)]
pub struct CaptureCadenceController {
    last_hash: Option<u64>,
    unchanged_frames: u32,
    last_luminance_at: Option<Instant>,
    cached_luminance: f32,
}

impl Default for CaptureCadenceController {
    fn default() -> Self {
        Self::new()
    }
}

impl CaptureCadenceController {
    pub fn new() -> Self {
        Self {
            last_hash: None,
            unchanged_frames: 0,
            last_luminance_at: None,
            cached_luminance: 0.0,
        }
    }

    pub fn reset(&mut self) {
        self.last_hash = None;
        self.unchanged_frames = 0;
        self.last_luminance_at = None;
    }

    /// Returns the next capture interval in milliseconds (`33ms` active, `100ms` static).
    pub fn next_interval_ms(&mut self, frame_hash: u64) -> u64 {
        if self.last_hash == Some(frame_hash) {
            self.unchanged_frames = self.unchanged_frames.saturating_add(1);
        } else {
            self.last_hash = Some(frame_hash);
            self.unchanged_frames = 0;
        }

        if self.unchanged_frames >= STATIC_HASH_THRESHOLD {
            STATIC_CAPTURE_INTERVAL_MS
        } else {
            ACTIVE_CAPTURE_INTERVAL_MS
        }
    }

    /// Recomputes perceptual luminance on the first frame or whenever `>= 200ms` elapsed.
    pub fn update_luminance_if_due(&mut self, now: Instant, rgba: &[u8]) -> f32 {
        let should_refresh = match self.last_luminance_at {
            None => true,
            Some(prev) => now.saturating_duration_since(prev) >= LUMINANCE_REFRESH_INTERVAL,
        };

        if should_refresh {
            self.cached_luminance = compute_perceptual_luminance_rgba(rgba);
            self.last_luminance_at = Some(now);
        }

        self.cached_luminance
    }

    pub fn cached_luminance(&self) -> f32 {
        self.cached_luminance
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::pack_dxgi_header;

    #[test]
    fn compute_clamped_roi_handles_standard_hidpi_negative_monitor_and_offscreen() {
        // 100% DPI centered on 1920x1080 primary monitor
        let roi100 = compute_clamped_roi(680, 8, 560, 280, 0, 0, 1920, 1080);
        assert_eq!(
            roi100,
            Some(RoiCropRect {
                src_x: 680,
                src_y: 8,
                width: 560,
                height: 280,
            })
        );

        // 150% DPI on 2560x1440 monitor
        let roi150 = compute_clamped_roi(860, 12, 840, 420, 0, 0, 2560, 1440);
        assert_eq!(
            roi150,
            Some(RoiCropRect {
                src_x: 860,
                src_y: 12,
                width: 840,
                height: 420,
            })
        );

        // Negative secondary monitor to the left (-1920..0)
        let roi_neg = compute_clamped_roi(-1240, -92, 560, 280, -1920, -100, 1920, 1080);
        assert_eq!(
            roi_neg,
            Some(RoiCropRect {
                src_x: 680,
                src_y: 8,
                width: 560,
                height: 280,
            })
        );

        // Partially off-screen at top-left clamps safely
        let roi_partial = compute_clamped_roi(-100, -20, 560, 280, 0, 0, 1920, 1080);
        assert_eq!(
            roi_partial,
            Some(RoiCropRect {
                src_x: 0,
                src_y: 0,
                width: 460,
                height: 260,
            })
        );

        // Completely outside output returns None
        assert_eq!(
            compute_clamped_roi(2000, 8, 560, 280, 0, 0, 1920, 1080),
            None
        );
    }

    #[test]
    fn downsample_bgra_to_rgba_swaps_channels_with_padded_pitch_and_hidpi() {
        // 560x280 BGRA with 64 bytes of extra row pitch padding per line
        let w = 560usize;
        let h = 280usize;
        let pitch = w * 4 + 64;
        let mut bgra = vec![0u8; h * pitch];
        // Fill with BGRA = (B=10, G=120, R=240, A=0) -> expect RGBA = (240, 120, 10, 255)
        for y in 0..h {
            for x in 0..w {
                let idx = y * pitch + x * 4;
                bgra[idx] = 10;
                bgra[idx + 1] = 120;
                bgra[idx + 2] = 240;
                bgra[idx + 3] = 0;
            }
        }

        let mut dst = vec![0u8; DXGI_RGBA_BYTES];
        downsample_bgra_to_rgba_280x140(&bgra, w, h, pitch, &mut dst).expect("560x280 downsample");
        assert_eq!(dst.len(), 156_800);
        assert_eq!(&dst[0..4], &[240, 120, 10, 255]);
        assert_eq!(&dst[dst.len() - 4..], &[240, 120, 10, 255]);

        // 840x420 (150% DPI) BGRA -> RGBA
        let w150 = 840usize;
        let h150 = 420usize;
        let pitch150 = w150 * 4;
        let mut bgra150 = vec![0u8; h150 * pitch150];
        for px in bgra150.as_chunks_mut::<4>().0 {
            px[0] = 200; // B
            px[1] = 50; // G
            px[2] = 25; // R
            px[3] = 128; // A
        }
        downsample_bgra_to_rgba_280x140(&bgra150, w150, h150, pitch150, &mut dst)
            .expect("840x420 downsample");
        assert_eq!(&dst[0..4], &[25, 50, 200, 255]);
    }

    #[test]
    fn perceptual_luminance_matches_rec709_primaries() {
        let black = vec![0u8; 64];
        assert!((compute_perceptual_luminance_rgba(&black) - 0.0).abs() < 1e-4);

        let white = vec![255u8; 64];
        assert!((compute_perceptual_luminance_rgba(&white) - 1.0).abs() < 1e-4);

        let mut green = vec![0u8; 64];
        for px in green.as_chunks_mut::<4>().0 {
            px[1] = 255;
            px[3] = 255;
        }
        assert!((compute_perceptual_luminance_rgba(&green) - 0.7152).abs() < 1e-3);

        let mut blue = vec![0u8; 64];
        for px in blue.as_chunks_mut::<4>().0 {
            px[2] = 255;
            px[3] = 255;
        }
        assert!((compute_perceptual_luminance_rgba(&blue) - 0.0722).abs() < 1e-3);
    }

    #[test]
    fn cadence_controller_throttles_static_scenes_and_refreshes_luminance_every_200ms() {
        let mut ctrl = CaptureCadenceController::new();
        assert_eq!(ctrl.next_interval_ms(100), ACTIVE_CAPTURE_INTERVAL_MS);
        assert_eq!(ctrl.next_interval_ms(100), ACTIVE_CAPTURE_INTERVAL_MS);
        assert_eq!(ctrl.next_interval_ms(100), ACTIVE_CAPTURE_INTERVAL_MS);
        // 3rd consecutive identical hash drops to 10 FPS (100ms)
        assert_eq!(ctrl.next_interval_ms(100), STATIC_CAPTURE_INTERVAL_MS);
        assert_eq!(ctrl.next_interval_ms(100), STATIC_CAPTURE_INTERVAL_MS);
        // Scene change immediately returns to 30 FPS (33ms)
        assert_eq!(ctrl.next_interval_ms(200), ACTIVE_CAPTURE_INTERVAL_MS);

        let t0 = Instant::now();
        let black = vec![0u8; 64];
        let white = vec![255u8; 64];

        let l0 = ctrl.update_luminance_if_due(t0, &black);
        assert!((l0 - 0.0).abs() < 1e-4);

        // Within 200ms -> keeps cached luminance without recomputing
        let l1 = ctrl.update_luminance_if_due(t0 + Duration::from_millis(100), &white);
        assert!((l1 - 0.0).abs() < 1e-4);

        // At >= 200ms -> refreshes luminance
        let l2 = ctrl.update_luminance_if_due(t0 + Duration::from_millis(200), &white);
        assert!((l2 - 1.0).abs() < 1e-4);
    }

    #[test]
    fn packet_layout_round_trips_exact_156808_bytes() {
        let mut packet = vec![0u8; DXGI_PACKET_BYTES];
        let bgra = vec![255u8; 560 * 280 * 4];
        downsample_bgra_to_rgba_280x140(&bgra, 560, 280, 560 * 4, &mut packet[DXGI_HEADER_BYTES..])
            .expect("downsample");
        let lum = compute_perceptual_luminance_rgba(&packet[DXGI_HEADER_BYTES..]);
        let header = pack_dxgi_header(DXGI_DEFAULT_WIDTH, DXGI_DEFAULT_HEIGHT, lum);
        packet[..DXGI_HEADER_BYTES].copy_from_slice(&header);

        assert_eq!(packet.len(), 156_808);
        assert_eq!(u16::from_le_bytes([packet[0], packet[1]]), 280);
        assert_eq!(u16::from_le_bytes([packet[2], packet[3]]), 140);
        let decoded_lum = f32::from_le_bytes([packet[4], packet[5], packet[6], packet[7]]);
        assert!((decoded_lum - 1.0).abs() < 1e-4);
        assert_eq!(&packet[8..12], &[255, 255, 255, 255]);
    }
}
