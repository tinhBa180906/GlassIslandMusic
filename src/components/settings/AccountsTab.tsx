import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  Disc3,
  Mic2,
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { EVENT_MEDIA_STATE, type SystemMediaState } from "../../ipc";
import { useMediaStore, useUiStore } from "../../store";
import { getSourceAccentColor } from "../../utils/mediaSyncLogic";

/**
 * Universal Windows Media Session (GSMTC) & Audio Sync status tab (`Media & Sync`).
 * Displays live connected OS media session, album art preview, transport check,
 * and synced lyrics / WASAPI visualizer toggles.
 */
export function AccountsTab() {
  const media = useMediaStore((s) => s.media);
  const hydrate = useMediaStore((s) => s.hydrate);
  const applyMediaState = useMediaStore((s) => s.applyMediaState);
  const togglePlayPause = useMediaStore((s) => s.togglePlayPause);
  const prevTrack = useMediaStore((s) => s.prevTrack);
  const nextTrack = useMediaStore((s) => s.nextTrack);

  const syncedLyricsEnabled = useUiStore((s) => s.syncedLyricsEnabled);
  const visualizerEnabled = useUiStore((s) => s.visualizerEnabled);
  const setSyncedLyricsEnabled = useUiStore((s) => s.setSyncedLyricsEnabled);
  const setVisualizerEnabled = useUiStore((s) => s.setVisualizerEnabled);

  useEffect(() => {
    void hydrate();
    let unlisten: (() => void) | null = null;
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void listen<SystemMediaState>(EVENT_MEDIA_STATE, (evt) => {
        applyMediaState(evt.payload);
      })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    }
    return () => {
      if (unlisten) {
        unlisten();
      }
    };
  }, [applyMediaState, hydrate]);

  const hasTrack = media.has_session && Boolean(media.title.trim());
  const sourceColor = getSourceAccentColor(media.source_name);

  return (
    <div className="flex flex-col gap-5 pb-8">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-white">
          Media &amp; Sync
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Universal Windows Media Session (GSMTC) automatically syncs Spotify,
          YouTube Music, Chrome, Edge, SoundCloud, Apple Music, and VLC with
          zero login required.
        </p>
      </div>

      {/* Live Connected Windows Media Session Card */}
      <section className="studio-card rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-sky-300" />
            <h3 className="text-sm font-medium text-white">
              Active Windows Media Session
            </h3>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
              hasTrack
                ? "border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                : "border-white/10 bg-white/[0.05] text-slate-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                media.is_playing
                  ? "animate-pulse bg-emerald-400"
                  : hasTrack
                    ? "bg-amber-300"
                    : "bg-slate-400"
              }`}
            />
            {media.is_playing
              ? `Playing · ${media.source_name}`
              : hasTrack
                ? `Paused · ${media.source_name}`
                : "Listening for media..."}
          </span>
        </div>

        <div className="mt-3.5 flex items-center gap-3.5 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
          {media.artwork_data_url ? (
            <img
              src={media.artwork_data_url}
              alt={media.title}
              className="h-14 w-14 shrink-0 rounded-xl object-cover shadow-lg ring-1 ring-white/15"
            />
          ) : (
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#0d1324]">
              <Disc3 className="h-6 w-6 text-slate-400" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="truncate text-sm font-semibold text-white">
                {hasTrack ? media.title : "No active media detected"}
              </p>
              {hasTrack && (
                <span
                  style={{
                    borderColor: `${sourceColor}44`,
                    backgroundColor: `${sourceColor}20`,
                  }}
                  className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium text-white"
                >
                  {media.source_name}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-300">
              {hasTrack
                ? media.artist || "Unknown artist"
                : "Start playing music in any desktop or browser app"}
            </p>
            {hasTrack && media.album && (
              <p className="mt-0.5 truncate text-[11px] text-slate-400">
                {media.album}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void prevTrack()}
              aria-label="Previous track"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/[0.06] text-white/85 hover:bg-white/15"
            >
              <SkipBack className="h-3.5 w-3.5 fill-current" />
            </button>
            <button
              type="button"
              onClick={() => void togglePlayPause()}
              aria-label={media.is_playing ? "Pause" : "Play"}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white text-slate-950 hover:bg-slate-200"
            >
              {media.is_playing ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void nextTrack()}
              aria-label="Next track"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/[0.06] text-white/85 hover:bg-white/15"
            >
              <SkipForward className="h-3.5 w-3.5 fill-current" />
            </button>
          </div>
        </div>
      </section>

      {/* Synced Lyrics & WASAPI Audio Visualizer Toggles */}
      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        <div className="flex items-center justify-between gap-4 p-4">
          <div className="flex items-start gap-2.5">
            <Mic2 className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" />
            <div>
              <p className="text-xs font-medium text-white">
                Automatic LRCLIB Live Synced Lyrics
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Automatically fetch timestamped lyrics for any playing Spotify,
                YouTube Music, or browser track.
              </p>
            </div>
          </div>
          <StudioSwitch
            checked={syncedLyricsEnabled}
            onChange={setSyncedLyricsEnabled}
          />
        </div>

        <div className="flex items-center justify-between gap-4 p-4">
          <div className="flex items-start gap-2.5">
            <Activity className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
            <div>
              <p className="text-xs font-medium text-white">
                WASAPI Loopback Audio Visualizer
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Real-time 5-band FFT bars and music-reactive liquid wave
                animations driven by system audio.
              </p>
            </div>
          </div>
          <StudioSwitch
            checked={visualizerEnabled}
            onChange={setVisualizerEnabled}
          />
        </div>
      </section>
    </div>
  );
}

function StudioSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      style={
        checked
          ? {
              background: "linear-gradient(135deg, #8B5CF6 0%, #38BDF8 100%)",
              boxShadow: "0 0 14px -2px rgba(139, 92, 246, 0.55)",
            }
          : undefined
      }
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-all duration-200 ${
        checked
          ? "border-white/25"
          : "border-white/10 bg-white/[0.08] hover:bg-white/[0.12]"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.45)] transition-transform duration-200 ${
          checked ? "translate-x-6" : "translate-x-1"
        }`}
      />
    </button>
  );
}
