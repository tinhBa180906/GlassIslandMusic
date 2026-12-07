use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicU8, Ordering};
use std::sync::Arc;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample, Stream, StreamConfig};
use ringbuf::traits::{Consumer, Observer, Split};
use ringbuf::{HeapCons, HeapProd, HeapRb};

use crate::core::CoreError;

/// ~200ms stereo ring buffer target keeping seek/pause latency well under <= 300ms (NFR-03).
pub const RINGBUF_TARGET_MS: u32 = 200;
const GAIN_RAMP_SECS: f32 = 0.018;

/// Lock-free atomic state shared between the supervisor/UI threads and the real-time `cpal` callback.
pub struct SharedAudioControl {
    is_playing: AtomicBool,
    is_muted: AtomicBool,
    volume_pct: AtomicU8,
    target_gain_bits: AtomicU32,
    played_frames: AtomicU64,
    base_position_ms: AtomicU64,
    flush_requested: AtomicBool,
    device_error_flag: AtomicBool,
}

impl Default for SharedAudioControl {
    fn default() -> Self {
        let initial_vol = 80u8;
        let initial_gain = f32::from(initial_vol) / 100.0;
        Self {
            is_playing: AtomicBool::new(false),
            is_muted: AtomicBool::new(false),
            volume_pct: AtomicU8::new(initial_vol),
            target_gain_bits: AtomicU32::new(initial_gain.to_bits()),
            played_frames: AtomicU64::new(0),
            base_position_ms: AtomicU64::new(0),
            flush_requested: AtomicBool::new(false),
            device_error_flag: AtomicBool::new(false),
        }
    }
}

impl SharedAudioControl {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_playing(&self, playing: bool) {
        self.is_playing.store(playing, Ordering::Release);
    }

    pub fn is_playing(&self) -> bool {
        self.is_playing.load(Ordering::Acquire)
    }

    pub fn set_volume_pct(&self, volume_pct: u8) {
        let clamped = volume_pct.min(100);
        self.volume_pct.store(clamped, Ordering::Release);
        let gain = f32::from(clamped) / 100.0;
        self.target_gain_bits
            .store(gain.to_bits(), Ordering::Release);
    }

    pub fn volume_pct(&self) -> u8 {
        self.volume_pct.load(Ordering::Acquire)
    }

    pub fn set_muted(&self, muted: bool) {
        self.is_muted.store(muted, Ordering::Release);
    }

    pub fn is_muted(&self) -> bool {
        self.is_muted.load(Ordering::Acquire)
    }

    #[inline]
    pub fn effective_target_gain(&self) -> f32 {
        if !self.is_playing.load(Ordering::Acquire) || self.is_muted.load(Ordering::Acquire) {
            0.0
        } else {
            f32::from_bits(self.target_gain_bits.load(Ordering::Acquire))
        }
    }

    pub fn reset_position_ms(&self, position_ms: u64) {
        self.base_position_ms.store(position_ms, Ordering::Release);
        self.played_frames.store(0, Ordering::Release);
    }

    pub fn add_played_frames(&self, frames: u64) {
        self.played_frames.fetch_add(frames, Ordering::Relaxed);
    }

    pub fn position_ms(&self, sample_rate: u32) -> u64 {
        let base = self.base_position_ms.load(Ordering::Acquire);
        if sample_rate == 0 {
            return base;
        }
        let frames = self.played_frames.load(Ordering::Acquire);
        base.saturating_add(frames.saturating_mul(1000) / u64::from(sample_rate))
    }

    pub fn request_flush(&self) {
        self.flush_requested.store(true, Ordering::Release);
    }

    #[inline]
    pub fn take_flush_requested(&self) -> bool {
        self.flush_requested.swap(false, Ordering::AcqRel)
    }

    #[inline]
    pub fn signal_device_error(&self) {
        self.device_error_flag.store(true, Ordering::Release);
    }

    pub fn take_device_error(&self) -> bool {
        self.device_error_flag.swap(false, Ordering::AcqRel)
    }
}

/// Pure-Rust linear gain smoother (~10ms ramp) preventing clicks/pops on Play, Pause, Seek, and Mute.
#[derive(Debug, Clone, Copy)]
pub struct GainRamper {
    current_gain: f32,
    step_per_frame: f32,
}

impl GainRamper {
    pub fn new(sample_rate: u32) -> Self {
        let ramp_frames = (sample_rate as f32 * GAIN_RAMP_SECS).max(1.0);
        Self {
            current_gain: 0.0,
            step_per_frame: 1.0 / ramp_frames,
        }
    }

    #[inline]
    pub fn current_gain(&self) -> f32 {
        self.current_gain
    }

    #[inline]
    pub fn reset_to_silence(&mut self) {
        self.current_gain = 0.0;
    }

    #[inline]
    pub fn next_gain(&mut self, target_gain: f32) -> f32 {
        if (self.current_gain - target_gain).abs() <= self.step_per_frame {
            self.current_gain = target_gain;
        } else if self.current_gain < target_gain {
            self.current_gain += self.step_per_frame;
        } else {
            self.current_gain -= self.step_per_frame;
        }
        self.current_gain
    }
}

pub fn ringbuf_capacity_samples(sample_rate: u32) -> usize {
    let frames = ((u64::from(sample_rate) * u64::from(RINGBUF_TARGET_MS)) / 1000).max(2048);
    (frames as usize) * 2
}

/// Hard real-time audio rendering function invoked inside the `cpal` output callback.
/// INVARIANT: ZERO heap allocations, ZERO blocking locks, ZERO I/O, ZERO logging.
pub fn render_output_frames<T: SizedSample + FromSample<f32>>(
    output: &mut [T],
    output_channels: usize,
    consumer: &mut HeapCons<f32>,
    control: &SharedAudioControl,
    ramper: &mut GainRamper,
) {
    if output_channels == 0 {
        return;
    }

    if control.take_flush_requested() {
        let stale = consumer.occupied_len();
        if stale > 0 {
            let _ = consumer.skip(stale);
        }
        // Reset gain to 0.0 so track switches and seeks always fade in cleanly over ~18ms
        ramper.reset_to_silence();
    }

    let is_playing = control.is_playing();
    let target_gain = control.effective_target_gain();
    let mut frames_consumed: u64 = 0;

    for frame in output.chunks_exact_mut(output_channels) {
        let gain = ramper.next_gain(target_gain);

        // When paused and ramp has reached silence, freeze ringbuf without consuming samples.
        if !is_playing && gain == 0.0 {
            for sample in frame.iter_mut() {
                *sample = T::from_sample(0.0_f32);
            }
            continue;
        }

        let (left, right) = if consumer.occupied_len() >= 2 {
            let l = consumer.try_pop().unwrap_or(0.0);
            let r = consumer.try_pop().unwrap_or(0.0);
            frames_consumed += 1;
            (l * gain, r * gain)
        } else {
            // Buffer underrun -> output clean silence without advancing played_frames.
            (0.0_f32, 0.0_f32)
        };

        if output_channels == 1 {
            frame[0] = T::from_sample((left + right) * 0.5);
        } else {
            frame[0] = T::from_sample(left);
            frame[1] = T::from_sample(right);
            for extra in frame.iter_mut().skip(2) {
                *extra = T::from_sample(0.0_f32);
            }
        }
    }

    if frames_consumed > 0 {
        control
            .played_frames
            .fetch_add(frames_consumed, Ordering::Relaxed);
    }
}

/// Active `cpal` WASAPI hardware output stream.
pub struct CpalOutputSink {
    _stream: Stream,
    sample_rate: u32,
}

impl CpalOutputSink {
    pub fn open_default(
        control: Arc<SharedAudioControl>,
    ) -> Result<(Self, HeapProd<f32>), CoreError> {
        let host = cpal::default_host();
        let device = host.default_output_device().ok_or_else(|| {
            CoreError::Audio("No default audio output device available".to_owned())
        })?;

        let supported = device.default_output_config().map_err(|err| {
            CoreError::Audio(format!("Failed to query default output config: {err}"))
        })?;

        let sample_format = supported.sample_format();
        let stream_config: StreamConfig = supported.into();
        let sample_rate = stream_config.sample_rate.0;
        let channels = usize::from(stream_config.channels);

        let rb = HeapRb::<f32>::new(ringbuf_capacity_samples(sample_rate));
        let (producer, consumer) = rb.split();

        let stream = match sample_format {
            SampleFormat::F32 => build_typed_stream::<f32>(
                &device,
                &stream_config,
                channels,
                sample_rate,
                consumer,
                control,
            )?,
            SampleFormat::I16 => build_typed_stream::<i16>(
                &device,
                &stream_config,
                channels,
                sample_rate,
                consumer,
                control,
            )?,
            SampleFormat::U16 => build_typed_stream::<u16>(
                &device,
                &stream_config,
                channels,
                sample_rate,
                consumer,
                control,
            )?,
            other => {
                return Err(CoreError::Audio(format!(
                    "Unsupported hardware audio sample format: {other:?}"
                )));
            }
        };

        stream.play().map_err(|err| {
            CoreError::Audio(format!("Failed to start audio output stream: {err}"))
        })?;

        Ok((
            Self {
                _stream: stream,
                sample_rate,
            },
            producer,
        ))
    }

    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }
}

fn build_typed_stream<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: &StreamConfig,
    output_channels: usize,
    sample_rate: u32,
    mut consumer: HeapCons<f32>,
    control: Arc<SharedAudioControl>,
) -> Result<Stream, CoreError> {
    let err_control = Arc::clone(&control);
    let mut ramper = GainRamper::new(sample_rate);

    device
        .build_output_stream(
            config,
            move |data: &mut [T], _| {
                render_output_frames(data, output_channels, &mut consumer, &control, &mut ramper);
            },
            move |_err| {
                // Hard real-time safe: set atomic flag only, zero blocking or logging here.
                err_control.signal_device_error();
            },
            None,
        )
        .map_err(|err| CoreError::Audio(format!("Failed to build cpal output stream: {err}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ringbuf::traits::Producer;

    #[test]
    fn gain_ramper_smooths_play_and_pause_transitions_without_clicks() {
        let sample_rate = 48_000;
        let control = SharedAudioControl::new();
        control.set_volume_pct(100);
        control.set_playing(true);

        let rb = HeapRb::<f32>::new(8192);
        let (mut prod, mut cons) = rb.split();
        // Fill with constant 1.0 stereo signal
        for _ in 0..2500 {
            let _ = prod.try_push(1.0);
            let _ = prod.try_push(1.0);
        }

        let mut ramper = GainRamper::new(sample_rate);
        let mut out = vec![0.0_f32; 1000 * 2]; // 1000 frames (~20.8ms > 18ms ramp)
        render_output_frames(&mut out, 2, &mut cons, &control, &mut ramper);

        // First frame must ramp gently from ~0 (no abrupt 0 -> 1 step click)
        assert!(out[0] > 0.0 && out[0] < 0.05, "abrupt start: {}", out[0]);
        // After ~18ms (864 frames), gain reaches 1.0 smoothly
        assert!((out[999 * 2] - 1.0).abs() < 1e-5);
        assert_eq!(control.played_frames.load(Ordering::Acquire), 1000);

        // Now pause: should ramp smoothly down from 1.0 -> 0.0
        control.set_playing(false);
        let mut out_pause = vec![0.0_f32; 1000 * 2];
        render_output_frames(&mut out_pause, 2, &mut cons, &control, &mut ramper);
        assert!(out_pause[0] < 1.0 && out_pause[0] > 0.95);
        assert_eq!(out_pause[999 * 2], 0.0);

        // Track switch / seek flush must reset ramper to silence for a click-free fade-in
        control.set_playing(true);
        control.request_flush();
        let _ = prod.try_push(1.0);
        let _ = prod.try_push(1.0);
        let mut out_flush = vec![0.0_f32; 2];
        render_output_frames(&mut out_flush, 2, &mut cons, &control, &mut ramper);
        assert!(out_flush[0] <= 0.05);
    }

    #[test]
    fn underrun_outputs_clean_silence_without_advancing_played_frames() {
        let control = SharedAudioControl::new();
        control.set_playing(true);
        let rb = HeapRb::<f32>::new(128);
        let (_prod, mut cons) = rb.split();
        let mut ramper = GainRamper::new(48_000);
        let mut out = vec![1.0_f32; 64 * 2];

        render_output_frames(&mut out, 2, &mut cons, &control, &mut ramper);
        assert!(out.iter().all(|&s| s == 0.0));
        assert_eq!(control.played_frames.load(Ordering::Acquire), 0);
    }
}
