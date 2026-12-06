use std::sync::atomic::{AtomicU32, AtomicU64, AtomicU8, Ordering};
use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use ringbuf::traits::{Consumer, Observer, Producer, Split};
use ringbuf::{HeapCons, HeapProd, HeapRb};
use tokio_util::sync::CancellationToken;
use tracing::{debug, info, warn};

use crate::audio::decoder::{DecodeStep, SymphoniaDecoder};
use crate::audio::output::{ringbuf_capacity_samples, CpalOutputSink, SharedAudioControl};
use crate::audio::resampler::StereoResampler;
use crate::audio::types::{AudioEngineEvent, AudioSampleTap, AudioSnapshot, AudioSourceInput};
use crate::core::{CoreError, PlaybackStatus};

const WORKER_IDLE_SLEEP_MS: u64 = 5;
const DEVICE_RECOVERY_BACKOFF_MS: u64 = 250;

enum EngineCommand {
    Load {
        source: AudioSourceInput,
        autoplay: bool,
    },
    Play,
    Pause,
    Stop,
    Seek(u64),
}

enum ActiveSource {
    Encoded {
        decoder: SymphoniaDecoder,
    },
    RawPcm {
        receiver: Receiver<Vec<f32>>,
        sample_rate: u32,
        channels: usize,
    },
}

fn status_to_u8(status: PlaybackStatus) -> u8 {
    match status {
        PlaybackStatus::Stopped => 0,
        PlaybackStatus::Buffering => 1,
        PlaybackStatus::Playing => 2,
        PlaybackStatus::Paused => 3,
    }
}

fn status_from_u8(val: u8) -> PlaybackStatus {
    match val {
        1 => PlaybackStatus::Buffering,
        2 => PlaybackStatus::Playing,
        3 => PlaybackStatus::Paused,
        _ => PlaybackStatus::Stopped,
    }
}

/// Thread-safe unified Rust audio engine handle (`symphonia` -> `rubato` -> `ringbuf` -> `cpal`).
pub struct AudioEngine {
    cmd_tx: Sender<EngineCommand>,
    control: Arc<SharedAudioControl>,
    status_code: Arc<AtomicU8>,
    duration_ms: Arc<AtomicU64>,
    has_duration: Arc<std::sync::atomic::AtomicBool>,
    output_sample_rate: Arc<AtomicU32>,
    sample_tap: Arc<RwLock<Option<Arc<dyn AudioSampleTap>>>>,
}

enum BackendInit {
    Hardware,
    Headless { sample_rate: u32 },
}

impl AudioEngine {
    /// Starts the audio engine backed by the default Windows WASAPI `cpal` output device.
    /// `CpalOutputSink` is opened and owned exclusively on the `audio-decoder` OS thread (`!Send` safe).
    pub fn new(
        cancel: CancellationToken,
        event_tx: Option<Sender<AudioEngineEvent>>,
    ) -> Result<Self, CoreError> {
        Self::spawn_with_backend(BackendInit::Hardware, cancel, event_tx)
    }

    /// Starts the audio engine in deterministic headless mode (no physical speakers required)
    /// for automated DSP & pipeline integration tests.
    pub fn new_headless(
        sample_rate: u32,
        cancel: CancellationToken,
        event_tx: Option<Sender<AudioEngineEvent>>,
    ) -> Result<Self, CoreError> {
        if sample_rate == 0 {
            return Err(CoreError::Validation(
                "Headless sample_rate must be > 0".to_owned(),
            ));
        }
        Self::spawn_with_backend(BackendInit::Headless { sample_rate }, cancel, event_tx)
    }

    fn spawn_with_backend(
        backend_init: BackendInit,
        cancel: CancellationToken,
        event_tx: Option<Sender<AudioEngineEvent>>,
    ) -> Result<Self, CoreError> {
        let control = Arc::new(SharedAudioControl::new());
        let (cmd_tx, cmd_rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<u32, CoreError>>(1);
        let status_code = Arc::new(AtomicU8::new(status_to_u8(PlaybackStatus::Stopped)));
        let duration_ms = Arc::new(AtomicU64::new(0));
        let has_duration = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let output_sample_rate = Arc::new(AtomicU32::new(48_000));
        let sample_tap: Arc<RwLock<Option<Arc<dyn AudioSampleTap>>>> = Arc::new(RwLock::new(None));

        let worker_control = Arc::clone(&control);
        let worker_status = Arc::clone(&status_code);
        let worker_duration = Arc::clone(&duration_ms);
        let worker_has_duration = Arc::clone(&has_duration);
        let worker_sr = Arc::clone(&output_sample_rate);
        let worker_tap = Arc::clone(&sample_tap);

        std::thread::Builder::new()
            .name("audio-decoder".to_owned())
            .spawn(move || {
                let backend_result = match backend_init {
                    BackendInit::Hardware => CpalOutputSink::open_default(Arc::clone(
                        &worker_control,
                    ))
                    .map(|(sink, producer)| {
                        let sr = sink.sample_rate();
                        (
                            sr,
                            BackendMode::Hardware {
                                _sink: Some(sink),
                                producer,
                            },
                        )
                    }),
                    BackendInit::Headless { sample_rate } => {
                        let rb = HeapRb::<f32>::new(ringbuf_capacity_samples(sample_rate));
                        let (producer, consumer) = rb.split();
                        Ok((sample_rate, BackendMode::Headless { producer, consumer }))
                    }
                };

                let (initial_sr, backend) = match backend_result {
                    Ok(ok) => {
                        worker_sr.store(ok.0, Ordering::Release);
                        let _ = ready_tx.send(Ok(ok.0));
                        ok
                    }
                    Err(err) => {
                        let _ = ready_tx.send(Err(err));
                        return;
                    }
                };

                let worker = AudioWorker {
                    cmd_rx,
                    control: worker_control,
                    status_code: worker_status,
                    duration_ms: worker_duration,
                    has_duration: worker_has_duration,
                    output_sample_rate: worker_sr,
                    sample_tap: worker_tap,
                    event_tx,
                    cancel,
                    backend,
                    active_source: None,
                    resampler: None,
                    eos_reached: false,
                    track_ended_emitted: false,
                    decode_buf: Vec::with_capacity(4096),
                    resampled_buf: Vec::with_capacity(8192),
                    pending_push_offset: 0,
                };
                debug!(sample_rate = initial_sr, "Audio backend initialized");
                worker.run();
            })
            .map_err(|err| {
                CoreError::Audio(format!("Failed to spawn audio-decoder thread: {err}"))
            })?;

        let _initial_sr = ready_rx.recv().map_err(|_| {
            CoreError::Audio("Audio thread exited during initialization".to_owned())
        })??;

        Ok(Self {
            cmd_tx,
            control,
            status_code,
            duration_ms,
            has_duration,
            output_sample_rate,
            sample_tap,
        })
    }

    pub fn load_encoded(
        &self,
        reader: Box<dyn symphonia::core::io::MediaSource>,
        hint_ext: Option<String>,
        duration_ms: Option<u64>,
        autoplay: bool,
    ) -> Result<(), CoreError> {
        self.send_cmd(EngineCommand::Load {
            source: AudioSourceInput::Encoded {
                reader,
                hint_ext,
                duration_ms,
            },
            autoplay,
        })
    }

    pub fn load_raw_pcm(
        &self,
        receiver: Receiver<Vec<f32>>,
        sample_rate: u32,
        channels: u16,
        duration_ms: Option<u64>,
        autoplay: bool,
    ) -> Result<(), CoreError> {
        self.send_cmd(EngineCommand::Load {
            source: AudioSourceInput::RawPcm {
                receiver,
                sample_rate,
                channels,
                duration_ms,
            },
            autoplay,
        })
    }

    pub fn play(&self) -> Result<(), CoreError> {
        self.control.set_playing(true);
        self.send_cmd(EngineCommand::Play)
    }

    pub fn pause(&self) -> Result<(), CoreError> {
        self.control.set_playing(false);
        self.send_cmd(EngineCommand::Pause)
    }

    pub fn stop(&self) -> Result<(), CoreError> {
        self.control.set_playing(false);
        self.send_cmd(EngineCommand::Stop)
    }

    pub fn seek(&self, position_ms: u64) -> Result<(), CoreError> {
        self.send_cmd(EngineCommand::Seek(position_ms))
    }

    pub fn set_volume(&self, volume_pct: u8) {
        self.control.set_volume_pct(volume_pct);
    }

    pub fn set_muted(&self, muted: bool) {
        self.control.set_muted(muted);
    }

    pub fn set_sample_tap(&self, tap: Option<Arc<dyn AudioSampleTap>>) -> Result<(), CoreError> {
        let mut guard = self
            .sample_tap
            .write()
            .map_err(|err| CoreError::Audio(format!("sample_tap lock poisoned: {err}")))?;
        *guard = tap;
        Ok(())
    }

    pub fn position_ms(&self) -> u64 {
        self.control
            .position_ms(self.output_sample_rate.load(Ordering::Acquire))
    }

    pub fn status(&self) -> PlaybackStatus {
        status_from_u8(self.status_code.load(Ordering::Acquire))
    }

    pub fn snapshot(&self) -> AudioSnapshot {
        let sr = self.output_sample_rate.load(Ordering::Acquire);
        AudioSnapshot {
            status: self.status(),
            position_ms: self.control.position_ms(sr),
            duration_ms: if self.has_duration.load(Ordering::Acquire) {
                Some(self.duration_ms.load(Ordering::Acquire))
            } else {
                None
            },
            volume_pct: self.control.volume_pct(),
            is_muted: self.control.is_muted(),
            output_sample_rate: sr,
        }
    }

    fn send_cmd(&self, cmd: EngineCommand) -> Result<(), CoreError> {
        self.cmd_tx
            .send(cmd)
            .map_err(|_| CoreError::Audio("Audio decoder thread is not running".to_owned()))
    }
}

enum BackendMode {
    Hardware {
        _sink: Option<CpalOutputSink>,
        producer: HeapProd<f32>,
    },
    Headless {
        producer: HeapProd<f32>,
        consumer: HeapCons<f32>,
    },
}

impl BackendMode {
    fn producer_mut(&mut self) -> &mut HeapProd<f32> {
        match self {
            Self::Hardware { producer, .. } | Self::Headless { producer, .. } => producer,
        }
    }

    fn is_ringbuf_empty(&self) -> bool {
        match self {
            Self::Hardware { producer, .. } | Self::Headless { producer, .. } => {
                producer.is_empty()
            }
        }
    }
}

struct AudioWorker {
    cmd_rx: Receiver<EngineCommand>,
    control: Arc<SharedAudioControl>,
    status_code: Arc<AtomicU8>,
    duration_ms: Arc<AtomicU64>,
    has_duration: Arc<std::sync::atomic::AtomicBool>,
    output_sample_rate: Arc<AtomicU32>,
    sample_tap: Arc<RwLock<Option<Arc<dyn AudioSampleTap>>>>,
    event_tx: Option<Sender<AudioEngineEvent>>,
    cancel: CancellationToken,
    backend: BackendMode,
    active_source: Option<ActiveSource>,
    resampler: Option<StereoResampler>,
    eos_reached: bool,
    track_ended_emitted: bool,
    decode_buf: Vec<f32>,
    resampled_buf: Vec<f32>,
    pending_push_offset: usize,
}

impl AudioWorker {
    fn run(mut self) {
        debug!("Audio decoder/supervisor thread started");

        while !self.cancel.is_cancelled() {
            self.process_commands();
            self.check_device_recovery();

            if !self.control.is_playing() || self.active_source.is_none() {
                self.notify_tap_silence();
                std::thread::sleep(Duration::from_millis(WORKER_IDLE_SLEEP_MS));
                continue;
            }

            let pushed_any = self.pump_audio();
            self.drain_headless_if_needed();

            if self.eos_reached
                && self.pending_push_offset >= self.resampled_buf.len()
                && self.backend.is_ringbuf_empty()
                && !self.track_ended_emitted
            {
                self.track_ended_emitted = true;
                self.control.set_playing(false);
                self.set_status(PlaybackStatus::Stopped);
                self.notify_tap_silence();
                self.emit_event(AudioEngineEvent::TrackEnded);
            } else if !pushed_any {
                std::thread::sleep(Duration::from_millis(WORKER_IDLE_SLEEP_MS));
            }
        }

        self.control.set_playing(false);
        self.notify_tap_silence();
        debug!("Audio decoder/supervisor thread stopped");
    }

    fn process_commands(&mut self) {
        while let Ok(cmd) = self.cmd_rx.try_recv() {
            self.handle_command(cmd);
        }
    }

    fn handle_command(&mut self, cmd: EngineCommand) {
        match cmd {
            EngineCommand::Load { source, autoplay } => self.handle_load(source, autoplay),
            EngineCommand::Play => {
                if self.active_source.is_some() {
                    self.control.set_playing(true);
                    self.set_status(PlaybackStatus::Playing);
                }
            }
            EngineCommand::Pause => {
                self.control.set_playing(false);
                if self.active_source.is_some() {
                    self.set_status(PlaybackStatus::Paused);
                }
                self.notify_tap_silence();
            }
            EngineCommand::Stop => {
                self.control.set_playing(false);
                self.control.request_flush();
                self.control.reset_position_ms(0);
                self.active_source = None;
                self.resampler = None;
                self.resampled_buf.clear();
                self.pending_push_offset = 0;
                self.eos_reached = false;
                self.track_ended_emitted = false;
                self.set_status(PlaybackStatus::Stopped);
                self.notify_tap_silence();
            }
            EngineCommand::Seek(target_ms) => self.handle_seek(target_ms),
        }
    }

    fn handle_load(&mut self, source: AudioSourceInput, autoplay: bool) {
        self.control.set_playing(false);
        self.control.request_flush();
        self.resampled_buf.clear();
        self.pending_push_offset = 0;
        self.eos_reached = false;
        self.track_ended_emitted = false;
        self.control.reset_position_ms(0);

        let target_sr = self.output_sample_rate.load(Ordering::Acquire);

        let init_result: Result<(ActiveSource, StereoResampler, Option<u64>), CoreError> =
            match source {
                AudioSourceInput::Encoded {
                    reader,
                    hint_ext,
                    duration_ms,
                } => SymphoniaDecoder::open(reader, hint_ext.as_deref(), duration_ms).and_then(
                    |decoder| {
                        let dur = decoder.duration_ms();
                        let resampler = StereoResampler::new(
                            decoder.sample_rate(),
                            target_sr,
                            decoder.channels(),
                        )?;
                        Ok((ActiveSource::Encoded { decoder }, resampler, dur))
                    },
                ),
                AudioSourceInput::RawPcm {
                    receiver,
                    sample_rate,
                    channels,
                    duration_ms,
                } => StereoResampler::new(sample_rate, target_sr, usize::from(channels)).map(
                    |resampler| {
                        (
                            ActiveSource::RawPcm {
                                receiver,
                                sample_rate,
                                channels: usize::from(channels),
                            },
                            resampler,
                            duration_ms,
                        )
                    },
                ),
            };

        match init_result {
            Ok((active, resampler, dur)) => {
                self.active_source = Some(active);
                self.resampler = Some(resampler);
                match dur {
                    Some(ms) => {
                        self.duration_ms.store(ms, Ordering::Release);
                        self.has_duration.store(true, Ordering::Release);
                    }
                    None => {
                        self.duration_ms.store(0, Ordering::Release);
                        self.has_duration.store(false, Ordering::Release);
                    }
                }
                self.control.set_playing(autoplay);
                self.set_status(if autoplay {
                    PlaybackStatus::Playing
                } else {
                    PlaybackStatus::Paused
                });
            }
            Err(err) => {
                self.active_source = None;
                self.resampler = None;
                self.set_status(PlaybackStatus::Stopped);
                self.emit_event(AudioEngineEvent::Error(err));
            }
        }
    }

    fn handle_seek(&mut self, target_ms: u64) {
        let Some(ActiveSource::Encoded { decoder }) = &mut self.active_source else {
            return;
        };

        match decoder.seek_ms(target_ms) {
            Ok(actual_ms) => {
                self.control.request_flush();
                self.control.reset_position_ms(actual_ms);
                self.resampled_buf.clear();
                self.pending_push_offset = 0;
                self.eos_reached = false;
                self.track_ended_emitted = false;
                if let Some(resampler) = &mut self.resampler {
                    resampler.reset();
                }
            }
            Err(err) => {
                warn!(error = %err, target_ms, "Seek failed");
                self.emit_event(AudioEngineEvent::Error(err));
            }
        }
    }

    fn check_device_recovery(&mut self) {
        if !self.control.take_device_error() {
            return;
        }
        if !matches!(self.backend, BackendMode::Hardware { .. }) {
            return;
        }

        warn!("WASAPI audio device error detected; rebuilding output stream");
        std::thread::sleep(Duration::from_millis(DEVICE_RECOVERY_BACKOFF_MS));

        match CpalOutputSink::open_default(Arc::clone(&self.control)) {
            Ok((sink, producer)) => {
                let new_sr = sink.sample_rate();
                let old_sr = self.output_sample_rate.swap(new_sr, Ordering::AcqRel);
                self.backend = BackendMode::Hardware {
                    _sink: Some(sink),
                    producer,
                };
                if new_sr != old_sr {
                    self.rebuild_resampler_for_rate(new_sr);
                }
                info!(sample_rate = new_sr, "WASAPI audio output recovered");
                self.emit_event(AudioEngineEvent::DeviceRecovered {
                    sample_rate: new_sr,
                });
            }
            Err(err) => {
                warn!(error = %err, "Failed to recover audio output device");
                self.emit_event(AudioEngineEvent::Error(err));
            }
        }
    }

    fn rebuild_resampler_for_rate(&mut self, new_target_sr: u32) {
        let source_params = match &self.active_source {
            Some(ActiveSource::Encoded { decoder }) => {
                Some((decoder.sample_rate(), decoder.channels()))
            }
            Some(ActiveSource::RawPcm {
                sample_rate,
                channels,
                ..
            }) => Some((*sample_rate, *channels)),
            None => None,
        };
        if let Some((src_sr, ch)) = source_params {
            match StereoResampler::new(src_sr, new_target_sr, ch) {
                Ok(new_resampler) => self.resampler = Some(new_resampler),
                Err(err) => self.emit_event(AudioEngineEvent::Error(err)),
            }
        }
    }

    fn pump_audio(&mut self) -> bool {
        let mut did_work = false;

        // First push any leftover resampled samples from previous iteration.
        if self.pending_push_offset < self.resampled_buf.len() {
            let pushed = self.push_pending_to_ringbuf();
            if pushed > 0 {
                did_work = true;
            }
            if self.pending_push_offset < self.resampled_buf.len() {
                return did_work;
            }
        }

        if self.eos_reached {
            return did_work;
        }

        // Only decode when ring buffer has comfortable vacant space.
        if self.backend.producer_mut().vacant_len() < 1024 {
            return did_work;
        }

        self.resampled_buf.clear();
        self.pending_push_offset = 0;

        let decode_res = match (&mut self.active_source, &mut self.resampler) {
            (Some(ActiveSource::Encoded { decoder }), Some(resampler)) => {
                match decoder.next_packet_interleaved(&mut self.decode_buf) {
                    Ok(DecodeStep::Decoded { .. }) => {
                        resampler.process(&self.decode_buf, &mut self.resampled_buf)
                    }
                    Ok(DecodeStep::EndOfStream) => {
                        self.eos_reached = true;
                        resampler.flush(&mut self.resampled_buf)
                    }
                    Err(err) => Err(err),
                }
            }
            (Some(ActiveSource::RawPcm { receiver, .. }), Some(resampler)) => {
                match receiver.try_recv() {
                    Ok(chunk) => resampler.process(&chunk, &mut self.resampled_buf),
                    Err(TryRecvError::Empty) => Ok(()),
                    Err(TryRecvError::Disconnected) => {
                        self.eos_reached = true;
                        resampler.flush(&mut self.resampled_buf)
                    }
                }
            }
            _ => Ok(()),
        };

        if let Err(err) = decode_res {
            self.control.set_playing(false);
            self.set_status(PlaybackStatus::Stopped);
            self.emit_event(AudioEngineEvent::Error(err));
            return false;
        }

        if !self.resampled_buf.is_empty() {
            self.notify_tap_chunk();
            let pushed = self.push_pending_to_ringbuf();
            if pushed > 0 {
                did_work = true;
            }
        }

        did_work
    }

    fn push_pending_to_ringbuf(&mut self) -> usize {
        let slice = &self.resampled_buf[self.pending_push_offset..];
        let pushed = self.backend.producer_mut().push_slice(slice);
        self.pending_push_offset += pushed;
        pushed
    }

    fn drain_headless_if_needed(&mut self) {
        if let BackendMode::Headless { consumer, .. } = &mut self.backend {
            let avail = consumer.occupied_len();
            if avail >= 2 {
                let to_drain = avail - (avail % 2);
                let _ = consumer.skip(to_drain);
                let frames = (to_drain / 2) as u64;
                self.control.add_played_frames(frames);
            }
        }
    }

    fn notify_tap_chunk(&self) {
        let sr = self.output_sample_rate.load(Ordering::Acquire);
        if let Ok(guard) = self.sample_tap.read() {
            if let Some(tap) = guard.as_ref() {
                tap.on_pcm_chunk(&self.resampled_buf, sr);
            }
        }
    }

    fn notify_tap_silence(&self) {
        if let Ok(guard) = self.sample_tap.read() {
            if let Some(tap) = guard.as_ref() {
                tap.on_silence();
            }
        }
    }

    fn set_status(&self, status: PlaybackStatus) {
        self.status_code
            .store(status_to_u8(status), Ordering::Release);
    }

    fn emit_event(&self, event: AudioEngineEvent) {
        if let Some(tx) = &self.event_tx {
            let _ = tx.send(event);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::decoder::test_helpers::generate_wav_bytes;
    use std::f32::consts::PI;
    use std::io::Cursor;
    use std::sync::atomic::{AtomicBool, AtomicUsize};

    struct CountingTap {
        samples_seen: AtomicUsize,
        non_zero_seen: AtomicBool,
        last_sample_rate: AtomicU32,
    }

    impl CountingTap {
        fn new() -> Self {
            Self {
                samples_seen: AtomicUsize::new(0),
                non_zero_seen: AtomicBool::new(false),
                last_sample_rate: AtomicU32::new(0),
            }
        }
    }

    impl AudioSampleTap for CountingTap {
        fn on_pcm_chunk(&self, interleaved_stereo: &[f32], sample_rate: u32) {
            self.samples_seen
                .fetch_add(interleaved_stereo.len(), Ordering::Relaxed);
            self.last_sample_rate.store(sample_rate, Ordering::Relaxed);
            if interleaved_stereo.iter().any(|s| s.abs() > 0.01) {
                self.non_zero_seen.store(true, Ordering::Relaxed);
            }
        }

        fn on_silence(&self) {}
    }

    #[test]
    fn headless_pipeline_decodes_resamples_taps_and_emits_track_ended() {
        let cancel = CancellationToken::new();
        let (evt_tx, evt_rx) = mpsc::channel();
        let engine = AudioEngine::new_headless(48_000, cancel.clone(), Some(evt_tx))
            .expect("create headless audio engine");

        let tap = Arc::new(CountingTap::new());
        engine
            .set_sample_tap(Some(tap.clone()))
            .expect("attach sample tap");

        // 0.4s 44.1kHz WAV played on 48kHz target output
        let wav = generate_wav_bytes(44_100, 0.4, 440.0);
        engine
            .load_encoded(Box::new(Cursor::new(wav)), Some("wav".into()), None, true)
            .expect("load wav");

        engine.set_volume(65);
        engine.set_muted(false);
        assert_eq!(engine.snapshot().volume_pct, 65);
        assert_eq!(engine.snapshot().output_sample_rate, 48_000);

        // Wait for TrackEnded event
        let event = evt_rx
            .recv_timeout(Duration::from_secs(3))
            .expect("expected TrackEnded event");
        assert!(matches!(event, AudioEngineEvent::TrackEnded));

        assert!(tap.samples_seen.load(Ordering::Relaxed) > 20_000);
        assert!(tap.non_zero_seen.load(Ordering::Relaxed));
        assert_eq!(tap.last_sample_rate.load(Ordering::Relaxed), 48_000);

        cancel.cancel();
    }

    #[test]
    fn headless_pipeline_handles_raw_pcm_stream_and_resampling() {
        let cancel = CancellationToken::new();
        let (evt_tx, evt_rx) = mpsc::channel();
        let engine = AudioEngine::new_headless(48_000, cancel.clone(), Some(evt_tx))
            .expect("create headless audio engine");

        let tap = Arc::new(CountingTap::new());
        engine
            .set_sample_tap(Some(tap.clone()))
            .expect("attach tap");

        let (pcm_tx, pcm_rx) = mpsc::channel();
        engine
            .load_raw_pcm(pcm_rx, 44_100, 2, Some(250), true)
            .expect("load raw pcm");

        // Feed ~0.25s of 44.1kHz stereo sine chunks (simulating Spotify librespot)
        for chunk_idx in 0..10 {
            let mut chunk = Vec::with_capacity(1102 * 2);
            for i in 0..1102 {
                let sample_idx = chunk_idx * 1102 + i;
                let s = (2.0 * PI * 440.0 * (sample_idx as f32 / 44_100.0)).sin() * 0.6;
                chunk.push(s);
                chunk.push(s);
            }
            pcm_tx.send(chunk).expect("send pcm chunk");
        }
        drop(pcm_tx); // signal EOS

        let event = evt_rx
            .recv_timeout(Duration::from_secs(3))
            .expect("expected TrackEnded for raw pcm");
        assert!(matches!(event, AudioEngineEvent::TrackEnded));
        assert!(tap.non_zero_seen.load(Ordering::Relaxed));
        assert_eq!(tap.last_sample_rate.load(Ordering::Relaxed), 48_000);

        cancel.cancel();
    }
}
