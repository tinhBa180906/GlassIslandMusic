import { useMemo, useState } from "react";
import {
  Archive,
  Check,
  Copy,
  ExternalLink,
  File,
  FileCode,
  FileImage,
  FileText,
  Film,
  Folder,
  FolderOpen,
  Image,
  Link,
  Loader2,
  Minimize2,
  Music,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  shelfOpenFile,
  shelfRevealFile,
  smartDropCompressImages,
  smartDropConvertImages,
  smartDropMergeImagesToPdf,
  smartDropRevealInExplorer,
  type SmartDropBatchResult,
  type SmartDropTargetFormat,
} from "../../ipc";
import {
  useProductivityV2Store,
  useShelfStore,
  useUiStore,
} from "../../store";
import { formatFileSize } from "../../utils/captureShelfLogic";

interface ShelfPanelProps {
  primaryColor: string;
}

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp)$/i;
const QUALITY_PRESETS = [
  { label: "Small 55%", value: 55 },
  { label: "Balanced 75%", value: 75 },
  { label: "High 88%", value: 88 },
] as const;

function CategoryIcon({
  category,
  isLight,
}: {
  category: string;
  isLight: boolean;
}) {
  const cls = "h-3.5 w-3.5 shrink-0";
  switch (category) {
    case "image":
      return (
        <Image
          className={`${cls} ${isLight ? "text-sky-600" : "text-sky-300"}`}
        />
      );
    case "audio":
      return (
        <Music
          className={`${cls} ${isLight ? "text-violet-600" : "text-violet-300"}`}
        />
      );
    case "video":
      return (
        <Film
          className={`${cls} ${isLight ? "text-rose-600" : "text-rose-300"}`}
        />
      );
    case "document":
      return (
        <FileText
          className={`${cls} ${isLight ? "text-amber-600" : "text-amber-300"}`}
        />
      );
    case "code":
      return (
        <FileCode
          className={`${cls} ${isLight ? "text-emerald-600" : "text-emerald-300"}`}
        />
      );
    case "archive":
      return (
        <Archive
          className={`${cls} ${isLight ? "text-orange-600" : "text-orange-300"}`}
        />
      );
    case "folder":
      return (
        <Folder
          className={`${cls} ${isLight ? "text-amber-600" : "text-yellow-300"}`}
        />
      );
    default:
      return (
        <File
          className={`${cls} ${isLight ? "text-slate-600" : "text-white/70"}`}
        />
      );
  }
}

export function ShelfPanel({ primaryColor }: ShelfPanelProps) {
  const files = useShelfStore((s) => s.files);
  const pickAndAddFiles = useShelfStore((s) => s.pickAndAddFiles);
  const removeFile = useShelfStore((s) => s.removeFile);
  const clearShelf = useShelfStore((s) => s.clearShelf);
  const copyShelfFiles = useShelfStore((s) => s.copyShelfFiles);
  const copyRawText = useProductivityV2Store((s) => s.copyRawText);
  const themeMode = useUiStore((s) => s.themeMode);
  const isLight = themeMode === "light";

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [quality, setQuality] = useState<number>(75);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [dropResult, setDropResult] = useState<{
    headline: string;
    detail: string;
    primaryOutputPath: string;
  } | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);

  const imageFiles = useMemo(
    () =>
      files.filter(
        (f) =>
          !f.is_dir &&
          (f.category === "image" || IMAGE_EXT_REGEX.test(f.name)),
      ),
    [files],
  );
  const totalImageBytes = useMemo(
    () => imageFiles.reduce((acc, f) => acc + f.size_bytes, 0),
    [imageFiles],
  );

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1200);
  };

  const applyBatchSuccess = (
    kind: "compress" | "convert" | "pdf",
    res: SmartDropBatchResult,
    extraLabel?: string,
  ) => {
    const first = res.outputs[0];
    if (!first) return;
    if (kind === "pdf") {
      setDropResult({
        headline: `Created ${imageFiles.length}-page PDF`,
        detail: `${first.fileName} · ${formatFileSize(res.totalOutputBytes)}`,
        primaryOutputPath: first.outputPath,
      });
    } else if (kind === "compress") {
      setDropResult({
        headline:
          res.savedPercent > 0
            ? `Saved ${res.savedPercent.toFixed(0)}% · ${formatFileSize(res.totalInputBytes)} → ${formatFileSize(res.totalOutputBytes)}`
            : `Compressed ${res.outputs.length} image${res.outputs.length === 1 ? "" : "s"}`,
        detail: first.fileName,
        primaryOutputPath: first.outputPath,
      });
    } else {
      setDropResult({
        headline: `Converted ${res.outputs.length} → ${extraLabel ?? "Done"}`,
        detail: `${first.fileName} · ${formatFileSize(res.totalOutputBytes)}`,
        primaryOutputPath: first.outputPath,
      });
    }
  };

  const handleCompress = async () => {
    if (imageFiles.length === 0 || busyAction) return;
    setBusyAction("Compressing…");
    setDropError(null);
    try {
      const res = await smartDropCompressImages(
        imageFiles.map((f) => f.path),
        quality,
      );
      applyBatchSuccess("compress", res);
    } catch (err) {
      setDropError(
        err instanceof Error ? err.message : "Image compression failed",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConvert = async (fmt: SmartDropTargetFormat) => {
    if (imageFiles.length === 0 || busyAction) return;
    setBusyAction(`Converting to ${fmt.toUpperCase()}…`);
    setDropError(null);
    try {
      const res = await smartDropConvertImages(
        imageFiles.map((f) => f.path),
        fmt,
      );
      applyBatchSuccess("convert", res, fmt.toUpperCase());
    } catch (err) {
      setDropError(
        err instanceof Error ? err.message : "Image conversion failed",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleMergePdf = async () => {
    if (imageFiles.length === 0 || busyAction) return;
    setBusyAction("Building PDF…");
    setDropError(null);
    try {
      const res = await smartDropMergeImagesToPdf(
        imageFiles.map((f) => f.path),
      );
      applyBatchSuccess("pdf", res);
    } catch (err) {
      setDropError(err instanceof Error ? err.message : "PDF merge failed");
    } finally {
      setBusyAction(null);
    }
  };

  const subtleBtn = isLight
    ? "bg-slate-900/[0.07] text-slate-800 hover:bg-slate-900/[0.13]"
    : "bg-white/10 text-white/90 hover:bg-white/20";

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
              className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10.5px] font-medium ${subtleBtn}`}
            >
              {copiedKey === "ALL" ? (
                <Check className="h-3 w-3 text-emerald-500" />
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
            onClick={() => {
              clearShelf();
              setDropResult(null);
              setDropError(null);
            }}
            className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-[10px] ${
              isLight
                ? "bg-slate-900/[0.06] text-slate-600 hover:bg-rose-500/15 hover:text-rose-700"
                : "bg-white/8 text-white/75 hover:bg-rose-500/20 hover:text-rose-200"
            }`}
          >
            <Trash2 className="h-3 w-3" />
            <span>Clear</span>
          </button>
        )}
      </div>

      {/* Smart Drop Zone Action Bar (surfaces automatically when 1+ images are staged) */}
      {imageFiles.length > 0 && (
        <div
          className={`flex flex-col gap-1.5 rounded-xl border p-2 ${
            isLight
              ? "border-slate-900/10 bg-slate-900/[0.04]"
              : "border-white/10 bg-white/[0.05]"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold">
              <Sparkles
                className="h-3 w-3 shrink-0"
                style={{ color: primaryColor }}
              />
              <span className={isLight ? "text-slate-900" : "text-white/95"}>
                Smart Drop · {imageFiles.length} image
                {imageFiles.length === 1 ? "" : "s"}
              </span>
              <span
                className={`font-mono text-[9.5px] font-normal ${
                  isLight ? "text-slate-500" : "text-white/50"
                }`}
              >
                ({formatFileSize(totalImageBytes)})
              </span>
            </div>

            <div className="flex items-center gap-1">
              {QUALITY_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => setQuality(preset.value)}
                  className={`cursor-pointer rounded-full px-1.5 py-0.5 font-mono text-[9px] font-medium transition-colors ${
                    quality === preset.value
                      ? isLight
                        ? "bg-slate-900 text-white"
                        : "bg-white/25 text-white"
                      : isLight
                        ? "text-slate-600 hover:bg-slate-900/10"
                        : "text-white/55 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {preset.value}%
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleCompress()}
              className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[10px] font-medium transition-colors disabled:opacity-50 ${subtleBtn}`}
            >
              <Minimize2 className="h-2.5 w-2.5" />
              <span>Compress</span>
            </button>
            {(["png", "webp", "jpeg"] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleConvert(fmt)}
                className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 font-mono text-[9.5px] font-medium uppercase transition-colors disabled:opacity-50 ${subtleBtn}`}
              >
                <FileImage className="h-2.5 w-2.5" />
                <span>→ {fmt}</span>
              </button>
            ))}
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleMergePdf()}
              style={
                imageFiles.length >= 2
                  ? { backgroundColor: primaryColor }
                  : undefined
              }
              className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10px] font-semibold transition-colors disabled:opacity-50 ${
                imageFiles.length >= 2
                  ? "text-slate-950"
                  : subtleBtn
              }`}
            >
              <FileText className="h-2.5 w-2.5" />
              <span>Merge PDF</span>
            </button>

            {busyAction && (
              <span
                className={`ml-auto inline-flex items-center gap-1 text-[10px] ${
                  isLight ? "text-slate-600" : "text-white/70"
                }`}
              >
                <Loader2 className="h-3 w-3 animate-spin" />
                {busyAction}
              </span>
            )}
          </div>

          {dropError && (
            <p className="text-[10px] text-rose-400">{dropError}</p>
          )}

          {dropResult && (
            <div
              className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 text-[10px] ${
                isLight
                  ? "border-emerald-600/25 bg-emerald-500/10 text-emerald-900"
                  : "border-emerald-400/25 bg-emerald-500/12 text-emerald-100"
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{dropResult.headline}</p>
                <p className="truncate opacity-75">{dropResult.detail}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void shelfOpenFile(dropResult.primaryOutputPath)}
                  className={`cursor-pointer rounded-full px-2 py-0.5 font-medium ${
                    isLight
                      ? "bg-emerald-700/15 hover:bg-emerald-700/25"
                      : "bg-white/15 hover:bg-white/25"
                  }`}
                >
                  Open
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void smartDropRevealInExplorer(dropResult.primaryOutputPath)
                  }
                  className={`cursor-pointer rounded-full px-2 py-0.5 font-medium ${
                    isLight
                      ? "bg-emerald-700/15 hover:bg-emerald-700/25"
                      : "bg-white/15 hover:bg-white/25"
                  }`}
                >
                  Explorer
                </button>
                <button
                  type="button"
                  onClick={() => setDropResult(null)}
                  aria-label="Dismiss result"
                  className="cursor-pointer rounded-full p-0.5 opacity-60 hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Staged Files List */}
      <div className="flex-1 overflow-y-auto pr-1">
        {files.length === 0 ? (
          <div
            className={`flex h-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed text-center ${
              isLight
                ? "border-slate-900/15 bg-slate-900/[0.02] text-slate-500"
                : "border-white/15 bg-white/[0.02] text-white/50"
            }`}
          >
            <p
              className={`text-xs font-medium ${
                isLight ? "text-slate-800" : "text-white/75"
              }`}
            >
              Drop images or files onto GlassIsland
            </p>
            <p className="text-[10px]">
              Compress, convert to PNG / WebP / JPEG, merge images into PDF, or
              stage any file.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {files.map((item) => (
              <li
                key={item.path}
                className={`group flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                  isLight
                    ? "border-slate-900/8 bg-slate-900/[0.03] hover:bg-slate-900/[0.07]"
                    : "border-white/8 bg-white/[0.04] hover:bg-white/[0.09]"
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <CategoryIcon category={item.category} isLight={isLight} />
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-[11px] font-medium ${
                        isLight ? "text-slate-900" : "text-white/95"
                      }`}
                    >
                      {item.name}
                    </p>
                    <p
                      className={`font-mono text-[9.5px] ${
                        isLight ? "text-slate-500" : "text-white/50"
                      }`}
                    >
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
                    className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full ${
                      isLight
                        ? "text-slate-700 hover:bg-slate-900/10"
                        : "text-white/80 hover:bg-white/15 hover:text-white"
                    }`}
                  >
                    {copiedKey === item.path ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Open File"
                    aria-label={`Open ${item.name}`}
                    onClick={() => void shelfOpenFile(item.path)}
                    className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full ${
                      isLight
                        ? "text-slate-600 hover:bg-slate-900/10"
                        : "text-white/70 hover:bg-white/15 hover:text-white"
                    }`}
                  >
                    <ExternalLink className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Reveal in Explorer"
                    aria-label={`Reveal ${item.name}`}
                    onClick={() => void shelfRevealFile(item.path)}
                    className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full ${
                      isLight
                        ? "text-slate-600 hover:bg-slate-900/10"
                        : "text-white/70 hover:bg-white/15 hover:text-white"
                    }`}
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
                    className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full ${
                      isLight
                        ? "text-slate-600 hover:bg-slate-900/10"
                        : "text-white/65 hover:bg-white/15 hover:text-white"
                    }`}
                  >
                    {copiedKey === `path:${item.path}` ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Link className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Remove from Shelf"
                    aria-label={`Remove ${item.name}`}
                    onClick={() => removeFile(item.path)}
                    className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full opacity-0 transition-opacity group-hover:opacity-100 ${
                      isLight
                        ? "text-slate-400 hover:bg-rose-500/15 hover:text-rose-600"
                        : "text-white/45 hover:bg-rose-500/20 hover:text-rose-300"
                    }`}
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
