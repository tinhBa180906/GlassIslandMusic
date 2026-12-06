//! Pure-Rust real-time audio pipeline (`symphonia`, `rubato`, `ringbuf`, `cpal`, `rustfft`).

pub mod decoder;
pub mod fft;
pub mod output;
pub mod pipeline;
pub mod resampler;
pub mod types;

pub use fft::FftAnalyzer;
pub use pipeline::AudioEngine;
pub use types::{AudioEngineEvent, AudioSampleTap, AudioSnapshot, AudioSourceInput};
