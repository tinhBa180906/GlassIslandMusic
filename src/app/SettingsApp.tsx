import { useEffect } from "react";
import {
  AlertCircle,
  CheckCircle2,
  HardDrive,
  Keyboard,
  Palette,
  UserCircle2,
  X,
} from "lucide-react";
import { AccountsTab } from "../components/settings/AccountsTab";
import { AppearanceTab } from "../components/settings/AppearanceTab";
import { HotkeysTab } from "../components/settings/HotkeysTab";
import { StorageTab } from "../components/settings/StorageTab";
import { useSettingsStore, type SettingsTabId } from "../store";

const NAV_ITEMS: ReadonlyArray<{
  id: SettingsTabId;
  label: string;
}> = [
  { id: "ACCOUNTS", label: "Accounts & Library" },
  { id: "APPEARANCE", label: "Appearance" },
  { id: "HOTKEYS", label: "Global Hotkeys" },
  { id: "STORAGE", label: "Storage & Privacy" },
];

export function SettingsApp() {
  const activeTab = useSettingsStore((s) => s.activeTab);
  const statusMessage = useSettingsStore((s) => s.statusMessage);
  const lastError = useSettingsStore((s) => s.lastError);
  const setActiveTab = useSettingsStore((s) => s.setActiveTab);
  const hydrateAll = useSettingsStore((s) => s.hydrateAll);
  const clearFeedback = useSettingsStore((s) => s.clearFeedback);

  useEffect(() => {
    void hydrateAll();
  }, [hydrateAll]);

  return (
    <main className="flex h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 select-none">
      {/* Left Navigation Sidebar */}
      <aside className="flex w-52 shrink-0 flex-col justify-between border-r border-slate-800/90 bg-slate-900/70 p-4">
        <div>
          <div className="mb-5 px-2">
            <h1 className="text-sm font-semibold tracking-tight text-white">
              GlassIsland Music
            </h1>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Desktop Settings
            </p>
          </div>

          <nav className="flex flex-col gap-1" aria-label="Settings sections">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                    active
                      ? "bg-sky-500/20 text-white ring-1 ring-sky-400/30"
                      : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
                  }`}
                >
                  {item.id === "ACCOUNTS" && (
                    <UserCircle2 className="h-4 w-4 shrink-0" />
                  )}
                  {item.id === "APPEARANCE" && (
                    <Palette className="h-4 w-4 shrink-0" />
                  )}
                  {item.id === "HOTKEYS" && (
                    <Keyboard className="h-4 w-4 shrink-0" />
                  )}
                  {item.id === "STORAGE" && (
                    <HardDrive className="h-4 w-4 shrink-0" />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-slate-800 pt-3 px-2">
          <span className="inline-flex items-center rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
            v0.1.0 · Milestone 3
          </span>
        </div>
      </aside>

      {/* Right Scrollable Detail Pane */}
      <section className="flex flex-1 flex-col overflow-hidden">
        {(lastError || statusMessage) && (
          <div className="border-b border-slate-800 px-6 py-2.5">
            {lastError ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-200">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{lastError.message}</span>
                </div>
                <button
                  type="button"
                  onClick={clearFeedback}
                  aria-label="Dismiss error"
                  className="cursor-pointer rounded p-0.5 hover:bg-rose-500/25"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{statusMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={clearFeedback}
                  aria-label="Dismiss notice"
                  className="cursor-pointer rounded p-0.5 hover:bg-emerald-500/25"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6">
          {activeTab === "ACCOUNTS" && <AccountsTab />}
          {activeTab === "APPEARANCE" && <AppearanceTab />}
          {activeTab === "HOTKEYS" && <HotkeysTab />}
          {activeTab === "STORAGE" && <StorageTab />}
        </div>
      </section>
    </main>
  );
}
