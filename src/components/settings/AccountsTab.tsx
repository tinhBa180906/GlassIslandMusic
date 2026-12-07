import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Heart,
  Link2,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useSettingsStore } from "../../store";
import type { ProviderAccount, ProviderKind } from "../../types";
import { formatDurationMs } from "../island/constants";
import { SourceBadge } from "../player/SourceBadge";

const SPOTIFY_REDIRECT_URI = "http://127.0.0.1:43821/callback";

export function AccountsTab() {
  const settings = useSettingsStore((s) => s.settings);
  const accounts = useSettingsStore((s) => s.accounts);
  const playlists = useSettingsStore((s) => s.playlists);
  const playlistTracks = useSettingsStore((s) => s.playlistTracks);
  const busyAction = useSettingsStore((s) => s.busyAction);
  const connectAccount = useSettingsStore((s) => s.connectAccount);
  const loginYtmWithWindow = useSettingsStore((s) => s.loginYtmWithWindow);
  const disconnectAccount = useSettingsStore((s) => s.disconnectAccount);
  const syncPlaylists = useSettingsStore((s) => s.syncPlaylists);
  const loadPlaylistTracks = useSettingsStore((s) => s.loadPlaylistTracks);
  const startPlaylist = useSettingsStore((s) => s.startPlaylist);

  const [spotifyClientId, setSpotifyClientId] = useState(
    settings["spotify_custom_client_id"] ?? "",
  );
  const [ytmCookie, setYtmCookie] = useState("");
  const [scProfile, setScProfile] = useState("");
  const [copiedUri, setCopiedUri] = useState(false);
  const [expandedPlaylistId, setExpandedPlaylistId] = useState<string | null>(
    null,
  );

  const findAccount = (provider: ProviderKind): ProviderAccount | undefined =>
    accounts.find((a) => a.provider === provider);

  const spAcc = findAccount("SP");
  const ytmAcc = findAccount("YTM");
  const scAcc = findAccount("SC");

  const handleCopyRedirect = () => {
    void navigator.clipboard?.writeText(SPOTIFY_REDIRECT_URI);
    setCopiedUri(true);
    window.setTimeout(() => setCopiedUri(false), 1800);
  };

  const togglePlaylistExpand = (playlistId: string) => {
    if (expandedPlaylistId === playlistId) {
      setExpandedPlaylistId(null);
      return;
    }
    setExpandedPlaylistId(playlistId);
    void loadPlaylistTracks(playlistId);
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-base font-semibold text-white">
          Connected Platforms
        </h2>
        <p className="mt-0.5 text-xs text-slate-300">
          Connect accounts independently. Tokens and cookies are encrypted in
          Windows Credential Manager (DPAPI).
        </p>
      </div>

      {/* Spotify Card */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <SourceBadge provider="SP" variant="pill" />
            <div>
              <p className="text-sm font-medium text-white">
                {spAcc ? spAcc.display_name : "Spotify"}
              </p>
              <p className="text-[11px] text-slate-300">
                {spAcc
                  ? `Connected · ${spAcc.account_tier} tier`
                  : "OAuth 2.0 PKCE via system browser (BYOK Client ID)"}
              </p>
            </div>
          </div>

          {spAcc && (
            <div className="flex items-center gap-1.5">
              <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                {spAcc.account_tier}
              </span>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void syncPlaylists("SP")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-100 hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                Sync
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void disconnectAccount("SP")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                Disconnect
              </button>
            </div>
          )}
        </div>

        {!spAcc && (
          <div className="mt-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1.5 text-[11px]">
              <span className="truncate text-slate-300">
                Redirect URI:{" "}
                <code className="font-mono text-sky-300">
                  {SPOTIFY_REDIRECT_URI}
                </code>
              </span>
              <button
                type="button"
                onClick={handleCopyRedirect}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-100 hover:bg-slate-700"
              >
                {copiedUri ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-300" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={spotifyClientId}
                onChange={(e) => setSpotifyClientId(e.target.value)}
                placeholder="Spotify App Client ID (BYOK)"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-400 outline-none focus:border-emerald-400"
              />
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void connectAccount({
                    provider: "SP",
                    custom_client_id: spotifyClientId.trim() || undefined,
                  })
                }
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                <Link2 className="h-3.5 w-3.5" />
                {busyAction === "connect:SP"
                  ? "Waiting for Browser..."
                  : "Connect Spotify"}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* YouTube Music Card */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <SourceBadge provider="YTM" variant="pill" />
            <div>
              <p className="text-sm font-medium text-white">
                {ytmAcc ? ytmAcc.display_name : "YouTube Music"}
              </p>
              <p className="text-[11px] text-slate-300">
                {ytmAcc
                  ? "Connected · Auth-only cookie encrypted in DPAPI"
                  : "Trimmed to auth-only cookies (<= 1,000B) & encrypted in Windows DPAPI"}
              </p>
            </div>
          </div>

          {ytmAcc && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void syncPlaylists("YTM")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-100 hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                Sync
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void disconnectAccount("YTM")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                Disconnect
              </button>
            </div>
          )}
        </div>

        {!ytmAcc && (
          <div className="mt-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-300">
                Sign in directly in a secure window to sync your Liked Music and
                playlists automatically.
              </p>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void loginYtmWithWindow()}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
              >
                <Link2 className="h-3.5 w-3.5" />
                {busyAction === "connect:YTM"
                  ? "Waiting for Sign-In..."
                  : "Sign in with YouTube Music"}
              </button>
            </div>

            <details className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
              <summary className="cursor-pointer text-[11px] font-medium text-slate-400 hover:text-slate-200">
                Advanced: Paste cookie manually
              </summary>
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="password"
                  value={ytmCookie}
                  onChange={(e) => setYtmCookie(e.target.value)}
                  placeholder="Paste YouTube Music Cookie header (SAPISID=...)"
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-400 outline-none focus:border-rose-400"
                />
                <button
                  type="button"
                  disabled={busyAction !== null || !ytmCookie.trim()}
                  onClick={() => {
                    void connectAccount({
                      provider: "YTM",
                      session_cookie: ytmCookie,
                    });
                    setYtmCookie("");
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  Connect Cookie
                </button>
              </div>
            </details>
          </div>
        )}
      </section>

      {/* SoundCloud Card */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <SourceBadge provider="SC" variant="pill" />
            <div>
              <p className="text-sm font-medium text-white">
                {scAcc ? scAcc.display_name : "SoundCloud"}
              </p>
              <p className="text-[11px] text-slate-300">
                {scAcc
                  ? "Connected · Public playlists synced"
                  : "Connect via SoundCloud profile URL or username"}
              </p>
            </div>
          </div>

          {scAcc && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void syncPlaylists("SC")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-100 hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                Sync
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void disconnectAccount("SC")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                Disconnect
              </button>
            </div>
          )}
        </div>

        {!scAcc && (
          <div className="mt-3 flex items-center gap-2">
            <input
              type="text"
              value={scProfile}
              onChange={(e) => setScProfile(e.target.value)}
              placeholder="https://soundcloud.com/username or username"
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-400 outline-none focus:border-amber-400"
            />
            <button
              type="button"
              disabled={busyAction !== null || !scProfile.trim()}
              onClick={() => {
                void connectAccount({
                  provider: "SC",
                  profile_url: scProfile.trim(),
                });
                setScProfile("");
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              Connect SC
            </button>
          </div>
        )}
      </section>

      {/* Unified Library & Liked Across Platforms (FR-E02) */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Library &amp; Liked Across Platforms
            </h3>
            <p className="text-[11px] text-slate-300">
              Play your local cross-platform favorites or synced playlists with
              one click.
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void syncPlaylists()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-100 hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className="h-3 w-3" />
            Sync All
          </button>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          {playlists.map((pl) => {
            const expanded = expandedPlaylistId === pl.playlist_id;
            const tracks = playlistTracks[pl.playlist_id] ?? [];
            const isLikedLocal = pl.playlist_id === "local-liked";

            return (
              <div
                key={pl.playlist_id}
                className="rounded-lg border border-slate-800 bg-slate-950/70"
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => togglePlaylistExpand(pl.playlist_id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                  >
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    )}
                    {isLikedLocal && (
                      <Heart className="h-3.5 w-3.5 shrink-0 fill-rose-400 text-rose-400" />
                    )}
                    <span className="truncate text-xs font-medium text-white">
                      {pl.name}
                    </span>
                    <span className="shrink-0 rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {pl.track_count} tracks
                    </span>
                    {pl.provider && (
                      <SourceBadge provider={pl.provider} variant="dot" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={pl.track_count === 0 || busyAction !== null}
                    onClick={() => void startPlaylist(pl.playlist_id)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-slate-200 disabled:cursor-default disabled:opacity-40"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    Play
                  </button>
                </div>

                {expanded && (
                  <div className="border-t border-slate-800 px-3 py-2">
                    {tracks.length === 0 ? (
                      <p className="text-[11px] text-slate-400">
                        No tracks in this playlist yet.
                      </p>
                    ) : (
                      <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                        {tracks.map((t) => (
                          <button
                            key={t.track_id}
                            type="button"
                            onClick={() =>
                              void startPlaylist(pl.playlist_id, t.track_id)
                            }
                            className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs hover:bg-slate-800/80"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-slate-100">
                                {t.title}
                              </p>
                              <p className="truncate text-[10px] text-slate-400">
                                {t.artist}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="font-mono text-[10px] text-slate-400">
                                {formatDurationMs(t.duration_ms)}
                              </span>
                              <SourceBadge provider={t.provider} variant="dot" />
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
