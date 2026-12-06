import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  AlertTriangle,
  Check,
  Loader2,
  Music,
  Plus,
  Search,
  X,
} from "lucide-react";
import { normalizeAppError, searchUnified } from "../../ipc";
import { usePlaybackStore, useUiStore } from "../../store";
import type {
  ProviderKind,
  ProviderSearchError,
  SearchFilter,
  UnifiedTrack,
} from "../../types";
import { formatDurationMs } from "../island/constants";
import { getProviderTheme, SourceBadge } from "../player/SourceBadge";

const SEARCH_DEBOUNCE_MS = 350;
const SEARCH_LIMIT_PER_PROVIDER = 10;

const FILTER_OPTIONS: ReadonlyArray<{ id: SearchFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "YTM", label: "YTM" },
  { id: "SC", label: "SoundCloud" },
  { id: "SP", label: "Spotify" },
];

function filterToProviders(filter: SearchFilter): ProviderKind[] | undefined {
  switch (filter) {
    case "YTM":
      return ["YTM"];
    case "SC":
      return ["SC"];
    case "SP":
      return ["SP"];
    case "ALL":
      return undefined;
  }
}

interface QuickSearchPanelProps {
  onCollapse: () => void;
  onSearchFocusChange: (focused: boolean) => void;
}

export function QuickSearchPanel({
  onCollapse,
  onSearchFocusChange,
}: QuickSearchPanelProps) {
  const playTrack = usePlaybackStore((s) => s.playTrack);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SearchFilter>("ALL");
  const [results, setResults] = useState<UnifiedTrack[]>([]);
  const [providerErrors, setProviderErrors] = useState<ProviderSearchError[]>(
    [],
  );
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [queueToast, setQueueToast] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const requestSeqRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  // Auto-focus search input on panel mount (including delayed re-focus after Win32 clears WS_EX_NOACTIVATE)
  useEffect(() => {
    onSearchFocusChange(true);
    inputRef.current?.focus();
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
    return () => {
      window.clearTimeout(focusTimer);
      onSearchFocusChange(false);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [onSearchFocusChange]);

  // Debounced race-safe search (350ms)
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      requestSeqRef.current += 1;
      setResults([]);
      setProviderErrors([]);
      setSearchError(null);
      setIsSearching(false);
      setHasSearched(false);
      setSelectedIndex(0);
      return;
    }

    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setIsSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      searchUnified({
        query: trimmed,
        providers: filterToProviders(filter),
        limit_per_provider: SEARCH_LIMIT_PER_PROVIDER,
      })
        .then((res) => {
          if (requestSeqRef.current !== seq) {
            return;
          }
          setResults(res.results);
          setProviderErrors(res.provider_errors);
          setSelectedIndex(0);
          setHasSearched(true);
          setIsSearching(false);
        })
        .catch((err: unknown) => {
          if (requestSeqRef.current !== seq) {
            return;
          }
          const appErr = normalizeAppError(err);
          setResults([]);
          setProviderErrors([]);
          setSearchError(appErr.message);
          setHasSearched(true);
          setIsSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [query, filter]);

  // Keep highlighted keyboard row scrolled into view
  useEffect(() => {
    const row = rowRefs.current[selectedIndex];
    if (row) {
      row.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex]);

  const showQueuedFeedback = useCallback((trackTitle: string) => {
    setQueueToast(`Added "${trackTitle}" to Queue`);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setQueueToast(null);
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  const handlePlayNow = useCallback(
    (track: UnifiedTrack) => {
      void playTrack(track.track_id, { track, replaceQueue: true });
      inputRef.current?.blur();
      onSearchFocusChange(false);
      onCollapse();
    },
    [onCollapse, onSearchFocusChange, playTrack],
  );

  const handleAppendQueue = useCallback(
    (track: UnifiedTrack) => {
      void playTrack(track.track_id, { track, replaceQueue: false });
      useUiStore.getState().triggerSplitActivity({
        kind: "QUEUE_ADD",
        label: "Queued",
        accentHex: "#38BDF8",
      });
      showQueuedFeedback(track.title);
    },
    [playTrack, showQueuedFeedback],
  );

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      inputRef.current?.blur();
      onSearchFocusChange(false);
      onCollapse();
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % results.length);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + results.length) % results.length);
      }
      return;
    }

    if (e.key === "Enter") {
      const active = results[selectedIndex];
      if (!active) {
        return;
      }
      e.preventDefault();
      if (e.shiftKey) {
        handleAppendQueue(active);
      } else {
        handlePlayNow(active);
      }
    }
  };

  const isSpotifySelected =
    filter === "SP" || query.trim().toLowerCase().startsWith("sp:");

  return (
    <div className="flex h-full flex-col gap-1.5 overflow-hidden">
      {/* Search Input Row */}
      <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-black/40 px-2.5 py-1.5 focus-within:border-white/35">
        {isSearching ? (
          <Loader2
            className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-300"
            aria-label="Searching"
          />
        ) : (
          <Search
            className="h-3.5 w-3.5 shrink-0 text-slate-300"
            aria-hidden="true"
          />
        )}
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onPointerDown={() => {
            onSearchFocusChange(true);
            window.setTimeout(() => inputRef.current?.focus(), 20);
          }}
          onFocus={() => onSearchFocusChange(true)}
          onKeyDown={handleKeyDown}
          placeholder="Search YTM, SoundCloud... (yt: / sc:)"
          aria-label="Unified music search"
          className="w-full bg-transparent text-xs text-white placeholder-slate-300/70 outline-none"
        />
        {query.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
            title="Clear search"
            aria-label="Clear search"
            className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Filter Pills & Inline Queue Toast */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1" role="tablist" aria-label="Provider filter">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setFilter(opt.id);
                  inputRef.current?.focus();
                }}
                className={`cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                  active
                    ? "bg-white/20 text-white"
                    : "text-slate-200/75 hover:bg-white/10 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {queueToast ? (
          <span className="inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
            <Check className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{queueToast}</span>
          </span>
        ) : (
          <span className="hidden text-[10px] text-slate-300/65 sm:inline">
            Enter: Play · Shift+Enter: Queue
          </span>
        )}
      </div>

      {/* Partial Provider Error Banner */}
      {providerErrors.length > 0 && (
        <div className="flex items-center gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/15 px-2 py-1 text-[10px] text-amber-100">
          <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />
          <span className="truncate">
            {providerErrors
              .map((pe) => `${pe.provider}: ${pe.error.message}`)
              .join(" · ")}
          </span>
        </div>
      )}

      {/* Results / Empty / Loading Body */}
      <div className="flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
        {searchError && (
          <div className="flex h-full items-center justify-center rounded-xl bg-rose-500/15 px-3 text-center text-[11px] text-rose-200">
            {searchError}
          </div>
        )}

        {!searchError && !query.trim() && (
          <div className="flex h-full flex-col items-center justify-center gap-1 rounded-xl bg-black/20 px-4 text-center">
            {isSpotifySelected ? (
              <p className="text-[11px] font-medium text-emerald-200/95">
                Connect Spotify in Settings → Accounts
              </p>
            ) : (
              <>
                <p className="text-[11px] font-medium text-white/90">
                  Instant Cross-Platform Search
                </p>
                <p className="text-[10px] text-slate-200/75">
                  Type a song or use <span className="font-mono text-white/90">yt:</span> /{" "}
                  <span className="font-mono text-white/90">sc:</span> · ↑↓ navigate · Enter play ·
                  Shift+Enter queue
                </p>
              </>
            )}
          </div>
        )}

        {!searchError && query.trim() && isSearching && results.length === 0 && (
          <div className="flex h-full items-center justify-center gap-2 rounded-xl bg-black/20 text-xs text-slate-200/80">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" />
            <span>Searching providers...</span>
          </div>
        )}

        {!searchError && query.trim() && !isSearching && hasSearched && results.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-1 rounded-xl bg-black/20 px-4 text-center">
            <p className="text-xs font-medium text-white/90">
              {isSpotifySelected
                ? "Connect Spotify in Settings → Accounts"
                : `No tracks found for "${query.trim()}"`}
            </p>
            {!isSpotifySelected && (
              <p className="text-[10px] text-slate-200/75">
                Try another keyword or switch provider filter.
              </p>
            )}
          </div>
        )}

        {results.map((track, idx) => {
          const isSelected = idx === selectedIndex;
          const theme = getProviderTheme(track.provider);
          return (
            <div
              key={`${track.provider}:${track.track_id}`}
              ref={(el) => {
                rowRefs.current[idx] = el;
              }}
              onMouseEnter={() => setSelectedIndex(idx)}
              className={`group flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs transition-colors ${
                isSelected
                  ? "bg-white/18 ring-1 ring-white/25"
                  : "hover:bg-white/10"
              }`}
            >
              <button
                type="button"
                onClick={() => handlePlayNow(track)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
              >
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/15"
                  style={{ background: theme.artGradient }}
                >
                  {track.artwork_url ? (
                    <img
                      src={track.artwork_url}
                      alt={track.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Music className="h-3.5 w-3.5 text-white/90" strokeWidth={1.8} />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate font-medium text-white/95">
                      {track.title}
                    </p>
                    {track.is_preview && (
                      <span className="shrink-0 rounded-full bg-amber-500/25 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
                        30s
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[10px] text-slate-200/80">
                    {track.artist}
                  </p>
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-1.5">
                <span className="font-mono text-[10px] text-slate-300/80">
                  {formatDurationMs(track.duration_ms)}
                </span>
                <SourceBadge provider={track.provider} variant="dot" />
                <button
                  type="button"
                  onClick={() => handleAppendQueue(track)}
                  title="Add to Queue (Shift+Enter)"
                  aria-label={`Add ${track.title} to queue`}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/20 hover:text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
