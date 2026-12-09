/**
 * Pure color formatting, file size formatting, extension classification,
 * and shelf deduplication helpers.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

import type { ShelfFileCategory, ShelfFileItem } from "../types";

export function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(Number.isFinite(v) ? v : 0)));
  const hex = (v: number) => clampByte(v).toString(16).padStart(2, "0").toUpperCase();
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function rgbToHsl(r: number, g: number, b: number): string {
  const rf = Math.max(0, Math.min(255, r)) / 255;
  const gf = Math.max(0, Math.min(255, g)) / 255;
  const bf = Math.max(0, Math.min(255, b)) / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const l = (max + min) * 0.5;
  const d = max - min;

  let h = 0;
  let s = 0;
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rf) {
      h = (gf - bf) / d + (gf < bf ? 6 : 0);
    } else if (max === gf) {
      h = (bf - rf) / d + 2;
    } else {
      h = (rf - gf) / d + 4;
    }
    h *= 60;
  }

  return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function classifyFileExtension(
  ext: string,
  isDir = false,
): ShelfFileCategory {
  if (isDir) return "folder";
  switch (ext.trim().replace(/^\./, "").toLowerCase()) {
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "bmp":
    case "svg":
    case "ico":
    case "avif":
      return "image";
    case "mp3":
    case "wav":
    case "flac":
    case "ogg":
    case "m4a":
    case "aac":
    case "opus":
      return "audio";
    case "mp4":
    case "mkv":
    case "webm":
    case "mov":
    case "avi":
      return "video";
    case "pdf":
    case "doc":
    case "docx":
    case "txt":
    case "md":
    case "rtf":
    case "xls":
    case "xlsx":
    case "ppt":
    case "pptx":
    case "csv":
      return "document";
    case "rs":
    case "ts":
    case "tsx":
    case "js":
    case "jsx":
    case "py":
    case "json":
    case "toml":
    case "yaml":
    case "yml":
    case "html":
    case "css":
    case "sql":
    case "c":
    case "cpp":
    case "h":
    case "go":
    case "java":
    case "sh":
    case "ps1":
      return "code";
    case "zip":
    case "rar":
    case "7z":
    case "tar":
    case "gz":
    case "xz":
      return "archive";
    default:
      return "other";
  }
}

/**
 * Deduplicates incoming shelf files against existing ones (case-insensitive Windows paths),
 * placing newly dropped files at the top.
 */
export function mergeUniqueShelfFiles(
  existing: readonly ShelfFileItem[],
  incoming: readonly ShelfFileItem[],
): ShelfFileItem[] {
  const seen = new Set<string>();
  const out: ShelfFileItem[] = [];
  for (const item of [...incoming, ...existing]) {
    const key = item.path.trim().toLowerCase();
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Formats recording elapsed duration as `MM:SS` (or `H:MM:SS` for >= 1 hour).
 */
export function formatRecordingDuration(elapsedMs: number): string {
  const totalSec = Math.max(
    0,
    Math.floor(Number.isFinite(elapsedMs) ? elapsedMs / 1000 : 0),
  );
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Formats download transfer speed in bytes/sec (`KB/s` or `MB/s`).
 */
export function formatDownloadSpeed(bytesPerSec: number): string {
  const safe = Number.isFinite(bytesPerSec) && bytesPerSec > 0 ? bytesPerSec : 0;
  if (safe < 1024) {
    return `${Math.round(safe)} B/s`;
  }
  const kb = safe / 1024;
  if (kb < 1024) {
    return `${kb < 100 ? kb.toFixed(1) : Math.round(kb)} KB/s`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB/s`;
}
