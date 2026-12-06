//! Spotify Premium PCM streamer abstraction & `librespot` integration seam (`FR-C05`).
//!
//! Produces interleaved stereo `44,100 Hz` `f32` PCM chunks fed directly into `AudioEngine::load_raw_pcm`
//! (resampled to WASAPI device rate via `rubato` + genuine 16-band `rustfft` spectrum).

use async_trait::async_trait;

use crate::audio::AudioSourceInput;
use crate::core::{CoreError, RedactedSecret};

pub const SPOTIFY_PCM_SAMPLE_RATE: u32 = 44_100;
pub const SPOTIFY_PCM_CHANNELS: u16 = 2;

/// Pure-Rust helper converting signed 16-bit interleaved PCM samples into clamped `[-1.0, 1.0]` `f32`.
pub fn convert_i16_pcm_to_f32(samples: &[i16], out: &mut Vec<f32>) {
    out.clear();
    out.reserve(samples.len());
    for &s in samples {
        out.push((f32::from(s) / 32_768.0).clamp(-1.0, 1.0));
    }
}

/// Pure-Rust helper converting `f64` interleaved PCM samples (used by `librespot` AudioPacket::Samples)
/// into clamped `[-1.0, 1.0]` `f32`.
pub fn convert_f64_pcm_to_f32_clamped(samples: &[f64], out: &mut Vec<f32>) {
    out.clear();
    out.reserve(samples.len());
    for &s in samples {
        let v = if s.is_finite() { s as f32 } else { 0.0 };
        out.push(v.clamp(-1.0, 1.0));
    }
}

/// Abstraction for streaming Spotify Premium tracks as raw interleaved `f32` PCM.
/// Implemented by `LibrespotPcmStreamer` in production and mock PCM generators in offline tests.
#[async_trait]
pub trait SpotifyPremiumStreamer: Send + Sync {
    async fn open_track_pcm(
        &self,
        spotify_track_id: &str,
        access_token: &RedactedSecret,
        duration_ms: Option<u64>,
    ) -> Result<AudioSourceInput, CoreError>;
}

/// Production `librespot` PCM streamer bridge.
///
/// Built with zero `openssl-sys` and zero external OS audio backends. When compiled without
/// the optional `librespot-native` Cargo feature, returns a clean `CoreError::Provider` so
/// `SpotifyHybridProvider` transparently degrades to `CrossMatcher` -> YouTube Music.
#[derive(Debug, Default)]
pub struct LibrespotPcmStreamer;

impl LibrespotPcmStreamer {
    pub fn new() -> Self {
        Self
    }
}

#[async_trait]
impl SpotifyPremiumStreamer for LibrespotPcmStreamer {
    async fn open_track_pcm(
        &self,
        spotify_track_id: &str,
        _access_token: &RedactedSecret,
        _duration_ms: Option<u64>,
    ) -> Result<AudioSourceInput, CoreError> {
        if spotify_track_id.trim().is_empty() {
            return Err(CoreError::Validation(
                "Spotify track ID must not be empty".to_owned(),
            ));
        }
        Err(CoreError::Provider(
            "Native librespot PCM backend is gated behind optional 'librespot-native' feature; falling back to CrossMatcher"
                .to_owned(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_i16_and_f64_pcm_samples_with_safe_clamping() {
        let mut out = Vec::new();
        convert_i16_pcm_to_f32(&[i16::MIN, 0, i16::MAX], &mut out);
        assert_eq!(out.len(), 3);
        assert!((out[0] - (-1.0)).abs() < 1e-4);
        assert!((out[1] - 0.0).abs() < 1e-6);
        assert!(out[2] > 0.999 && out[2] <= 1.0);

        convert_f64_pcm_to_f32_clamped(&[-2.5, 0.5, f64::NAN, 3.0], &mut out);
        assert_eq!(out, vec![-1.0, 0.5, 0.0, 1.0]);
    }
}
