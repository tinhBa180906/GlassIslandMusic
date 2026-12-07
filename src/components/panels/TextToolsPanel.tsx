import { useMemo, useState } from "react";
import { Check, ClipboardPaste, Copy } from "lucide-react";
import { useProductivityV2Store } from "../../store";
import {
  base64DecodeUtf8,
  base64EncodeUtf8,
  computeTextStats,
  dedupeLines,
  formatJson,
  minifyJson,
  toCamelCase,
  toLower,
  toSingleLine,
  toSnakeCase,
  toTitleCase,
  toUpper,
  trimAndClean,
  urlDecode,
  urlEncode,
  type TransformResult,
} from "../../utils/textTools";

interface TextToolsPanelProps {
  primaryColor: string;
  onInputFocusChange: (focused: boolean) => void;
}

export function TextToolsPanel({
  primaryColor,
  onInputFocusChange,
}: TextToolsPanelProps) {
  const draft = useProductivityV2Store((s) => s.textToolsDraft);
  const setDraft = useProductivityV2Store((s) => s.setTextToolsDraft);
  const clipboardItems = useProductivityV2Store((s) => s.clipboardItems);
  const copyRawText = useProductivityV2Store((s) => s.copyRawText);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const stats = useMemo(() => computeTextStats(draft), [draft]);

  const applySimple = (fn: (s: string) => string) => {
    setErrorMsg(null);
    setDraft(fn(draft));
  };

  const applyChecked = (fn: (s: string) => TransformResult) => {
    const res = fn(draft);
    if (res.ok) {
      setErrorMsg(null);
      setDraft(res.output);
    } else {
      setErrorMsg(res.error);
    }
  };

  const handleLoadClipboard = () => {
    setErrorMsg(null);
    const latest = clipboardItems[0]?.content;
    if (latest) {
      setDraft(latest);
      return;
    }
    void navigator.clipboard
      .readText()
      .then((text) => {
        if (text) setDraft(text);
      })
      .catch(() => {
        setErrorMsg("Clipboard is empty");
      });
  };

  const handleCopyResult = async () => {
    if (!draft) return;
    const ok = await copyRawText(draft);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    }
  };

  const pillBtn =
    "cursor-pointer rounded-full border border-white/12 bg-white/8 px-2 py-0.5 text-[9.5px] font-medium text-white/85 transition-colors hover:bg-white/16 hover:text-white";

  return (
    <div className="flex h-full flex-col gap-1.5">
      {/* Top Toolbar */}
      <div className="flex items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleLoadClipboard}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 font-medium text-white/85 hover:bg-white/16"
          >
            <ClipboardPaste className="h-3 w-3" />
            <span>Load Clipboard</span>
          </button>
          <span className="font-mono text-[9.5px] text-white/55">
            {stats.chars}c · {stats.words}w · {stats.lines}L
          </span>
        </div>

        <button
          type="button"
          disabled={!draft}
          onClick={() => void handleCopyResult()}
          style={{ backgroundColor: primaryColor }}
          className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold text-slate-950 disabled:opacity-40"
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? "Copied" : "Copy Result"}</span>
        </button>
      </div>

      {/* Textarea */}
      <textarea
        value={draft}
        placeholder="Paste or type text to transform..."
        aria-label="Text Tools Workspace"
        onFocus={() => onInputFocusChange(true)}
        onBlur={() => onInputFocusChange(false)}
        onChange={(e) => {
          setErrorMsg(null);
          setDraft(e.target.value);
        }}
        className="min-h-[68px] flex-1 resize-none rounded-xl border border-white/12 bg-white/[0.04] p-2 font-mono text-[11px] text-white placeholder-white/40 outline-none focus:border-white/30"
      />

      {errorMsg && (
        <p className="truncate text-[10px] font-medium text-rose-300">
          {errorMsg}
        </p>
      )}

      {/* 1-Click Transform Buttons */}
      <div className="flex flex-wrap gap-1">
        <button type="button" onClick={() => applySimple(toUpper)} className={pillBtn}>
          UPPER
        </button>
        <button type="button" onClick={() => applySimple(toLower)} className={pillBtn}>
          lower
        </button>
        <button type="button" onClick={() => applySimple(toTitleCase)} className={pillBtn}>
          Title Case
        </button>
        <button type="button" onClick={() => applySimple(toCamelCase)} className={pillBtn}>
          camelCase
        </button>
        <button type="button" onClick={() => applySimple(toSnakeCase)} className={pillBtn}>
          snake_case
        </button>
        <button type="button" onClick={() => applyChecked(formatJson)} className={pillBtn}>
          Format JSON
        </button>
        <button type="button" onClick={() => applyChecked(minifyJson)} className={pillBtn}>
          Minify JSON
        </button>
        <button type="button" onClick={() => applyChecked(base64EncodeUtf8)} className={pillBtn}>
          B64 Enc
        </button>
        <button type="button" onClick={() => applyChecked(base64DecodeUtf8)} className={pillBtn}>
          B64 Dec
        </button>
        <button type="button" onClick={() => applyChecked(urlEncode)} className={pillBtn}>
          URL Enc
        </button>
        <button type="button" onClick={() => applyChecked(urlDecode)} className={pillBtn}>
          URL Dec
        </button>
        <button type="button" onClick={() => applySimple(trimAndClean)} className={pillBtn}>
          Trim &amp; Clean
        </button>
        <button type="button" onClick={() => applySimple(toSingleLine)} className={pillBtn}>
          Single Line
        </button>
        <button type="button" onClick={() => applySimple(dedupeLines)} className={pillBtn}>
          Dedupe Lines
        </button>
      </div>
    </div>
  );
}
