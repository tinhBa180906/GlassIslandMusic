use std::time::Duration;

use tauri::State;

use crate::core::{AppResult, ProviderKind, SearchFilter, SearchResult};
use crate::AppState;

pub const DEFAULT_SEARCH_LIMIT: usize = 10;
pub const MAX_SEARCH_LIMIT: usize = 25;
pub const SEARCH_TIMEOUT_MS: u64 = 3_500;

/// Clamps an optional requested per-provider result limit to `[1, MAX_SEARCH_LIMIT]`.
pub fn clamp_search_limit(limit: Option<u32>) -> usize {
    let raw = limit.map(|v| v as usize).unwrap_or(DEFAULT_SEARCH_LIMIT);
    raw.clamp(1, MAX_SEARCH_LIMIT)
}

/// Maps the IPC `providers` filter array into the registry's `SearchFilter`.
pub fn resolve_requested_filter(providers: Option<&[ProviderKind]>) -> SearchFilter {
    match providers {
        Some([ProviderKind::Ytm]) => SearchFilter::Ytm,
        Some([ProviderKind::Sc]) => SearchFilter::Sc,
        Some([ProviderKind::Sp]) => SearchFilter::Sp,
        _ => SearchFilter::All,
    }
}

/// Parses optional inline provider prefixes (`yt:`, `ytm:`, `sc:`, `sp:`) case-insensitively.
///
/// If a recognized prefix is present at the start of the trimmed query, the prefix is stripped
/// and overrides `requested_filter`. Otherwise the trimmed query and `requested_filter` are kept.
pub fn parse_search_query_prefix(
    raw_query: &str,
    requested_filter: SearchFilter,
) -> (String, SearchFilter) {
    let trimmed = raw_query.trim();
    if trimmed.is_empty() {
        return (String::new(), requested_filter);
    }

    let prefixes: [(&str, SearchFilter); 4] = [
        ("ytm:", SearchFilter::Ytm),
        ("yt:", SearchFilter::Ytm),
        ("sc:", SearchFilter::Sc),
        ("sp:", SearchFilter::Sp),
    ];

    for (prefix, filter) in prefixes {
        if trimmed.len() >= prefix.len() && trimmed[..prefix.len()].eq_ignore_ascii_case(prefix) {
            let rest = trimmed[prefix.len()..].trim();
            return (rest.to_owned(), filter);
        }
    }

    (trimmed.to_owned(), requested_filter)
}

/// Executes a fault-isolated parallel search across active music providers (`FR-C04`).
#[tauri::command(rename_all = "snake_case")]
pub async fn search_unified(
    query: String,
    providers: Option<Vec<ProviderKind>>,
    limit_per_provider: Option<u32>,
    state: State<'_, AppState>,
) -> AppResult<SearchResult> {
    let requested_filter = resolve_requested_filter(providers.as_deref());
    let (clean_query, effective_filter) = parse_search_query_prefix(&query, requested_filter);

    if clean_query.is_empty() {
        return Ok(SearchResult {
            query: String::new(),
            results: Vec::new(),
            provider_errors: Vec::new(),
        });
    }

    let limit = clamp_search_limit(limit_per_provider);
    let result = state
        .providers
        .search_unified(
            &clean_query,
            effective_filter,
            limit,
            Duration::from_millis(SEARCH_TIMEOUT_MS),
        )
        .await;

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_inline_provider_prefixes_case_insensitively() {
        assert_eq!(
            parse_search_query_prefix("yt: lofi beats", SearchFilter::All),
            ("lofi beats".to_owned(), SearchFilter::Ytm)
        );
        assert_eq!(
            parse_search_query_prefix("  YTM:  jazz hop  ", SearchFilter::Sc),
            ("jazz hop".to_owned(), SearchFilter::Ytm)
        );
        assert_eq!(
            parse_search_query_prefix("SC:synthwave remix", SearchFilter::All),
            ("synthwave remix".to_owned(), SearchFilter::Sc)
        );
        assert_eq!(
            parse_search_query_prefix("sp: midnight city", SearchFilter::Ytm),
            ("midnight city".to_owned(), SearchFilter::Sp)
        );
        assert_eq!(
            parse_search_query_prefix("  plain query  ", SearchFilter::Sc),
            ("plain query".to_owned(), SearchFilter::Sc)
        );
        assert_eq!(
            parse_search_query_prefix("   ", SearchFilter::All),
            (String::new(), SearchFilter::All)
        );
        assert_eq!(
            parse_search_query_prefix("yt:   ", SearchFilter::All),
            (String::new(), SearchFilter::Ytm)
        );
    }

    #[test]
    fn clamps_search_limit_and_resolves_provider_filter() {
        assert_eq!(clamp_search_limit(None), DEFAULT_SEARCH_LIMIT);
        assert_eq!(clamp_search_limit(Some(0)), 1);
        assert_eq!(clamp_search_limit(Some(12)), 12);
        assert_eq!(clamp_search_limit(Some(500)), MAX_SEARCH_LIMIT);

        assert_eq!(resolve_requested_filter(None), SearchFilter::All);
        assert_eq!(resolve_requested_filter(Some(&[])), SearchFilter::All);
        assert_eq!(
            resolve_requested_filter(Some(&[ProviderKind::Ytm])),
            SearchFilter::Ytm
        );
        assert_eq!(
            resolve_requested_filter(Some(&[ProviderKind::Sc])),
            SearchFilter::Sc
        );
        assert_eq!(
            resolve_requested_filter(Some(&[ProviderKind::Sp])),
            SearchFilter::Sp
        );
        assert_eq!(
            resolve_requested_filter(Some(&[ProviderKind::Ytm, ProviderKind::Sc])),
            SearchFilter::All
        );
    }
}
