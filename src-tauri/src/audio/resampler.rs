use rubato::{FftFixedIn, Resampler};

use crate::core::CoreError;

const RESAMPLER_CHUNK_FRAMES: usize = 1024;

#[inline]
fn sanitize_sample(s: f32) -> f32 {
    if s.is_finite() {
        s.clamp(-1.0, 1.0)
    } else {
        0.0
    }
}

/// Normalizes arbitrary channel counts (1, 2, >2) to stereo and resamples from
/// `source_sample_rate` to `target_sample_rate` using pure-Rust `rubato`.
pub struct StereoResampler {
    source_sample_rate: u32,
    target_sample_rate: u32,
    source_channels: usize,
    resampler: Option<FftFixedIn<f32>>,
    pending_left: Vec<f32>,
    pending_right: Vec<f32>,
    out_planar: Vec<Vec<f32>>,
}

impl StereoResampler {
    pub fn new(
        source_sample_rate: u32,
        target_sample_rate: u32,
        source_channels: usize,
    ) -> Result<Self, CoreError> {
        if source_sample_rate == 0 || target_sample_rate == 0 {
            return Err(CoreError::Audio(format!(
                "Invalid sample rates for resampler: source={source_sample_rate}, target={target_sample_rate}"
            )));
        }
        if source_channels == 0 {
            return Err(CoreError::Audio(
                "Invalid source channel count: 0".to_owned(),
            ));
        }

        let (resampler, out_planar) = if source_sample_rate == target_sample_rate {
            (None, Vec::new())
        } else {
            let inner = FftFixedIn::<f32>::new(
                source_sample_rate as usize,
                target_sample_rate as usize,
                RESAMPLER_CHUNK_FRAMES,
                2,
                2,
            )
            .map_err(|err| {
                CoreError::Audio(format!("Failed to initialize rubato resampler: {err}"))
            })?;
            let max_out = inner.output_frames_max();
            (
                Some(inner),
                vec![vec![0.0_f32; max_out], vec![0.0_f32; max_out]],
            )
        };

        Ok(Self {
            source_sample_rate,
            target_sample_rate,
            source_channels,
            resampler,
            pending_left: Vec::with_capacity(RESAMPLER_CHUNK_FRAMES * 2),
            pending_right: Vec::with_capacity(RESAMPLER_CHUNK_FRAMES * 2),
            out_planar,
        })
    }

    pub fn source_sample_rate(&self) -> u32 {
        self.source_sample_rate
    }

    pub fn target_sample_rate(&self) -> u32 {
        self.target_sample_rate
    }

    /// Resets internal filter state and clears pending buffered frames (call on `Seek`).
    pub fn reset(&mut self) {
        self.pending_left.clear();
        self.pending_right.clear();
        if let Some(resampler) = &mut self.resampler {
            resampler.reset();
        }
    }

    /// Processes interleaved `f32` samples with `source_channels` and appends resampled
    /// interleaved stereo `f32` samples into `out_stereo`.
    pub fn process(
        &mut self,
        input_interleaved: &[f32],
        out_stereo: &mut Vec<f32>,
    ) -> Result<(), CoreError> {
        if input_interleaved.is_empty() {
            return Ok(());
        }

        // Fast passthrough when sample rates already match (zero rubato CPU cost).
        if self.resampler.is_none() {
            let frames = input_interleaved.len() / self.source_channels;
            out_stereo.reserve(frames * 2);
            for frame in input_interleaved.chunks_exact(self.source_channels) {
                let (l, r) = extract_stereo_frame(frame);
                out_stereo.push(l);
                out_stereo.push(r);
            }
            return Ok(());
        }

        for frame in input_interleaved.chunks_exact(self.source_channels) {
            let (l, r) = extract_stereo_frame(frame);
            self.pending_left.push(l);
            self.pending_right.push(r);
        }

        self.drain_ready_chunks(out_stereo)
    }

    /// Flushes any remaining buffered frames at End-Of-Stream by zero-padding the final chunk.
    pub fn flush(&mut self, out_stereo: &mut Vec<f32>) -> Result<(), CoreError> {
        let Some(resampler) = &mut self.resampler else {
            return Ok(());
        };

        if self.pending_left.is_empty() {
            return Ok(());
        }

        let needed = resampler.input_frames_next();
        let original_len = self.pending_left.len();
        if original_len < needed {
            self.pending_left.resize(needed, 0.0);
            self.pending_right.resize(needed, 0.0);
        }

        let in_slices = [&self.pending_left[..needed], &self.pending_right[..needed]];
        let (_used_in, produced_out) = resampler
            .process_into_buffer(&in_slices, &mut self.out_planar, None)
            .map_err(|err| CoreError::Audio(format!("Resampler flush failed: {err}")))?;

        let proportional_out = ((original_len as f64 / needed as f64) * produced_out as f64)
            .ceil()
            .min(produced_out as f64) as usize;

        out_stereo.reserve(proportional_out * 2);
        for i in 0..proportional_out {
            out_stereo.push(sanitize_sample(self.out_planar[0][i]));
            out_stereo.push(sanitize_sample(self.out_planar[1][i]));
        }

        self.pending_left.clear();
        self.pending_right.clear();
        Ok(())
    }

    fn drain_ready_chunks(&mut self, out_stereo: &mut Vec<f32>) -> Result<(), CoreError> {
        let Some(resampler) = &mut self.resampler else {
            return Ok(());
        };

        loop {
            let needed = resampler.input_frames_next();
            if self.pending_left.len() < needed {
                break;
            }

            let in_slices = [&self.pending_left[..needed], &self.pending_right[..needed]];
            let (used_in, produced_out) = resampler
                .process_into_buffer(&in_slices, &mut self.out_planar, None)
                .map_err(|err| CoreError::Audio(format!("Resampler process failed: {err}")))?;

            out_stereo.reserve(produced_out * 2);
            for i in 0..produced_out {
                out_stereo.push(sanitize_sample(self.out_planar[0][i]));
                out_stereo.push(sanitize_sample(self.out_planar[1][i]));
            }

            self.pending_left.drain(..used_in);
            self.pending_right.drain(..used_in);
        }

        Ok(())
    }
}

#[inline]
fn extract_stereo_frame(frame: &[f32]) -> (f32, f32) {
    match frame.len() {
        0 => (0.0, 0.0),
        1 => {
            let mono = sanitize_sample(frame[0]);
            (mono, mono)
        }
        _ => (sanitize_sample(frame[0]), sanitize_sample(frame[1])),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;

    #[test]
    fn resamples_44100_to_48000_and_48000_to_44100_without_nans_or_clipping() {
        // 1 second of 440 Hz stereo sine wave at 44,100 Hz -> 48,000 Hz
        let in_frames = 44_100usize;
        let mut input = Vec::with_capacity(in_frames * 2);
        for i in 0..in_frames {
            let t = i as f32 / 44_100.0;
            let sample = (2.0 * PI * 440.0 * t).sin() * 0.8;
            input.push(sample);
            input.push(sample);
        }

        let mut up = StereoResampler::new(44_100, 48_000, 2).expect("create upsampler");
        let mut out_48k = Vec::new();
        for chunk in input.chunks(512 * 2) {
            up.process(chunk, &mut out_48k).expect("process 44.1->48");
        }
        up.flush(&mut out_48k).expect("flush 44.1->48");

        let out_frames = out_48k.len() / 2;
        assert!(
            (out_frames as i64 - 48_000).abs() < 1_500,
            "expected ~48000 frames, got {out_frames}"
        );
        assert!(out_48k.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
        let peak = out_48k.iter().fold(0.0_f32, |acc, s| acc.max(s.abs()));
        assert!(peak > 0.65 && peak <= 1.0, "unexpected peak: {peak}");

        // Now downsample 48,000 Hz -> 44,100 Hz
        let mut down = StereoResampler::new(48_000, 44_100, 2).expect("create downsampler");
        let mut out_44k = Vec::new();
        down.process(&out_48k, &mut out_44k)
            .expect("process 48->44.1");
        down.flush(&mut out_44k).expect("flush 48->44.1");
        let down_frames = out_44k.len() / 2;
        assert!(
            (down_frames as i64 - 44_100).abs() < 2_000,
            "expected ~44100 frames, got {down_frames}"
        );
        assert!(out_44k.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
    }

    #[test]
    fn upmixes_mono_to_stereo_cleanly() {
        let mut resampler = StereoResampler::new(48_000, 48_000, 1).expect("mono passthrough");
        let mut out = Vec::new();
        resampler
            .process(&[0.25, -0.5, f32::NAN, 1.5], &mut out)
            .expect("process mono");
        assert_eq!(out, vec![0.25, 0.25, -0.5, -0.5, 0.0, 0.0, 1.0, 1.0]);
    }
}
