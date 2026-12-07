use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use tracing::warn;

use crate::audio::AudioSourceInput;
use crate::core::{
    AppError, CoreError, ProviderKind, ProviderSearchError, SearchFilter, SearchResult,
    UnifiedPlaylist, UnifiedTrack,
};

pub const DEFAULT_SEARCH_TIMEOUT: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamTransport {
    Progressive,
    Hls,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StreamResolverKind {
    Native,
    YtDlpFallback,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedStream {
    pub url: String,
    pub hint_ext: Option<String>,
    pub headers: Vec<(String, String)>,
    pub duration_ms: Option<u64>,
    pub is_preview_only: bool,
    pub transport: StreamTransport,
    pub resolved_via: StreamResolverKind,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderHealth {
    pub provider: ProviderKind,
    pub healthy: bool,
    pub detail: String,
}

/// Unified audio payload returned by a `MusicProvider` for playback (`Encoded` HTTP/HLS or `RawPcm`).
pub enum ResolvedPlaybackAudio {
    Encoded {
        stream: ResolvedStream,
        active_audio_source: ProviderKind,
        is_cross_matched: bool,
    },
    RawPcm {
        input: AudioSourceInput,
        active_audio_source: ProviderKind,
        is_cross_matched: bool,
    },
}

/// Decoupled music platform adapter (`NFR-07`, `RSK-01`).
#[async_trait]
pub trait MusicProvider: Send + Sync {
    fn provider_id(&self) -> ProviderKind;
    async fn search(&self, query: &str, limit: usize) -> Result<Vec<UnifiedTrack>, CoreError>;
    async fn resolve_stream(&self, provider_track_id: &str) -> Result<ResolvedStream, CoreError>;
    async fn get_user_playlists(&self) -> Result<Vec<UnifiedPlaylist>, CoreError>;
    async fn health_check(&self) -> ProviderHealth;

    /// Synchronizes track like/unlike state upstream when the provider supports it.
    /// Returns `Ok(true)` if synced upstream, or `Ok(false)` if not authenticated / unsupported.
    async fn set_track_like_status(
        &self,
        _provider_track_id: &str,
        _liked: bool,
    ) -> Result<bool, CoreError> {
        Ok(false)
    }

    /// Resolves playable audio (encoded stream or raw PCM) for a `UnifiedTrack`.
    /// Default implementation delegates to `resolve_stream`.
    async fn resolve_playback_audio(
        &self,
        track: &UnifiedTrack,
    ) -> Result<ResolvedPlaybackAudio, CoreError> {
        let stream = self.resolve_stream(&track.provider_track_id).await?;
        Ok(ResolvedPlaybackAudio::Encoded {
            stream,
            active_audio_source: self.provider_id(),
            is_cross_matched: false,
        })
    }
}

/// Parallel, fault-isolated registry of active music providers (`FR-C04`).
#[derive(Default)]
pub struct ProviderRegistry {
    providers: HashMap<ProviderKind, Arc<dyn MusicProvider>>,
}

impl ProviderRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&mut self, provider: Arc<dyn MusicProvider>) {
        self.providers.insert(provider.provider_id(), provider);
    }

    pub fn get(&self, kind: ProviderKind) -> Option<Arc<dyn MusicProvider>> {
        self.providers.get(&kind).cloned()
    }

    /// Fans out search queries concurrently across selected providers with per-provider timeout
    /// and strict fault isolation (a failing/timed-out provider never drops healthy results).
    pub async fn search_unified(
        &self,
        query: &str,
        filter: SearchFilter,
        limit_per_provider: usize,
        timeout: Duration,
    ) -> SearchResult {
        let trimmed = query.trim();
        if trimmed.is_empty() || limit_per_provider == 0 {
            return SearchResult {
                query: trimmed.to_owned(),
                results: Vec::new(),
                provider_errors: Vec::new(),
            };
        }

        let target_order: &[ProviderKind] = match filter {
            SearchFilter::All => &[ProviderKind::Ytm, ProviderKind::Sc, ProviderKind::Sp],
            SearchFilter::Ytm => &[ProviderKind::Ytm],
            SearchFilter::Sc => &[ProviderKind::Sc],
            SearchFilter::Sp => &[ProviderKind::Sp],
        };

        let mut handles = Vec::new();
        for &kind in target_order {
            if let Some(provider) = self.providers.get(&kind).cloned() {
                let q = trimmed.to_owned();
                let handle = tokio::spawn(async move {
                    let res = match tokio::time::timeout(
                        timeout,
                        provider.search(&q, limit_per_provider),
                    )
                    .await
                    {
                        Ok(inner) => inner,
                        Err(_) => Err(CoreError::Network(format!(
                            "{kind:?} search timed out after {}ms",
                            timeout.as_millis()
                        ))),
                    };
                    (kind, res)
                });
                handles.push((kind, handle));
            }
        }

        let mut per_provider_results: Vec<Vec<UnifiedTrack>> = Vec::new();
        let mut provider_errors: Vec<ProviderSearchError> = Vec::new();

        for (kind, handle) in handles {
            match handle.await {
                Ok((_k, Ok(tracks))) => {
                    if !tracks.is_empty() {
                        per_provider_results.push(tracks);
                    }
                }
                Ok((k, Err(err))) => {
                    warn!(provider = ?k, error = %err, "Provider search failed (fault-isolated)");
                    provider_errors.push(ProviderSearchError {
                        provider: k,
                        error: AppError::from(err),
                    });
                }
                Err(join_err) => {
                    warn!(provider = ?kind, error = %join_err, "Provider search task panicked");
                    provider_errors.push(ProviderSearchError {
                        provider: kind,
                        error: AppError::from(CoreError::Internal(
                            "Provider search task failed".to_owned(),
                        )),
                    });
                }
            }
        }

        // Interleave results round-robin when searching across multiple providers.
        let results = interleave_tracks(per_provider_results);

        SearchResult {
            query: trimmed.to_owned(),
            results,
            provider_errors,
        }
    }
}

fn interleave_tracks(buckets: Vec<Vec<UnifiedTrack>>) -> Vec<UnifiedTrack> {
    let total: usize = buckets.iter().map(Vec::len).sum();
    let mut out = Vec::with_capacity(total);
    let mut iters: Vec<_> = buckets.into_iter().map(Vec::into_iter).collect();

    loop {
        let mut pushed_any = false;
        for iter in &mut iters {
            if let Some(track) = iter.next() {
                out.push(track);
                pushed_any = true;
            }
        }
        if !pushed_any {
            break;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    struct MockOkProvider {
        kind: ProviderKind,
        prefix: &'static str,
    }

    #[async_trait]
    impl MusicProvider for MockOkProvider {
        fn provider_id(&self) -> ProviderKind {
            self.kind
        }

        async fn search(&self, query: &str, limit: usize) -> Result<Vec<UnifiedTrack>, CoreError> {
            Ok((0..limit.min(2))
                .map(|idx| UnifiedTrack {
                    track_id: format!("{}-{idx}", self.prefix),
                    provider: self.kind,
                    provider_track_id: format!("{}-{idx}", self.prefix),
                    title: format!("{query} #{idx}"),
                    artist: "Mock Artist".into(),
                    album: None,
                    duration_ms: 180_000,
                    artwork_url: None,
                    isrc_code: None,
                    is_preview: false,
                    is_liked: false,
                })
                .collect())
        }

        async fn resolve_stream(&self, _id: &str) -> Result<ResolvedStream, CoreError> {
            Err(CoreError::Provider("unused in test".into()))
        }

        async fn get_user_playlists(&self) -> Result<Vec<UnifiedPlaylist>, CoreError> {
            Ok(Vec::new())
        }

        async fn health_check(&self) -> ProviderHealth {
            ProviderHealth {
                provider: self.kind,
                healthy: true,
                detail: "ok".into(),
            }
        }
    }

    struct MockFailingProvider {
        kind: ProviderKind,
    }

    #[async_trait]
    impl MusicProvider for MockFailingProvider {
        fn provider_id(&self) -> ProviderKind {
            self.kind
        }

        async fn search(
            &self,
            _query: &str,
            _limit: usize,
        ) -> Result<Vec<UnifiedTrack>, CoreError> {
            Err(CoreError::Provider("simulated upstream 503".into()))
        }

        async fn resolve_stream(&self, _id: &str) -> Result<ResolvedStream, CoreError> {
            Err(CoreError::Provider("simulated upstream 503".into()))
        }

        async fn get_user_playlists(&self) -> Result<Vec<UnifiedPlaylist>, CoreError> {
            Ok(Vec::new())
        }

        async fn health_check(&self) -> ProviderHealth {
            ProviderHealth {
                provider: self.kind,
                healthy: false,
                detail: "503".into(),
            }
        }
    }

    #[tokio::test]
    async fn unified_search_isolates_provider_failures_and_interleaves_results() {
        let mut registry = ProviderRegistry::new();
        registry.register(Arc::new(MockOkProvider {
            kind: ProviderKind::Ytm,
            prefix: "ytm",
        }));
        registry.register(Arc::new(MockFailingProvider {
            kind: ProviderKind::Sc,
        }));
        registry.register(Arc::new(MockOkProvider {
            kind: ProviderKind::Sp,
            prefix: "sp",
        }));

        let res = registry
            .search_unified("synthwave", SearchFilter::All, 2, Duration::from_secs(2))
            .await;

        assert_eq!(res.results.len(), 4);
        assert_eq!(res.results[0].provider, ProviderKind::Ytm);
        assert_eq!(res.results[1].provider, ProviderKind::Sp);
        assert_eq!(res.results[2].provider, ProviderKind::Ytm);
        assert_eq!(res.results[3].provider, ProviderKind::Sp);
        assert_eq!(res.provider_errors.len(), 1);
        assert_eq!(res.provider_errors[0].provider, ProviderKind::Sc);

        // Filtered search hits only YTM with zero errors
        let ytm_only = registry
            .search_unified("synthwave", SearchFilter::Ytm, 2, Duration::from_secs(2))
            .await;
        assert_eq!(ytm_only.results.len(), 2);
        assert!(ytm_only.provider_errors.is_empty());
    }
}
