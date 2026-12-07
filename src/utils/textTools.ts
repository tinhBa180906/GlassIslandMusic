/**
 * Pure 1-click Text Tools transformations (case, JSON, UTF-8 Base64, URL, cleanup).
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export type TransformResult =
  | { ok: true; output: string }
  | { ok: false; error: string };

export interface TextStats {
  chars: number;
  words: number;
  lines: number;
}

export function computeTextStats(text: string): TextStats {
  const chars = text.length;
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const lines = text.length === 0 ? 0 : text.split(/\r?\n/).length;
  return { chars, words, lines };
}

export function toUpper(text: string): string {
  return text.toUpperCase();
}

export function toLower(text: string): string {
  return text.toLowerCase();
}

export function toTitleCase(text: string): string {
  return text.replace(
    /\S+/g,
    (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
  );
}

function splitIntoWords(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function toCamelCase(text: string): string {
  const words = splitIntoWords(text);
  return words
    .map((w, idx) => {
      const lower = w.toLowerCase();
      return idx === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("");
}

export function toSnakeCase(text: string): string {
  return splitIntoWords(text)
    .map((w) => w.toLowerCase())
    .join("_");
}

export function formatJson(text: string): TransformResult {
  try {
    const parsed: unknown = JSON.parse(text);
    return { ok: true, output: JSON.stringify(parsed, null, 2) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid JSON",
    };
  }
}

export function minifyJson(text: string): TransformResult {
  try {
    const parsed: unknown = JSON.parse(text);
    return { ok: true, output: JSON.stringify(parsed) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid JSON",
    };
  }
}

export function base64EncodeUtf8(text: string): TransformResult {
  try {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i] ?? 0);
    }
    return { ok: true, output: btoa(binary) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Base64 encode failed",
    };
  }
}

export function base64DecodeUtf8(text: string): TransformResult {
  try {
    const binary = atob(text.trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { ok: true, output: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid Base64 string",
    };
  }
}

export function urlEncode(text: string): TransformResult {
  try {
    return { ok: true, output: encodeURIComponent(text) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "URL encode failed",
    };
  }
}

export function urlDecode(text: string): TransformResult {
  try {
    return { ok: true, output: decodeURIComponent(text) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid URL-encoded string",
    };
  }
}

export function trimAndClean(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/[ \t]{2,}/g, " "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function toSingleLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function dedupeLines(text: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
  }
  return out.join("\n");
}
