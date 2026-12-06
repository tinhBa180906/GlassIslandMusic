use std::sync::mpsc::Receiver;

use symphonia::core::io::MediaSource;

use crate::core::{CoreError, PlaybackStatus};

/// Input source accepted by `AudioEngine`.
pub enum AudioSourceInput {
    /// Encoded container/codec stream decoded via `symphonia` (MP3, AAC, M4A, Ogg Vorbis, WAV, FLAC).
    Encoded {
        reader: Box<dyn MediaSource>,
        hint_ext: Option<String>,
        duration_ms: Option<u64>,
    },
    /// Pre-decoded interleaved `f32` PCM stream (prepared for Spotify `librespot` in `WBS-3.4`).
    RawPcm {
        receiver: Receiver<Vec<f32>>,
        sample_rate: u32,
        channels: u16,
        duration_ms: Option<u64>,
    },
}

/// Asynchronous lifecycle notifications emitted by `AudioEngine`.
#[derive(Debug)]
pub enum AudioEngineEvent {
    TrackEnded,
    DeviceRecovered { sample_rate: u32 },
    Error(CoreError),
}

/// Non-blocking PCM tap hook executed on the decoder/resampler thread.
/// Used by `WBS-2.2` (`rustfft`) to compute 16-band spectrum frames without touching the `cpal` callback.
pub trait AudioSampleTap: Send + Sync {
    fn on_pcm_chunk(&self, interleaved_stereo: &[f32], sample_rate: u32);
    fn on_silence(&self);
}

/// Point-in-time snapshot of the audio engine state.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AudioSnapshot {
    pub status: PlaybackStatus,
    pub position_ms: u64,
    pub duration_ms: Option<u64>,
    pub volume_pct: u8,
    pub is_muted: bool,
    pub output_sample_rate: u32,
}
