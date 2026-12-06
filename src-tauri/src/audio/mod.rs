//! Pure-Rust real-time audio pipeline (`symphonia`, `rubato`, `ringbuf`, `cpal`).

pub mod decoder;
pub mod output;
pub mod pipeline;
pub mod resampler;
pub mod types;

pub use pipeline::AudioEngine;
pub use types::{AudioEngineEvent, AudioSampleTap, AudioSnapshot, AudioSourceInput};
