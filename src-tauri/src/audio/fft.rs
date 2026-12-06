use std::f32::consts::PI;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rustfft::num_complex::Complex;
use rustfft::{Fft, FftPlanner};
use tauri::ipc::{Channel, InvokeResponseBody};

use crate::audio::types::AudioSampleTap;
use crate::core::binary::{pack_fft_frame, FFT_BAND_COUNT, FFT_FRAME_BYTES};

pub const FFT_WINDOW_SIZE: usize = 1024;
const FFT_HOP_SIZE: usize = 512;
const MIN_FREQ_HZ: f32 = 40.0;
const MAX_FREQ_HZ: f32 = 14_000.0;
const DB_FLOOR: f32 = -60.0;
const DB_CEIL: f32 = -6.0;
const ATTACK_ALPHA: f32 = 0.75;
const DECAY_ALPHA: f32 = 0.20;
const SILENCE_EPSILON: f32 = 0.002;
const DEFAULT_TARGET_FPS: u32 = 30;
const MIN_TARGET_FPS: u32 = 15;
const MAX_TARGET_FPS: u32 = 60;

enum FftSink {
    TauriChannel(Channel<InvokeResponseBody>),
    #[cfg(test)]
    TestCallback(Box<dyn Fn([u8; FFT_FRAME_BYTES]) + Send>),
}

impl FftSink {
    fn send_frame(&self, frame: [u8; FFT_FRAME_BYTES]) {
        match self {
            Self::TauriChannel(channel) => {
                let _ = channel.send(InvokeResponseBody::Raw(frame.to_vec()));
            }
            #[cfg(test)]
            Self::TestCallback(cb) => cb(frame),
        }
    }
}

struct FftInner {
    fft: Arc<dyn Fft<f32>>,
    hann_window: Vec<f32>,
    mono_acc: Vec<f32>,
    complex_buf: Vec<Complex<f32>>,
    scratch_buf: Vec<Complex<f32>>,
    smoothed_bands: [f32; FFT_BAND_COUNT],
    idle_zero_sent: bool,
    last_emit: Option<Instant>,
    min_emit_interval: Duration,
}

impl FftInner {
    fn new(target_fps: u32) -> Self {
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(FFT_WINDOW_SIZE);
        let scratch_len = fft.get_inplace_scratch_len();

        let hann_window: Vec<f32> = (0..FFT_WINDOW_SIZE)
            .map(|n| 0.5 * (1.0 - (2.0 * PI * n as f32 / (FFT_WINDOW_SIZE - 1) as f32).cos()))
            .collect();

        let fps = target_fps.clamp(MIN_TARGET_FPS, MAX_TARGET_FPS);
        Self {
            fft,
            hann_window,
            mono_acc: Vec::with_capacity(FFT_WINDOW_SIZE * 2),
            complex_buf: vec![Complex::new(0.0, 0.0); FFT_WINDOW_SIZE],
            scratch_buf: vec![Complex::new(0.0, 0.0); scratch_len],
            smoothed_bands: [0.0; FFT_BAND_COUNT],
            idle_zero_sent: true,
            last_emit: None,
            min_emit_interval: Duration::from_secs_f64(1.0 / f64::from(fps)),
        }
    }

    fn compute_raw_bands(
        &mut self,
        mono_window: &[f32],
        sample_rate: u32,
    ) -> [f32; FFT_BAND_COUNT] {
        let mut out = [0.0_f32; FFT_BAND_COUNT];
        if mono_window.len() < FFT_WINDOW_SIZE || sample_rate == 0 {
            return out;
        }

        for i in 0..FFT_WINDOW_SIZE {
            let sample = mono_window[i];
            let safe = if sample.is_finite() { sample } else { 0.0 };
            self.complex_buf[i] = Complex::new(safe * self.hann_window[i], 0.0);
        }

        self.fft
            .process_with_scratch(&mut self.complex_buf, &mut self.scratch_buf);

        let half = FFT_WINDOW_SIZE / 2;
        let bin_hz = sample_rate as f32 / FFT_WINDOW_SIZE as f32;
        let max_hz = MAX_FREQ_HZ
            .min(sample_rate as f32 * 0.48)
            .max(MIN_FREQ_HZ + 1.0);
        let ratio = max_hz / MIN_FREQ_HZ;
        // Hann window coherent gain compensation (~2.0) + single-sided spectrum (2.0 / N).
        let norm_scale = 4.0 / FFT_WINDOW_SIZE as f32;

        for (band_idx, slot) in out.iter_mut().enumerate() {
            let f_lo = MIN_FREQ_HZ * ratio.powf(band_idx as f32 / FFT_BAND_COUNT as f32);
            let f_hi = MIN_FREQ_HZ * ratio.powf((band_idx + 1) as f32 / FFT_BAND_COUNT as f32);

            let bin_lo = ((f_lo / bin_hz).floor() as usize).clamp(1, half - 1);
            let bin_hi = ((f_hi / bin_hz).ceil() as usize).clamp(bin_lo, half - 1);

            let mut peak_mag = 0.0_f32;
            for bin_val in &self.complex_buf[bin_lo..=bin_hi] {
                let mag = bin_val.norm() * norm_scale;
                if mag > peak_mag {
                    peak_mag = mag;
                }
            }

            let db = 20.0 * peak_mag.max(1e-6).log10();
            let normalized = (db - DB_FLOOR) / (DB_CEIL - DB_FLOOR);
            *slot = if normalized.is_finite() {
                normalized.clamp(0.0, 1.0)
            } else {
                0.0
            };
        }

        out
    }

    fn apply_smoothing(&mut self, raw: &[f32; FFT_BAND_COUNT]) {
        for i in 0..FFT_BAND_COUNT {
            let prev = self.smoothed_bands[i];
            let next = raw[i];
            let alpha = if next > prev {
                ATTACK_ALPHA
            } else {
                DECAY_ALPHA
            };
            let blended = prev + alpha * (next - prev);
            self.smoothed_bands[i] = if blended < SILENCE_EPSILON {
                0.0
            } else {
                blended.clamp(0.0, 1.0)
            };
        }
        self.idle_zero_sent = false;
    }

    fn should_emit_now(&mut self) -> bool {
        let now = Instant::now();
        match self.last_emit {
            Some(prev) if now.duration_since(prev) < self.min_emit_interval => false,
            _ => {
                self.last_emit = Some(now);
                true
            }
        }
    }
}

/// Real-time 16-band logarithmic FFT spectrum analyzer implementing `AudioSampleTap`.
/// Runs strictly on the `audio-decoder` OS thread (NEVER inside the `cpal` real-time callback).
pub struct FftAnalyzer {
    inner: Mutex<FftInner>,
    sink: Mutex<Option<FftSink>>,
}

impl Default for FftAnalyzer {
    fn default() -> Self {
        Self::new(DEFAULT_TARGET_FPS)
    }
}

impl FftAnalyzer {
    pub fn new(target_fps: u32) -> Self {
        Self {
            inner: Mutex::new(FftInner::new(target_fps)),
            sink: Mutex::new(None),
        }
    }

    pub fn set_target_fps(&self, fps: u32) {
        let clamped = fps.clamp(MIN_TARGET_FPS, MAX_TARGET_FPS);
        if let Ok(mut guard) = self.inner.lock() {
            guard.min_emit_interval = Duration::from_secs_f64(1.0 / f64::from(clamped));
        }
    }

    pub fn subscribe_channel(&self, channel: Channel<InvokeResponseBody>) {
        if let Ok(mut guard) = self.sink.lock() {
            *guard = Some(FftSink::TauriChannel(channel));
        }
    }

    #[cfg(test)]
    pub(crate) fn subscribe_test_sink<F>(&self, callback: F)
    where
        F: Fn([u8; FFT_FRAME_BYTES]) + Send + 'static,
    {
        if let Ok(mut guard) = self.sink.lock() {
            *guard = Some(FftSink::TestCallback(Box::new(callback)));
        }
    }

    /// Pure-Rust helper computing 16 normalized logarithmic bands for a single 1024-sample mono window.
    pub fn process_mono_window(
        &self,
        mono_1024: &[f32],
        sample_rate: u32,
    ) -> [f32; FFT_BAND_COUNT] {
        if let Ok(mut inner) = self.inner.lock() {
            inner.compute_raw_bands(mono_1024, sample_rate)
        } else {
            [0.0; FFT_BAND_COUNT]
        }
    }

    pub fn current_bands(&self) -> [f32; FFT_BAND_COUNT] {
        self.inner
            .lock()
            .map(|g| g.smoothed_bands)
            .unwrap_or([0.0; FFT_BAND_COUNT])
    }

    fn emit_bands(&self, bands: &[f32; FFT_BAND_COUNT]) {
        if let Ok(guard) = self.sink.lock() {
            if let Some(sink) = guard.as_ref() {
                sink.send_frame(pack_fft_frame(bands));
            }
        }
    }
}

impl AudioSampleTap for FftAnalyzer {
    fn on_pcm_chunk(&self, interleaved_stereo: &[f32], sample_rate: u32) {
        let mut frame_to_emit: Option<[f32; FFT_BAND_COUNT]> = None;

        if let Ok(mut inner) = self.inner.lock() {
            for pair in interleaved_stereo.as_chunks::<2>().0 {
                inner.mono_acc.push((pair[0] + pair[1]) * 0.5);
            }

            let mut updated = false;
            while inner.mono_acc.len() >= FFT_WINDOW_SIZE {
                let mut window = [0.0_f32; FFT_WINDOW_SIZE];
                window.copy_from_slice(&inner.mono_acc[..FFT_WINDOW_SIZE]);
                let raw = inner.compute_raw_bands(&window, sample_rate);
                inner.apply_smoothing(&raw);
                inner.mono_acc.drain(..FFT_HOP_SIZE);
                updated = true;
            }

            if updated && inner.should_emit_now() {
                frame_to_emit = Some(inner.smoothed_bands);
            }
        }

        if let Some(bands) = frame_to_emit {
            self.emit_bands(&bands);
        }
    }

    fn on_silence(&self) {
        let mut frame_to_emit: Option<[f32; FFT_BAND_COUNT]> = None;

        if let Ok(mut inner) = self.inner.lock() {
            inner.mono_acc.clear();
            if inner.idle_zero_sent {
                return;
            }

            let mut any_non_zero = false;
            for band in &mut inner.smoothed_bands {
                *band *= 1.0 - DECAY_ALPHA;
                if *band < SILENCE_EPSILON {
                    *band = 0.0;
                } else {
                    any_non_zero = true;
                }
            }

            if !any_non_zero {
                inner.idle_zero_sent = true;
                frame_to_emit = Some([0.0; FFT_BAND_COUNT]);
            } else if inner.should_emit_now() {
                frame_to_emit = Some(inner.smoothed_bands);
            }
        }

        if let Some(bands) = frame_to_emit {
            self.emit_bands(&bands);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::AudioEngine;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc;
    use tokio_util::sync::CancellationToken;

    fn sine_mono(freq_hz: f32, sample_rate: u32, len: usize) -> Vec<f32> {
        (0..len)
            .map(|i| (2.0 * PI * freq_hz * (i as f32 / sample_rate as f32)).sin() * 0.8)
            .collect()
    }

    fn peak_band_index(bands: &[f32; FFT_BAND_COUNT]) -> usize {
        bands
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map(|(idx, _)| idx)
            .unwrap_or(0)
    }

    #[test]
    fn sine_440hz_peaks_in_expected_mid_band() {
        let analyzer = FftAnalyzer::new(60);
        let mono = sine_mono(440.0, 48_000, FFT_WINDOW_SIZE);
        let bands = analyzer.process_mono_window(&mono, 48_000);

        assert!(bands
            .iter()
            .all(|b| b.is_finite() && (0.0..=1.0).contains(b)));
        let peak_idx = peak_band_index(&bands);
        // 440 Hz on 40..14000 Hz log scale lies around band index 6 (log(440/40)/log(14000/40)*16 ~= 6.5)
        assert!(
            (5..=7).contains(&peak_idx),
            "expected 440Hz peak in bands 5..=7, got band {peak_idx} ({bands:?})"
        );
        assert!(
            bands[peak_idx] > 0.7,
            "expected strong peak: {}",
            bands[peak_idx]
        );
    }

    #[test]
    fn separates_bass_80hz_from_treble_4000hz() {
        let analyzer = FftAnalyzer::new(60);
        let bass = analyzer.process_mono_window(&sine_mono(80.0, 48_000, FFT_WINDOW_SIZE), 48_000);
        let treble =
            analyzer.process_mono_window(&sine_mono(4_000.0, 48_000, FFT_WINDOW_SIZE), 48_000);

        let bass_peak = peak_band_index(&bass);
        let treble_peak = peak_band_index(&treble);
        assert!(
            (0..=3).contains(&bass_peak),
            "expected 80Hz peak in 0..=3, got {bass_peak}"
        );
        assert!(
            (11..=15).contains(&treble_peak),
            "expected 4000Hz peak in 11..=15, got {treble_peak}"
        );
    }

    #[test]
    fn silence_decays_smoothly_to_zero_and_suppresses_idle_emissions() {
        let analyzer = FftAnalyzer::new(60);
        let emitted = Arc::new(AtomicUsize::new(0));
        let last_sum = Arc::new(Mutex::new(1.0_f32));

        let emitted_cb = Arc::clone(&emitted);
        let last_sum_cb = Arc::clone(&last_sum);
        analyzer.subscribe_test_sink(move |frame| {
            emitted_cb.fetch_add(1, Ordering::Relaxed);
            let mut sum = 0.0_f32;
            for i in 0..FFT_BAND_COUNT {
                let start = i * 4;
                sum += f32::from_le_bytes([
                    frame[start],
                    frame[start + 1],
                    frame[start + 2],
                    frame[start + 3],
                ]);
            }
            if let Ok(mut guard) = last_sum_cb.lock() {
                *guard = sum;
            }
        });

        // Feed active 440Hz stereo signal
        let mono = sine_mono(440.0, 48_000, 2048);
        let mut stereo = Vec::with_capacity(mono.len() * 2);
        for s in mono {
            stereo.push(s);
            stereo.push(s);
        }
        analyzer.on_pcm_chunk(&stereo, 48_000);
        assert!(analyzer.current_bands().iter().any(|&b| b > 0.3));

        // Decay to silence via repeated on_silence calls
        for _ in 0..80 {
            analyzer.on_silence();
        }
        assert!(analyzer.current_bands().iter().all(|&b| b == 0.0));
        let count_at_zero = emitted.load(Ordering::Relaxed);
        assert_eq!(*last_sum.lock().expect("lock sum"), 0.0);

        // Further silence calls MUST NOT emit additional packets
        for _ in 0..20 {
            analyzer.on_silence();
        }
        assert_eq!(emitted.load(Ordering::Relaxed), count_at_zero);
    }

    #[test]
    fn headless_audio_engine_streams_valid_64b_fft_packets() {
        let cancel = CancellationToken::new();
        let (evt_tx, evt_rx) = mpsc::channel();
        let engine = AudioEngine::new_headless(48_000, cancel.clone(), Some(evt_tx))
            .expect("create headless audio engine");

        let analyzer = Arc::new(FftAnalyzer::new(60));
        let packets_received = Arc::new(AtomicUsize::new(0));
        let max_energy_seen = Arc::new(Mutex::new(0.0_f32));

        let pkt_cb = Arc::clone(&packets_received);
        let energy_cb = Arc::clone(&max_energy_seen);
        analyzer.subscribe_test_sink(move |frame| {
            assert_eq!(frame.len(), 64);
            pkt_cb.fetch_add(1, Ordering::Relaxed);
            for i in 0..FFT_BAND_COUNT {
                let start = i * 4;
                let val = f32::from_le_bytes([
                    frame[start],
                    frame[start + 1],
                    frame[start + 2],
                    frame[start + 3],
                ]);
                assert!(val.is_finite() && (0.0..=1.0).contains(&val));
                if let Ok(mut guard) = energy_cb.lock() {
                    if val > *guard {
                        *guard = val;
                    }
                }
            }
        });

        engine
            .set_sample_tap(Some(Arc::clone(&analyzer) as Arc<dyn AudioSampleTap>))
            .expect("attach fft analyzer");

        let (pcm_tx, pcm_rx) = mpsc::channel();
        engine
            .load_raw_pcm(pcm_rx, 48_000, 2, Some(200), true)
            .expect("load raw pcm");

        let mono = sine_mono(440.0, 48_000, 4800);
        let mut stereo = Vec::with_capacity(mono.len() * 2);
        for s in mono {
            stereo.push(s);
            stereo.push(s);
        }
        for chunk in stereo.chunks(1024 * 2) {
            pcm_tx.send(chunk.to_vec()).expect("send chunk");
        }
        drop(pcm_tx);

        let _ = evt_rx
            .recv_timeout(Duration::from_secs(3))
            .expect("track ended");
        assert!(packets_received.load(Ordering::Relaxed) >= 1);
        assert!(*max_energy_seen.lock().expect("lock energy") > 0.3);

        cancel.cancel();
    }
}
