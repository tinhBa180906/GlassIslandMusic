import { useEffect, useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, GripVertical, Heart, ListMusic, X } from "lucide-react";
import { getLibraryPlaylists, playPlaylist } from "../../ipc";
import { usePlaybackStore } from "../../store";
import type { UnifiedPlaylist } from "../../types";
import { formatDurationMs } from "../island/constants";
import { SourceBadge } from "../player/SourceBadge";

export function QueuePanel() {
  const queue = usePlaybackStore((s) => s.queue);
  const currentQueueItemId = usePlaybackStore(
    (s) => s.snapshot.current_queue_item_id,
  );
  const playQueueItem = usePlaybackStore((s) => s.playQueueItem);
  const reorderQueue = usePlaybackStore((s) => s.reorderQueue);
  const removeQueueItem = usePlaybackStore((s) => s.removeQueueItem);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [ytmPlaylists, setYtmPlaylists] = useState<UnifiedPlaylist[]>([]);

  useEffect(() => {
    let active = true;
    getLibraryPlaylists({ includeTracks: false, provider: "YTM" })
      .then((list) => {
        if (active) {
          setYtmPlaylists(list);
        }
      })
      .catch(() => {
        // Non-Tauri browser preview or no synced playlists yet
      });
    return () => {
      active = false;
    };
  }, []);

  const handlePlayLiked = () => {
    void playPlaylist("local-liked").catch(() => {
      // Ignore if local-liked has no tracks yet
    });
  };

  const handleSelectYtmPlaylist = (playlistId: string) => {
    if (!playlistId) {
      return;
    }
    void playPlaylist(playlistId).catch(() => {
      // Ignore if playlist has no playable tracks
    });
  };

  const ytmPlaylistPicker =
    ytmPlaylists.length > 0 ? (
      <select
        aria-label="My YTM Playlists"
        defaultValue=""
        onChange={(e) => {
          const id = e.target.value;
          e.target.value = "";
          handleSelectYtmPlaylist(id);
        }}
        className="max-w-[140px] cursor-pointer truncate rounded-full border border-white/15 bg-black/50 px-2 py-0.5 text-[10px] font-medium text-white/90 outline-none hover:border-white/30"
      >
        <option value="" disabled>
          My YTM Playlists ({ytmPlaylists.length})
        </option>
        {ytmPlaylists.map((pl) => (
          <option
            key={pl.playlist_id}
            value={pl.playlist_id}
            className="bg-slate-900 text-white"
          >
            {pl.name} ({pl.track_count})
          </option>
        ))}
      </select>
    ) : null;

  if (queue.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 rounded-xl bg-black/20 px-4 text-center">
        <ListMusic className="h-5 w-5 text-slate-300/70" strokeWidth={1.6} />
        <p className="text-xs font-medium text-white/90">Queue is empty</p>
        <p className="text-[11px] text-slate-200/75">
          Tracks you play from YouTube Music, SoundCloud, or Spotify appear here.
        </p>
        <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1.5">
          <button
            type="button"
            onClick={handlePlayLiked}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-rose-400/35 bg-rose-500/20 px-2.5 py-1 text-[10px] font-medium text-rose-100 hover:bg-rose-500/30"
          >
            <Heart className="h-3 w-3 fill-rose-400 text-rose-400" />
            Play Liked
          </button>
          {ytmPlaylistPicker}
        </div>
      </div>
    );
  }

  const handleDragStart = (index: number, e: DragEvent<HTMLDivElement>) => {
    setDragIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(index));
  };

  const handleDragOver = (index: number, e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dropIndex !== index) {
      setDropIndex(index);
    }
  };

  const handleDrop = (targetIndex: number, e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const fromIndex = dragIndex;
    setDragIndex(null);
    setDropIndex(null);
    if (fromIndex !== null && fromIndex !== targetIndex) {
      void reorderQueue(fromIndex, targetIndex);
    }
  };

  const handleDragEnd = () => {
    setDragIndex(null);
    setDropIndex(null);
  };

  return (
    <div className="flex h-full flex-col gap-1 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[10px] font-medium text-slate-300/80">
          Up Next ({queue.length})
        </span>
        <div className="flex items-center gap-1.5">
          {ytmPlaylistPicker}
          <button
            type="button"
            onClick={handlePlayLiked}
            title="Play Liked Across Platforms"
            className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/90 hover:bg-white/20"
          >
            <Heart className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
            Play Liked
          </button>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1 overflow-y-auto pr-1">
      {queue.map((item, idx) => {
        const isActive = item.queue_item_id === currentQueueItemId;
        const isDropTarget = dropIndex === idx && dragIndex !== null && dragIndex !== idx;

        return (
          <div
            key={item.queue_item_id}
            draggable
            onDragStart={(e) => handleDragStart(idx, e)}
            onDragOver={(e) => handleDragOver(idx, e)}
            onDrop={(e) => handleDrop(idx, e)}
            onDragEnd={handleDragEnd}
            className={`group flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs transition-colors ${
              isActive
                ? "bg-white/15 ring-1 ring-white/20"
                : "hover:bg-white/10"
            } ${isDropTarget ? "border-t-2 border-sky-400" : ""}`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <GripVertical
                className="h-3.5 w-3.5 shrink-0 cursor-grab text-slate-300/50 group-hover:text-slate-200/80"
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => void playQueueItem(item.queue_item_id)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
              >
                <span className="w-4 shrink-0 font-mono text-[10px] text-slate-300/80">
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-white/95">
                    {item.track.title}
                  </p>
                  <p className="truncate text-[10px] text-slate-200/75">
                    {item.track.artist}
                  </p>
                </div>
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <span className="font-mono text-[10px] text-slate-300/75">
                {item.track.duration_ms > 0
                  ? formatDurationMs(item.track.duration_ms)
                  : "—"}
              </span>
              <SourceBadge
                provider={item.resolved_provider ?? item.track.provider}
                variant="dot"
              />
              <button
                type="button"
                disabled={idx === 0}
                onClick={() => void reorderQueue(idx, idx - 1)}
                title="Move up"
                aria-label={`Move ${item.track.title} up`}
                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/70 hover:bg-white/15 hover:text-white disabled:cursor-default disabled:opacity-30"
              >
                <ArrowUp className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={idx === queue.length - 1}
                onClick={() => void reorderQueue(idx, idx + 1)}
                title="Move down"
                aria-label={`Move ${item.track.title} down`}
                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/70 hover:bg-white/15 hover:text-white disabled:cursor-default disabled:opacity-30"
              >
                <ArrowDown className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => void removeQueueItem(item.queue_item_id)}
                title="Remove from queue"
                aria-label={`Remove ${item.track.title} from queue`}
                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/70 hover:bg-rose-500/30 hover:text-rose-200"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        );
      })}
      </div>
    </div>
  );
}
