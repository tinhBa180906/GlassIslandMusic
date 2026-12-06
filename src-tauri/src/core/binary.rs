pub const FFT_BAND_COUNT: usize = 16;
pub const FFT_FRAME_BYTES: usize = FFT_BAND_COUNT * 4;
pub const DXGI_HEADER_BYTES: usize = 8;
pub const DXGI_DEFAULT_WIDTH: u16 = 280;
pub const DXGI_DEFAULT_HEIGHT: u16 = 140;

/// Packs 16 normalized FFT bands into a 64-byte little-endian binary frame (`fft_channel`).
pub fn pack_fft_frame(bands: &[f32; FFT_BAND_COUNT]) -> [u8; FFT_FRAME_BYTES] {
    let mut out = [0u8; FFT_FRAME_BYTES];
    for (idx, band) in bands.iter().enumerate() {
        let start = idx * 4;
        out[start..start + 4].copy_from_slice(&band.to_le_bytes());
    }
    out
}

/// Packs the 8-byte little-endian header for `dxgi_frame_channel`:
/// - Bytes 0..2: `width: u16`
/// - Bytes 2..4: `height: u16`
/// - Bytes 4..8: `avg_luminance: f32`
pub fn pack_dxgi_header(width: u16, height: u16, avg_luminance: f32) -> [u8; DXGI_HEADER_BYTES] {
    let mut out = [0u8; DXGI_HEADER_BYTES];
    out[0..2].copy_from_slice(&width.to_le_bytes());
    out[2..4].copy_from_slice(&height.to_le_bytes());
    out[4..8].copy_from_slice(&avg_luminance.to_le_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_fft_frame_as_64_little_endian_bytes() {
        let mut bands = [0.0_f32; FFT_BAND_COUNT];
        for (i, slot) in bands.iter_mut().enumerate() {
            *slot = (i as f32) / 15.0;
        }

        let packed = pack_fft_frame(&bands);
        assert_eq!(packed.len(), 64);

        for (i, expected) in bands.iter().enumerate() {
            let start = i * 4;
            let bytes = [
                packed[start],
                packed[start + 1],
                packed[start + 2],
                packed[start + 3],
            ];
            let actual = f32::from_le_bytes(bytes);
            assert!((actual - expected).abs() < f32::EPSILON);
        }
    }

    #[test]
    fn packs_dxgi_header_with_exact_8_byte_le_layout() {
        let header = pack_dxgi_header(280, 140, 0.625);
        assert_eq!(header.len(), 8);

        let w = u16::from_le_bytes([header[0], header[1]]);
        let h = u16::from_le_bytes([header[2], header[3]]);
        let lum = f32::from_le_bytes([header[4], header[5], header[6], header[7]]);

        assert_eq!(w, 280);
        assert_eq!(h, 140);
        assert!((lum - 0.625).abs() < f32::EPSILON);
    }
}
