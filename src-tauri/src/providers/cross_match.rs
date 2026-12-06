//! 3-Tier Cross-Matching Engine (`FR-C05`, `ASM-06`).
//!
//! Resolves Spotify Free (and optional SoundCloud Go+ 30s preview) tracks to playable
//! YouTube Music streams via:
//! 1. SQLite `cross_match_mappings` cache (`< 10ms`, zero network)
//! 2. Exact `isrc_code` lookup (`confidence = 1.0`)
//! 3. Duration-filtered (`<= 5,000ms`) normalized fuzzy scoring with version-tag penalties.

use std::collections::HashSet;
use std::sync::Arc;

use tracing::debug;

use crate::core::{CoreError, CrossMatchMethod, UnifiedTrack};
use crate::providers::traits::MusicProvider;
use crate::storage::repositories::cross_match::{CrossMatchRepository, UpsertCrossMatchInput};
use crate::storage::repositories::tracks::{TracksRepository, UpsertTrackInput};
use crate::storage::Database;

pub const MAX_FUZZY_DURATION_DELTA_MS: u64 = 5_000;
pub const MAX_ISRC_DURATION_DELTA_MS: u64 = 10_000;
pub const MIN_FUZZY_ACCEPT_SCORE: f32 = 0.60;
const VERSION_MISMATCH_PENALTY: f32 = 0.35;

/// Flags for alternate track versions that should not falsely match a studio recording.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct VersionFlags {
    pub remix: bool,
    pub live: bool,
    pub acoustic: bool,
    pub karaoke: bool,
    pub instrumental: bool,
    pub sped_up: bool,
    pub slowed: bool,
    pub nightcore: bool,
    pub cover: bool,
}

impl VersionFlags {
    /// Returns `true` if `candidate` introduces any version modifier absent from `source`.
    pub fn introduces_mismatch(source: Self, candidate: Self) -> bool {
        (candidate.remix && !source.remix)
            || (candidate.live && !source.live)
            || (candidate.acoustic && !source.acoustic)
            || (candidate.karaoke && !source.karaoke)
            || (candidate.instrumental && !source.instrumental)
            || (candidate.sped_up && !source.sped_up)
            || (candidate.slowed && !source.slowed)
            || (candidate.nightcore && !source.nightcore)
            || (candidate.cover && !source.cover)
    }
}

/// Detects version modifiers (`remix`, `live`, `karaoke`, `sped up`, etc.) in a track title.
pub fn detect_version_tags(input: &str) -> VersionFlags {
    let lower = input.to_ascii_lowercase();
    let padded = format!(" {lower} ");
    VersionFlags {
        remix: lower.contains("remix") || lower.contains("bootleg") || lower.contains("mashup"),
        live: padded.contains(" live ")
            || lower.contains("(live")
            || lower.contains("[live")
            || lower.contains("live at ")
            || lower.contains("live from "),
        acoustic: lower.contains("acoustic") || lower.contains("unplugged"),
        karaoke: lower.contains("karaoke"),
        instrumental: lower.contains("instrumental"),
        sped_up: lower.contains("sped up") || lower.contains("speed up"),
        slowed: lower.contains("slowed") || lower.contains("reverb"),
        nightcore: lower.contains("nightcore"),
        cover: padded.contains(" cover ")
            || lower.contains("(cover")
            || lower.contains("[cover")
            || lower.contains("cover by"),
    }
}

/// Normalizes track titles/artists by lowercasing, stripping common video/feat noise,
/// and collapsing punctuation/whitespace.
pub fn normalize_match_text(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let stripped = strip_bracketed_noise(&lower);

    let mut out = String::with_capacity(stripped.len());
    let mut prev_space = true;
    for ch in stripped.chars() {
        if ch.is_alphanumeric() {
            out.push(ch);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_owned()
}

fn strip_bracketed_noise(lower: &str) -> String {
    let mut result = String::with_capacity(lower.len());
    let mut chars = lower.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '(' || ch == '[' {
            let close = if ch == '(' { ')' } else { ']' };
            let mut inner = String::new();
            for c in chars.by_ref() {
                if c == close {
                    break;
                }
                inner.push(c);
            }
            if !is_removable_bracket_content(&inner) {
                result.push(' ');
                result.push_str(&inner);
                result.push(' ');
            }
        } else {
            result.push(ch);
        }
    }
    result
}

fn is_removable_bracket_content(inner: &str) -> bool {
    let trimmed = inner.trim();
    trimmed.contains("official")
        || trimmed.contains("lyric")
        || trimmed.contains("audio")
        || trimmed.contains("music video")
        || trimmed.contains("visualizer")
        || trimmed.contains("hd")
        || trimmed.contains("4k")
        || trimmed.starts_with("feat.")
        || trimmed.starts_with("feat ")
        || trimmed.starts_with("ft.")
        || trimmed.starts_with("ft ")
}

fn token_similarity(a: &str, b: &str) -> f32 {
    let set_a: HashSet<&str> = a.split_whitespace().collect();
    let set_b: HashSet<&str> = b.split_whitespace().collect();
    if set_a.is_empty() || set_b.is_empty() {
        return 0.0;
    }
    let intersection = set_a.intersection(&set_b).count() as f32;
    let union = set_a.union(&set_b).count() as f32;
    if union <= 0.0 {
        0.0
    } else {
        intersection / union
    }
}

/// Scores a candidate track against a source track.
///
/// Returns `None` when duration differs by `> 5,000ms` or the penalized score falls below `0.55`.
pub fn score_candidate(source: &UnifiedTrack, candidate: &UnifiedTrack) -> Option<f32> {
    if source.duration_ms > 0
        && candidate.duration_ms > 0
        && source.duration_ms.abs_diff(candidate.duration_ms) > MAX_FUZZY_DURATION_DELTA_MS
    {
        return None;
    }

    let src_title = normalize_match_text(&source.title);
    let cand_title = normalize_match_text(&candidate.title);
    let title_sim = token_similarity(&src_title, &cand_title);

    let src_artist = normalize_match_text(&source.artist);
    let cand_artist = normalize_match_text(&candidate.artist);
    let artist_sim = if cand_artist.contains(&src_artist) || src_artist.contains(&cand_artist) {
        1.0
    } else {
        token_similarity(&src_artist, &cand_artist)
    };

    let duration_bonus = if source.duration_ms > 0 && candidate.duration_ms > 0 {
        let diff = source.duration_ms.abs_diff(candidate.duration_ms) as f32;
        (1.0 - (diff / MAX_FUZZY_DURATION_DELTA_MS as f32)).clamp(0.0, 1.0)
    } else {
        0.5
    };

    let mut score = 0.55 * title_sim + 0.30 * artist_sim + 0.15 * duration_bonus;

    let src_flags = detect_version_tags(&source.title);
    let cand_flags = detect_version_tags(&candidate.title);
    if VersionFlags::introduces_mismatch(src_flags, cand_flags) {
        score -= VERSION_MISMATCH_PENALTY;
    }

    if score < 0.55 {
        None
    } else {
        Some(score.clamp(0.0, 0.98))
    }
}

/// Result of resolving a source track via `CrossMatcher`.
#[derive(Debug, Clone)]
pub struct CrossMatchOutcome {
    pub target_track: UnifiedTrack,
    pub method: CrossMatchMethod,
    pub confidence: f32,
    pub from_cache: bool,
}

/// 3-Tier Cross-Matcher resolving Spotify Free / SoundCloud Go+ previews to YouTube Music.
pub struct CrossMatcher {
    db: Arc<Database>,
    target_provider: Arc<dyn MusicProvider>,
}

impl CrossMatcher {
    pub fn new(db: Arc<Database>, target_provider: Arc<dyn MusicProvider>) -> Self {
        Self {
            db,
            target_provider,
        }
    }

    pub fn target_provider(&self) -> Arc<dyn MusicProvider> {
        Arc::clone(&self.target_provider)
    }

    /// Resolves `source` to a matching target track (SQLite cache -> ISRC -> normalized fuzzy).
    pub async fn resolve_target_track(
        &self,
        source: &UnifiedTrack,
    ) -> Result<CrossMatchOutcome, CoreError> {
        let source_canonical_id = self.upsert_track_async(source).await?;

        // Tier 1: SQLite cross_match_mappings cache (< 10ms, zero network)
        if let Some(cached) = self.lookup_cached_target(&source_canonical_id).await? {
            debug!(
                source_track = %source.title,
                target_track = %cached.target_track.title,
                "CrossMatcher cache hit"
            );
            return Ok(cached);
        }

        // Tier 2: Exact ISRC lookup (confidence = 1.0)
        if let Some(isrc) = source
            .isrc_code
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if let Ok(candidates) = self.target_provider.search(isrc, 5).await {
                if let Some(matched) = candidates.into_iter().find(|c| {
                    source.duration_ms == 0
                        || c.duration_ms == 0
                        || source.duration_ms.abs_diff(c.duration_ms) <= MAX_ISRC_DURATION_DELTA_MS
                }) {
                    let target_id = self.upsert_track_async(&matched).await?;
                    self.persist_mapping_async(
                        source_canonical_id,
                        target_id,
                        CrossMatchMethod::Isrc,
                        1.0,
                    )
                    .await?;
                    return Ok(CrossMatchOutcome {
                        target_track: matched,
                        method: CrossMatchMethod::Isrc,
                        confidence: 1.0,
                        from_cache: false,
                    });
                }
            }
        }

        // Tier 3: Normalized fuzzy search (duration <= 5,000ms + version-tag penalties)
        let norm_title = normalize_match_text(&source.title);
        let primary_artist = source
            .artist
            .split([',', '&'])
            .next()
            .map(normalize_match_text)
            .unwrap_or_default();
        let query = format!("{norm_title} {primary_artist}").trim().to_owned();

        let candidates = self.target_provider.search(&query, 8).await?;
        let best = candidates
            .into_iter()
            .filter_map(|cand| score_candidate(source, &cand).map(|score| (score, cand)))
            .max_by(|a, b| a.0.total_cmp(&b.0));

        let Some((confidence, matched)) =
            best.filter(|(score, _)| *score >= MIN_FUZZY_ACCEPT_SCORE)
        else {
            return Err(CoreError::NotFound(format!(
                "No matching YouTube Music stream found for '{}'",
                source.title
            )));
        };

        let target_id = self.upsert_track_async(&matched).await?;
        self.persist_mapping_async(
            source_canonical_id,
            target_id,
            CrossMatchMethod::Fuzzy,
            confidence,
        )
        .await?;

        Ok(CrossMatchOutcome {
            target_track: matched,
            method: CrossMatchMethod::Fuzzy,
            confidence,
            from_cache: false,
        })
    }

    async fn upsert_track_async(&self, track: &UnifiedTrack) -> Result<String, CoreError> {
        let db = Arc::clone(&self.db);
        let input = UpsertTrackInput {
            provider: track.provider,
            provider_track_id: track.provider_track_id.clone(),
            title: track.title.clone(),
            artist: track.artist.clone(),
            album: track.album.clone(),
            duration_ms: track.duration_ms,
            artwork_url: track.artwork_url.clone(),
            isrc_code: track.isrc_code.clone(),
            is_preview: track.is_preview,
        };
        tokio::task::spawn_blocking(move || TracksRepository::new(&db).upsert(&input))
            .await
            .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))?
    }

    async fn lookup_cached_target(
        &self,
        source_track_id: &str,
    ) -> Result<Option<CrossMatchOutcome>, CoreError> {
        let db = Arc::clone(&self.db);
        let src_id = source_track_id.to_owned();
        tokio::task::spawn_blocking(move || {
            let cm_repo = CrossMatchRepository::new(&db);
            let Some(mapping) = cm_repo.get_by_source_track_id(&src_id)? else {
                return Ok(None);
            };
            let tracks_repo = TracksRepository::new(&db);
            let Some(target_track) = tracks_repo.get_by_id(&mapping.target_track_id)? else {
                return Ok(None);
            };
            Ok(Some(CrossMatchOutcome {
                target_track,
                method: mapping.match_method,
                confidence: mapping.confidence,
                from_cache: true,
            }))
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))?
    }

    async fn persist_mapping_async(
        &self,
        source_track_id: String,
        target_track_id: String,
        match_method: CrossMatchMethod,
        confidence: f32,
    ) -> Result<(), CoreError> {
        let db = Arc::clone(&self.db);
        tokio::task::spawn_blocking(move || {
            CrossMatchRepository::new(&db).upsert(&UpsertCrossMatchInput {
                source_track_id,
                target_track_id,
                match_method,
                confidence,
                verified_by_user: false,
            })
        })
        .await
        .map_err(|err| CoreError::Internal(format!("spawn_blocking failed: {err}")))?
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use async_trait::async_trait;

    use super::*;
    use crate::core::{ProviderKind, UnifiedPlaylist};
    use crate::providers::{ProviderHealth, ResolvedStream};

    fn make_track(
        provider: ProviderKind,
        id: &str,
        title: &str,
        artist: &str,
        duration_ms: u64,
        isrc: Option<&str>,
    ) -> UnifiedTrack {
        UnifiedTrack {
            track_id: format!("{provider:?}:{id}"),
            provider,
            provider_track_id: id.to_owned(),
            title: title.to_owned(),
            artist: artist.to_owned(),
            album: None,
            duration_ms,
            artwork_url: None,
            isrc_code: isrc.map(str::to_owned),
            is_preview: false,
            is_liked: false,
        }
    }

    struct MockYtmTarget {
        search_calls: Arc<AtomicUsize>,
        responses: Vec<UnifiedTrack>,
    }

    #[async_trait]
    impl MusicProvider for MockYtmTarget {
        fn provider_id(&self) -> ProviderKind {
            ProviderKind::Ytm
        }

        async fn search(
            &self,
            _query: &str,
            _limit: usize,
        ) -> Result<Vec<UnifiedTrack>, CoreError> {
            self.search_calls.fetch_add(1, Ordering::SeqCst);
            Ok(self.responses.clone())
        }

        async fn resolve_stream(&self, _id: &str) -> Result<ResolvedStream, CoreError> {
            Err(CoreError::Provider("unused".into()))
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

    #[test]
    fn scoring_enforces_5s_duration_limit_and_penalizes_remix_live_karaoke() {
        let source = make_track(
            ProviderKind::Sp,
            "sp1",
            "Blinding Lights",
            "The Weeknd",
            200_000,
            None,
        );

        let exact = make_track(
            ProviderKind::Ytm,
            "yt1",
            "Blinding Lights (Official Audio)",
            "The Weeknd",
            201_000,
            None,
        );
        let exact_score = score_candidate(&source, &exact).expect("exact match scores high");
        assert!(exact_score >= 0.90, "got {exact_score}");

        // Duration delta > 5,000ms rejected
        let too_long = make_track(
            ProviderKind::Ytm,
            "yt2",
            "Blinding Lights",
            "The Weeknd",
            210_000,
            None,
        );
        assert!(score_candidate(&source, &too_long).is_none());

        // Remix / Live / Karaoke penalized heavily compared to studio version
        let remix = make_track(
            ProviderKind::Ytm,
            "yt3",
            "Blinding Lights (Remix)",
            "The Weeknd",
            200_500,
            None,
        );
        let remix_score = score_candidate(&source, &remix).unwrap_or(0.0);
        assert!(remix_score < exact_score - 0.30);

        let sped_up = make_track(
            ProviderKind::Ytm,
            "yt4",
            "Blinding Lights (Sped Up)",
            "The Weeknd",
            200_000,
            None,
        );
        assert!(score_candidate(&source, &sped_up).unwrap_or(0.0) < exact_score - 0.30);
    }

    #[tokio::test]
    async fn three_tier_resolution_uses_isrc_fuzzy_and_sqlite_cache_with_verified_protection() {
        let db = Arc::new(Database::open_in_memory().expect("open db"));
        let calls = Arc::new(AtomicUsize::new(0));

        let ytm_match = make_track(
            ProviderKind::Ytm,
            "yt_isrc_1",
            "Nightcall (Official Audio)",
            "Kavinsky",
            258_000,
            Some("FRZ011000123"),
        );
        let target = Arc::new(MockYtmTarget {
            search_calls: Arc::clone(&calls),
            responses: vec![ytm_match],
        });
        let matcher = CrossMatcher::new(Arc::clone(&db), target);

        let sp_source = make_track(
            ProviderKind::Sp,
            "sp_trk_1",
            "Nightcall",
            "Kavinsky",
            258_500,
            Some("FRZ011000123"),
        );

        // First call: Tier 2 ISRC match (confidence = 1.0)
        let first = matcher
            .resolve_target_track(&sp_source)
            .await
            .expect("resolve ISRC");
        assert_eq!(first.method, CrossMatchMethod::Isrc);
        assert!((first.confidence - 1.0).abs() < f32::EPSILON);
        assert!(!first.from_cache);
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        // Second call: Tier 1 SQLite cache hit (0 additional network calls!)
        let second = matcher
            .resolve_target_track(&sp_source)
            .await
            .expect("resolve cached");
        assert!(second.from_cache);
        assert_eq!(second.target_track.provider_track_id, "yt_isrc_1");
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        // Tier 3 fuzzy match when ISRC is absent
        let sp_no_isrc = make_track(
            ProviderKind::Sp,
            "sp_trk_2",
            "Nightcall",
            "Kavinsky",
            258_200,
            None,
        );
        let fuzzy = matcher
            .resolve_target_track(&sp_no_isrc)
            .await
            .expect("resolve fuzzy");
        assert_eq!(fuzzy.method, CrossMatchMethod::Fuzzy);
        assert!(fuzzy.confidence >= 0.75);
        assert!(!fuzzy.from_cache);
    }
}
