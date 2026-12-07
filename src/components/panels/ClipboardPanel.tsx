import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Pin, Search, Trash2, Wand2 } from "lucide-react";
import { useProductivityV2Store, type IslandPanelTab } from "../../store";

interface ClipboardPanelProps {
  primaryColor: string;
  onSelectPanel: (panel: IslandPanelTab) => void;
  onInputFocusChange: (focused: boolean) => void;
}

function formatRelativeTime(tsMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function ClipboardPanel({
  primaryColor,
  onSelectPanel,
  onInputFocusChange,
}: ClipboardPanelProps) {
  const [filter, setFilter] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const items = useProductivityV2Store((s) => s.clipboardItems);
  const hydrated = useProductivityV2Store((s) => s.clipboardHydrated);
  const hydrateClipboard = useProductivityV2Store((s) => s.hydrateClipboard);
  const copyClipboardItem = useProductivityV2Store((s) => s.copyClipboardItem);
  const togglePin = useProductivityV2Store((s) => s.togglePinClipboardItem);
  const deleteItem = useProductivityV2Store((s) => s.deleteClipboardItem);
  const clearUnpinned = useProductivityV2Store((s) => s.clearUnpinnedClipboard);
  const setTextToolsDraft = useProductivityV2Store((s) => s.setTextToolsDraft);

  useEffect(() => {
    if (!hydrated) {
      void hydrateClipboard();
    }
  }, [hydrated, hydrateClipboard]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.content.toLowerCase().includes(q));
  }, [items, filter]);

  const hasUnpinned = items.some((i) => !i.pinned);

  const handleCopy = async (id: string) => {
    const ok = await copyClipboardItem(id);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1200);
    }
  };

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Search + Clear Unpinned */}
      <div className="flex items-center gap-1.5">
        <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5">
          <Search className="h-3 w-3 shrink-0 text-white/55" />
          <input
            type="text"
            value={filter}
            placeholder="Search clipboard history..."
            aria-label="Search clipboard history"
            onFocus={() => onInputFocusChange(true)}
            onBlur={() => onInputFocusChange(false)}
            onChange={(e) => setFilter(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-white/45 outline-none"
          />
        </div>
        {hasUnpinned && (
          <button
            type="button"
            onClick={() => void clearUnpinned()}
            className="h-7 shrink-0 cursor-pointer rounded-full bg-white/10 px-2.5 text-[10px] font-medium text-white/80 hover:bg-white/16 hover:text-white"
          >
            Clear unpinned
          </button>
        )}
      </div>

      {/* Scrollable Clipboard List */}
      <div className="flex-1 overflow-y-auto pr-1">
        {filtered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-white/50">
            <p className="text-xs font-medium text-white/70">
              No clipboard items yet
            </p>
            <p className="text-[10px]">
              Copy any text in Windows (Ctrl+C) to capture it here.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {filtered.map((item) => {
              const isCopied = copiedId === item.id;
              return (
                <li
                  key={item.id}
                  className="group flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1.5 transition-colors hover:bg-white/[0.09]"
                >
                  <button
                    type="button"
                    onClick={() => void handleCopy(item.id)}
                    className="min-w-0 flex-1 cursor-pointer text-left"
                    title="Click to copy back to clipboard"
                  >
                    <p className="line-clamp-1 font-mono text-[11px] text-white/95">
                      {item.content.replace(/\s+/g, " ").trim()}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[9.5px] text-white/50">
                      {item.pinned && (
                        <span
                          style={{ color: primaryColor }}
                          className="font-semibold"
                        >
                          Pinned
                        </span>
                      )}
                      <span>{formatRelativeTime(item.updated_at)}</span>
                      <span>· {item.content.length} chars</span>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => void handleCopy(item.id)}
                      title="Copy"
                      aria-label="Copy clipboard item"
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white"
                    >
                      {isCopied ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTextToolsDraft(item.content);
                        onSelectPanel("TEXT_TOOLS");
                      }}
                      title="Send to Text Tools"
                      aria-label="Send to Text Tools"
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/70 hover:bg-white/15 hover:text-white"
                    >
                      <Wand2 className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void togglePin(item.id)}
                      title={item.pinned ? "Unpin" : "Pin"}
                      aria-label={item.pinned ? "Unpin item" : "Pin item"}
                      style={item.pinned ? { color: primaryColor } : undefined}
                      className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-white/15 ${
                        item.pinned ? "" : "text-white/55 hover:text-white"
                      }`}
                    >
                      <Pin className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteItem(item.id)}
                      title="Delete"
                      aria-label="Delete clipboard item"
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/45 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
