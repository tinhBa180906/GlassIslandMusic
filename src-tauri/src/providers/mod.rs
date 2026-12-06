//! Unified `MusicProvider` trait, YouTube Music & SoundCloud Guest-Mode extractors,
//! HTTP Range / HLS streaming bridge, `yt-dlp` fallback, and dominant color extraction.

pub mod account_service;
pub mod auth_pkce;
pub mod color;
pub mod cross_match;
pub mod http_source;
pub mod lrclib;
pub mod soundcloud;
pub mod spotify;
pub mod spotify_api;
pub mod spotify_librespot;
pub mod traits;
pub mod ytdlp;
pub mod ytm;

pub use account_service::{
    compute_sapisidhash, sanitize_ytm_cookie_header, AccountEndpoints, AccountService,
    MAX_YTM_COOKIE_BYTES, SPOTIFY_CLIENT_ID_SETTING_KEY,
};
pub use auth_pkce::{
    build_spotify_authorize_url, compute_s256_challenge, generate_pkce_challenge,
    OAuthLoopbackServer, PkceChallenge, StoredOAuthTokens, DEFAULT_OAUTH_TIMEOUT,
    DEFAULT_SPOTIFY_AUTHORIZE_URL, DEFAULT_SPOTIFY_LOOPBACK_PORT,
};
pub use color::{extract_dominant_color_from_bytes, fetch_dominant_color_hex};
pub use cross_match::{
    detect_version_tags, normalize_match_text, score_candidate, CrossMatchOutcome, CrossMatcher,
    VersionFlags,
};
pub use http_source::{open_resolved_stream_source, HlsSegmentSource, HttpMediaSource};
pub use lrclib::{normalize_lyrics_query, parse_lrc, LrclibClient};
pub use soundcloud::SoundCloudProvider;
pub use spotify::SpotifyHybridProvider;
pub use spotify_api::{parse_spotify_search_response, SpotifyApiClient};
pub use spotify_librespot::{
    convert_f64_pcm_to_f32_clamped, convert_i16_pcm_to_f32, LibrespotPcmStreamer,
    SpotifyPremiumStreamer, SPOTIFY_PCM_CHANNELS, SPOTIFY_PCM_SAMPLE_RATE,
};
pub use traits::{
    MusicProvider, ProviderHealth, ProviderRegistry, ResolvedPlaybackAudio, ResolvedStream,
    StreamResolverKind, StreamTransport, DEFAULT_SEARCH_TIMEOUT,
};
pub use ytdlp::YtDlpFallback;
pub use ytm::YtmProvider;
