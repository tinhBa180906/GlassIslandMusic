//! Unified `MusicProvider` trait, YouTube Music & SoundCloud Guest-Mode extractors,
//! HTTP Range / HLS streaming bridge, `yt-dlp` fallback, and dominant color extraction.

pub mod color;
pub mod http_source;
pub mod soundcloud;
pub mod traits;
pub mod ytdlp;
pub mod ytm;

pub use color::{extract_dominant_color_from_bytes, fetch_dominant_color_hex};
pub use http_source::{open_resolved_stream_source, HlsSegmentSource, HttpMediaSource};
pub use soundcloud::SoundCloudProvider;
pub use traits::{
    MusicProvider, ProviderHealth, ProviderRegistry, ResolvedStream, StreamResolverKind,
    StreamTransport, DEFAULT_SEARCH_TIMEOUT,
};
pub use ytdlp::YtDlpFallback;
pub use ytm::YtmProvider;
