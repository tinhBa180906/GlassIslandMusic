import { useState } from "react";
import {
  Archive,
  Check,
  Copy,
  ExternalLink,
  File,
  FileCode,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Image,
  Link,
  Music,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { shelfOpenFile, shelfRevealFile } from "../../ipc";
import { useProductivityV2Store, useShelfStore } from "../../store";
import { formatFileSize } from "../../utils/captureShelfLogic";

interface ShelfPanelProps {
  primaryColor: string;
}

function CategoryIcon({ category }: { category: string }) {
  const cls = "h-3.5 w-3.5 shrink-0";
  switch (category) {
    case "image":
      return <Image className={`${cls} text-sky-300`} />;
    case "audio":
      return <Music className={`${cls} text-violet-300`} />;
    case "video":
      return <Film className={`${cls} text-rose-300`} />;
    case "document":
      return <FileText className={`${cls} text-amber-300`} />;
    case "code":
      return <FileCode className={`${cls} text-emerald-300`} />;
    case "archive":
      return <Archive className={`${cls} text-orange-300`} />;
    case "folder":
      return <Folder className={`${cls} text-yellow-300`} />;
    default:
      return <File className={`${cls} text-white/70`} />;
  }
}

export function ShelfPanel({ primaryColor }: ShelfPanelProps) {
  const files = useShelfStore((s) => s.files);
  const pickAndAddFiles = useShelfStore((s) => s.pickAndAddFiles);
  const removeFile = useShelfStore((s) => s.removeFile);
  const clearShelf = useShelfStore((s) => s.clearShelf);
  const copyShelfFiles = useShelfStore((s) => s.copyShelfFiles);
  const copyRawText = useProductivityV2Store((s) => s.copyRawText);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1200);
  };

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Top Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void pickAndAddFiles()}
            style={{ backgroundColor: primaryColor }}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10.5px] font-semibold text-slate-950 active:scale-95"
          >
            <Plus className="h-3 w-3" strokeWidth={2.5} />
            <span>Add Files</span>
          </button>
          {files.length > 0 && (
            <button
              type="button"
              onClick={() => {
                void copyShelfFiles().then((n) => {
                  if (n > 0) markCopied("ALL");
                });
              }}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/12 px-2.5 text-[10.5px] font-medium text-white hover:bg-white/20"
            >
              {copiedKey === "ALL" ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>Copy All ({files.length})</span>
            </button>
          )}
        </div>

        {files.length > 0 && (
          <button
            type="button"
            onClick={clearShelf}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/8 px-2 text-[10px] text-white/75 hover:bg-rose-500/20 hover:text-rose-200"
          >
            <Trash2 className="h-3 w-3" />
            <span>Clear</span>
          </button>
        )}
      </div>

      {/* Staged Files List */}
      <div className="flex-1 overflow-y-auto pr-1">
        {files.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/15 bg-white/[0.02] text-center text-white/50">
            <p className="text-xs font-medium text-white/75">
              Drop files onto GlassIsland
            </p>
            <p className="text-[10px]">
              Stage files here, then click Copy to paste (Ctrl+V) anywhere.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {files.map((item) => (
              <li
                key={item.path}
                className="group flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1.5 hover:bg-white/[0.09]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <CategoryIcon category={item.category} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium text-white/95">
                      {item.name}
                    </p>
                    <p className="font-mono text-[9.5px] text-white/50">
                      {item.is_dir ? "Folder" : formatFileSize(item.size_bytes)}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    title="Copy File (Ctrl+V)"
                    aria-label={`Copy ${item.name}`}
                    onClick={() => {
                      void copyShelfFiles([item.path]).then((n) => {
                        if (n > 0) markCopied(item.path);
                      });
                    }}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/80 hover:bg-white/15 hover:text-white"
                  >
                    {copiedKey === item.path ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Open File"
                    aria-label={`Open ${item.name}`}
                    onClick={() => void shelfOpenFile(item.path)}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/70 hover:bg-white/15 hover:text-white"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Reveal in Explorer"
                    aria-label={`Reveal ${item.name}`}
                    onClick={() => void shelfRevealFile(item.path)}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/70 hover:bg-white/15 hover:text-white"
                  >
                    <FolderOpen className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Copy Path"
                    aria-label={`Copy path of ${item.name}`}
                    onClick={() => {
                      void copyRawText(item.path).then((ok) => {
                        if (ok) markCopied(`path:${item.path}`);
                      });
                    }}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/65 hover:bg-white/15 hover:text-white"
                  >
                    {copiedKey === `path:${item.path}` ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Link className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Remove from Shelf"
                    aria-label={`Remove ${item.name}`}
                    onClick={() => removeFile(item.path)}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-white/45 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-rose-500/20 hover:text-rose-300"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
