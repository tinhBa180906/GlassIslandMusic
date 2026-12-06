//! PlaybackOrchestrator state machine, cross-platform queue service, and session persistence.

pub mod orchestrator;
pub mod queue_service;
pub mod session_service;

pub use orchestrator::{PlaybackEventSink, PlaybackOrchestrator, TauriPlaybackEventSink};
