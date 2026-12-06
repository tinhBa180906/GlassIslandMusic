import { useState } from "react";
import { AlertTriangle, Database, ShieldCheck, Trash2 } from "lucide-react";
import { useSettingsStore } from "../../store";

export function StorageTab() {
  const busyAction = useSettingsStore((s) => s.busyAction);
  const runClearCache = useSettingsStore((s) => s.runClearCache);
  const runFactoryReset = useSettingsStore((s) => s.runFactoryReset);

  const [confirmingReset, setConfirmingReset] = useState(false);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-base font-semibold text-white">
          Storage &amp; Privacy
        </h2>
        <p className="mt-0.5 text-xs text-slate-300">
          Manage local SQLite WAL cache, inspect security guarantees, or reset
          GlassIsland Music.
        </p>
      </div>

      {/* Cache Maintenance (FR-E03) */}
      <section className="flex items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex items-start gap-3">
          <Database className="mt-0.5 h-5 w-5 shrink-0 text-sky-300" />
          <div>
            <h3 className="text-sm font-medium text-white">
              Clear Metadata &amp; Lyrics Cache
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-300">
              Evicts orphaned track metadata (&gt;30 days), prunes LRU lyrics,
              and runs SQLite VACUUM. Preserves accounts, settings, and Liked
              Across Platforms.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void runClearCache()}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          <Trash2 className="h-3.5 w-3.5" />
          {busyAction === "storage:clear" ? "Clearing..." : "Clear Cache"}
        </button>
      </section>

      {/* Privacy & Security Summary (NFR-04) */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          <h3 className="text-sm font-medium text-white">
            Privacy &amp; Security Architecture
          </h3>
        </div>
        <ul className="mt-2.5 flex flex-col gap-1.5 text-xs text-slate-300">
          <li>
            • <strong className="text-slate-100">Windows DPAPI Vault:</strong>{" "}
            All OAuth tokens &amp; trimmed session cookies are encrypted in
            Windows Credential Manager — never stored in plain text.
          </li>
          <li>
            • <strong className="text-slate-100">Zero-Disk DXGI Capture:</strong>{" "}
            Liquid Glass desktop frames stay strictly in volatile RAM/VRAM and
            are never written to disk or transmitted over the network.
          </li>
          <li>
            • <strong className="text-slate-100">Local-First SQLite WAL:</strong>{" "}
            Playlists, queue history, and settings remain 100% on your PC under{" "}
            <code className="font-mono text-slate-200">%LOCALAPPDATA%</code>.
          </li>
        </ul>
      </section>

      {/* Danger Zone: Factory Reset */}
      <section className="rounded-xl border border-rose-500/35 bg-rose-950/25 p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <h3 className="text-sm font-semibold text-rose-200">
                Factory Reset
              </h3>
              <p className="mt-0.5 text-[11px] text-rose-200/80">
                Permanently deletes all DPAPI credentials, connected accounts,
                playlists, queue history, and custom hotkeys, restoring factory
                defaults.
              </p>
            </div>
          </div>

          {!confirmingReset ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => setConfirmingReset(true)}
              className="shrink-0 cursor-pointer rounded-lg border border-rose-500/50 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
            >
              Factory Reset
            </button>
          ) : (
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmingReset(false)}
                className="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  setConfirmingReset(false);
                  void runFactoryReset();
                }}
                className="cursor-pointer rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
              >
                {busyAction === "storage:reset"
                  ? "Resetting..."
                  : "Confirm Permanent Reset"}
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
