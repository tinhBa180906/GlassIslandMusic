//! Spotify Hybrid Provider (`FR-C05`):
//! - `AccountTier::Premium`: streams raw stereo 44.1kHz PCM via `SpotifyPremiumStreamer` (`librespot`)
//!   directly into `AudioEngine::load_raw_pcm` (with graceful fallback to `CrossMatcher`).
//! - `AccountTier::Free` (or Guest/fallback): preserves Spotify metadata & playlists while
//!   transparently resolving playable audio via `CrossMatcher` -> YouTube Music.

use std::sync::Arc;

use async_trait::async_trait;
use tracing::{debug, warn};

use crate::core::{AccountTier, CoreError, ProviderKind, UnifiedPlaylist, UnifiedTrack};
use crate::providers::account_service::AccountService;
use crate::providers::cross_match::CrossMatcher;
use crate::providers::spotify_api::SpotifyApiClient;
use crate::providers::spotify_librespot::SpotifyPremiumStreamer;
use crate::providers::traits::{
    MusicProvider, ProviderHealth, ResolvedPlaybackAudio, ResolvedStream,
};
use crate::storage::repositories::accounts::AccountsRepository;
use crate::storage::repositories::tracks::TracksRepository;
use crate::storage::Database;

pub struct SpotifyHybridProvider {
    db: Arc<Database>,
    accounts: Arc<AccountService>,
    api: Arc<SpotifyApiClient>,
    cross_matcher: Arc<CrossMatcher>,
    premium_streamer: Arc<dyn SpotifyPremiumStreamer>,
}

impl SpotifyHybridProvider {
    pub fn new(
        db: Arc<Database>,
        accounts: Arc<AccountService>,
        api: Arc<SpotifyApiClient>,
        cross_matcher: Arc<CrossMatcher>,
        premium_streamer: Arc<dyn SpotifyPremiumStreamer>,
    ) -> Self {
        Self {
            db,
            accounts,
            api,
            cross_matcher,
            premium_streamer,
        }
    }

    async fn current_account_tier(&self) -> Option<AccountTier> {
        let db = Arc::clone(&self.db);
        tokio::task::spawn_blocking(move || {
            AccountsRepository::new(&db)
                .get_by_provider(ProviderKind::Sp)
                .ok()
                .flatten()
                .map(|acc| acc.account_tier)
        })
        .await
        .ok()
        .flatten()
    }

    /// Hybrid resolution: Premium -> `SpotifyPremiumStreamer` (RawPcm), Free/fallback -> `CrossMatcher` -> YTM.
    pub async fn resolve_spotify_audio(
        &self,
        track: &UnifiedTrack,
    ) -> Result<ResolvedPlaybackAudio, CoreError> {
        let tier = self.current_account_tier().await;

        if tier == Some(AccountTier::Premium) {
            match self.accounts.get_valid_spotify_access_token().await {
                Ok(token) => {
                    match self
                        .premium_streamer
                        .open_track_pcm(&track.provider_track_id, &token, Some(track.duration_ms))
                        .await
                    {
                        Ok(pcm_input) => {
                            debug!(
                                track = %track.title,
                                "Resolved Spotify Premium stream via native PCM bridge"
                            );
                            return Ok(ResolvedPlaybackAudio::RawPcm {
                                input: pcm_input,
                                active_audio_source: ProviderKind::Sp,
                                is_cross_matched: false,
                            });
                        }
                        Err(err) => {
                            warn!(
                                track = %track.title,
                                error = %err,
                                "Spotify Premium PCM streamer unavailable; degrading to CrossMatcher"
                            );
                        }
                    }
                }
                Err(err) => {
                    warn!(
                        error = %err,
                        "Spotify access token unavailable for Premium stream; degrading to CrossMatcher"
                    );
                }
            }
        }

        // Spotify Free tier (or graceful Premium fallback): CrossMatcher -> YouTube Music
        let outcome = self.cross_matcher.resolve_target_track(track).await?;
        let target_provider = self.cross_matcher.target_provider();
        let stream = target_provider
            .resolve_stream(&outcome.target_track.provider_track_id)
            .await?;

        Ok(ResolvedPlaybackAudio::Encoded {
            stream,
            active_audio_source: target_provider.provider_id(),
            is_cross_matched: true,
        })
    }
}

#[async_trait]
impl MusicProvider for SpotifyHybridProvider {
    fn provider_id(&self) -> ProviderKind {
        ProviderKind::Sp
    }

    async fn search(&self, query: &str, limit: usize) -> Result<Vec<UnifiedTrack>, CoreError> {
        if self.current_account_tier().await.is_none() {
            return Err(CoreError::Provider(
                "Spotify account not connected".to_owned(),
            ));
        }
        self.api.search_tracks(query, limit).await
    }

    async fn resolve_stream(&self, provider_track_id: &str) -> Result<ResolvedStream, CoreError> {
        let db = Arc::clone(&self.db);
        let pid = provider_track_id.to_owned();
        let maybe_track = tokio::task::spawn_blocking(move || {
            TracksRepository::new(&db).get_by_provider_track_id(ProviderKind::Sp, &pid)
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))??;

        let track = maybe_track.ok_or_else(|| {
            CoreError::NotFound(format!(
                "Spotify track '{provider_track_id}' not found in cache"
            ))
        })?;
        let outcome = self.cross_matcher.resolve_target_track(&track).await?;
        self.cross_matcher
            .target_provider()
            .resolve_stream(&outcome.target_track.provider_track_id)
            .await
    }

    async fn resolve_playback_audio(
        &self,
        track: &UnifiedTrack,
    ) -> Result<ResolvedPlaybackAudio, CoreError> {
        self.resolve_spotify_audio(track).await
    }

    async fn get_user_playlists(&self) -> Result<Vec<UnifiedPlaylist>, CoreError> {
        self.accounts
            .get_playlists(false, Some(ProviderKind::Sp))
            .await
    }

    async fn health_check(&self) -> ProviderHealth {
        match self.current_account_tier().await {
            Some(tier) => ProviderHealth {
                provider: ProviderKind::Sp,
                healthy: true,
                detail: format!("Connected ({tier:?})"),
            },
            None => ProviderHealth {
                provider: ProviderKind::Sp,
                healthy: false,
                detail: "Not connected".to_owned(),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc;

    use reqwest::Client;
    use tokio_util::sync::CancellationToken;

    use super::*;
    use crate::audio::{AudioEngine, AudioSampleTap, AudioSourceInput, FftAnalyzer};
    use crate::core::RedactedSecret;
    use crate::providers::{
        AccountEndpoints, StoredOAuthTokens, StreamResolverKind, StreamTransport,
        SPOTIFY_PCM_CHANNELS, SPOTIFY_PCM_SAMPLE_RATE,
    };
    use crate::storage::repositories::accounts::UpsertAccountInput;
    use crate::storage::{InMemoryVault, SecretVault, VaultKey};

    struct MockPcmStreamer {
        calls: Arc<AtomicUsize>,
    }

    #[async_trait]
    impl SpotifyPremiumStreamer for MockPcmStreamer {
        async fn open_track_pcm(
            &self,
            _spotify_track_id: &str,
            _access_token: &RedactedSecret,
            duration_ms: Option<u64>,
        ) -> Result<AudioSourceInput, CoreError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let (tx, rx) = mpsc::channel();
            // Generate ~200ms of 440Hz stereo sine wave at 44,100 Hz
            let frames = (SPOTIFY_PCM_SAMPLE_RATE as usize) / 5;
            let mut chunk = Vec::with_capacity(frames * 2);
            for i in 0..frames {
                let t = (i as f32) / (SPOTIFY_PCM_SAMPLE_RATE as f32);
                let sample = (2.0 * std::f32::consts::PI * 440.0 * t).sin() * 0.5;
                chunk.push(sample);
                chunk.push(sample);
            }
            let _ = tx.send(chunk);
            drop(tx);
            Ok(AudioSourceInput::RawPcm {
                receiver: rx,
                sample_rate: SPOTIFY_PCM_SAMPLE_RATE,
                channels: SPOTIFY_PCM_CHANNELS,
                duration_ms,
            })
        }
    }

    struct MockYtmProvider {
        stream_url: String,
    }

    #[async_trait]
    impl MusicProvider for MockYtmProvider {
        fn provider_id(&self) -> ProviderKind {
            ProviderKind::Ytm
        }

        async fn search(
            &self,
            _query: &str,
            _limit: usize,
        ) -> Result<Vec<UnifiedTrack>, CoreError> {
            Ok(vec![UnifiedTrack {
                track_id: "ytm:matched1".to_owned(),
                provider: ProviderKind::Ytm,
                provider_track_id: "matched1".to_owned(),
                title: "Midnight City (Official Audio)".to_owned(),
                artist: "M83".to_owned(),
                album: None,
                duration_ms: 243_000,
                artwork_url: None,
                isrc_code: Some("FR9W11100456".to_owned()),
                is_preview: false,
                is_liked: false,
            }])
        }

        async fn resolve_stream(&self, _id: &str) -> Result<ResolvedStream, CoreError> {
            Ok(ResolvedStream {
                url: self.stream_url.clone(),
                hint_ext: Some("wav".to_owned()),
                headers: Vec::new(),
                duration_ms: Some(243_000),
                is_preview_only: false,
                transport: StreamTransport::Progressive,
                resolved_via: StreamResolverKind::Native,
            })
        }

        async fn get_user_playlists(&self) -> Result<Vec<UnifiedPlaylist>, CoreError> {
            Ok(Vec::new())
        }

        async fn health_check(&self) -> ProviderHealth {
            ProviderHealth {
                provider: ProviderKind::Ytm,
                healthy: true,
                detail: "ok".into(),
            }
        }
    }

    fn seed_spotify_account(db: &Database, vault: &dyn SecretVault, tier: AccountTier) {
        let valid = StoredOAuthTokens {
            access_token: "sp_tok_live".to_owned(),
            refresh_token: None,
            expires_at_epoch_secs: 4_000_000_000,
            token_type: "Bearer".to_owned(),
            scope: None,
        };
        vault
            .set_provider_secret(ProviderKind::Sp, &valid.to_redacted_json().expect("json"))
            .expect("store token");

        AccountsRepository::new(db)
            .upsert(&UpsertAccountInput {
                provider: ProviderKind::Sp,
                external_user_id: "sp_u1".to_owned(),
                display_name: "Tester".to_owned(),
                avatar_url: None,
                account_tier: tier,
                credential_ref: VaultKey::SpotifyOAuthTokens.as_str().to_owned(),
            })
            .expect("upsert sp account");
    }

    #[tokio::test]
    async fn spotify_hybrid_dispatches_premium_pcm_with_fft_and_free_cross_match() {
        let db = Arc::new(Database::open_in_memory().expect("db"));
        let vault: Arc<dyn SecretVault> = Arc::new(InMemoryVault::new());
        let accounts = Arc::new(AccountService::with_endpoints(
            Arc::clone(&db),
            Arc::clone(&vault),
            Client::new(),
            AccountEndpoints::default(),
            CancellationToken::new(),
        ));
        let api = Arc::new(SpotifyApiClient::new(Client::new(), Arc::clone(&accounts)));
        let ytm = Arc::new(MockYtmProvider {
            stream_url: "http://127.0.0.1:9999/mock.wav".to_owned(),
        });
        let matcher = Arc::new(CrossMatcher::new(Arc::clone(&db), ytm));
        let pcm_calls = Arc::new(AtomicUsize::new(0));
        let streamer = Arc::new(MockPcmStreamer {
            calls: Arc::clone(&pcm_calls),
        });

        let provider =
            SpotifyHybridProvider::new(Arc::clone(&db), accounts, api, matcher, streamer);

        let sp_track = UnifiedTrack {
            track_id: "sp:m83_1".to_owned(),
            provider: ProviderKind::Sp,
            provider_track_id: "m83_1".to_owned(),
            title: "Midnight City".to_owned(),
            artist: "M83".to_owned(),
            album: Some("Hurry Up".to_owned()),
            duration_ms: 243_000,
            artwork_url: None,
            isrc_code: Some("FR9W11100456".to_owned()),
            is_preview: false,
            is_liked: false,
        };

        // Case 1: PREMIUM -> RawPcm flowing into headless AudioEngine (44.1kHz -> 48kHz + FFT!)
        seed_spotify_account(&db, vault.as_ref(), AccountTier::Premium);
        let resolved_prem = provider
            .resolve_playback_audio(&sp_track)
            .await
            .expect("resolve premium");
        assert_eq!(pcm_calls.load(Ordering::SeqCst), 1);

        match resolved_prem {
            ResolvedPlaybackAudio::RawPcm {
                input:
                    AudioSourceInput::RawPcm {
                        receiver,
                        sample_rate,
                        channels,
                        duration_ms,
                    },
                active_audio_source,
                is_cross_matched,
            } => {
                assert_eq!(active_audio_source, ProviderKind::Sp);
                assert!(!is_cross_matched);
                assert_eq!(sample_rate, 44_100);
                assert_eq!(channels, 2);

                let cancel = CancellationToken::new();
                let engine = AudioEngine::new_headless(48_000, cancel.clone(), None)
                    .expect("headless engine");
                let fft = Arc::new(FftAnalyzer::default());
                let fft_hits = Arc::new(AtomicUsize::new(0));
                let hits_clone = Arc::clone(&fft_hits);
                fft.subscribe_test_sink(move |bytes| {
                    if bytes.len() == 64 {
                        hits_clone.fetch_add(1, Ordering::SeqCst);
                    }
                });
                engine
                    .set_sample_tap(Some(Arc::clone(&fft) as Arc<dyn AudioSampleTap>))
                    .expect("attach fft");
                engine
                    .load_raw_pcm(receiver, sample_rate, channels, duration_ms, true)
                    .expect("load raw pcm");

                tokio::time::sleep(std::time::Duration::from_millis(120)).await;
                cancel.cancel();
                assert!(
                    fft_hits.load(Ordering::SeqCst) > 0,
                    "Expected live 16-band FFT packets from Spotify Premium RawPcm"
                );
            }
            _ => panic!("Expected RawPcm for Spotify Premium"),
        }

        // Case 2: FREE -> bypasses SpotifyPremiumStreamer, resolves via CrossMatcher -> YTM
        seed_spotify_account(&db, vault.as_ref(), AccountTier::Free);
        let resolved_free = provider
            .resolve_playback_audio(&sp_track)
            .await
            .expect("resolve free");
        assert_eq!(pcm_calls.load(Ordering::SeqCst), 1); // No additional PCM calls!

        match resolved_free {
            ResolvedPlaybackAudio::Encoded {
                stream,
                active_audio_source,
                is_cross_matched,
            } => {
                assert_eq!(active_audio_source, ProviderKind::Ytm);
                assert!(is_cross_matched);
                assert_eq!(stream.url, "http://127.0.0.1:9999/mock.wav");
            }
            _ => panic!("Expected Cross-Matched Encoded stream for Spotify Free"),
        }
    }
}
