import { useEffect } from "react";
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  HardDrive,
  Keyboard,
  Palette,
  Radio,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { AccountsTab } from "../components/settings/AccountsTab";
import { AppearanceTab } from "../components/settings/AppearanceTab";
import { HotkeysTab } from "../components/settings/HotkeysTab";
import { NotchHudTab } from "../components/settings/NotchHudTab";
import { StorageTab } from "../components/settings/StorageTab";
import { SystemControlsTab } from "../components/settings/SystemControlsTab";
import { useSettingsStore, type SettingsTabId } from "../store";

const NAV_ITEMS: ReadonlyArray<{
  id: SettingsTabId;
  label: string;
}> = [
  { id: "ACCOUNTS", label: "Media & Sync" },
  { id: "APPEARANCE", label: "Appearance" },
  { id: "NOTCH_HUD", label: "Notch & HUD" },
  { id: "SYSTEM", label: "System & Controls" },
  { id: "HOTKEYS", label: "Global Hotkeys" },
  { id: "STORAGE", label: "Storage & Privacy" },
];

function StudioVinylEmblem() {
  return (
    <svg
      viewBox="0 0 36 36"
      aria-hidden="true"
      className="h-8 w-8 shrink-0 drop-shadow-[0_4px_12px_rgba(139,92,246,0.35)]"
    >
      <defs>
        <linearGradient id="studio-emblem-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#131A2E" />
          <stop offset="100%" stopColor="#090D18" />
        </linearGradient>
        <linearGradient id="studio-emblem-ring" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="52%" stopColor="#8B5CF6" />
          <stop offset="100%" stopColor="#FF3B5C" />
        </linearGradient>
      </defs>
      <rect
        x="1"
        y="1"
        width="34"
        height="34"
        rx="9"
        fill="url(#studio-emblem-bg)"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth="1"
      />
      <rect x="12" y="4.5" width="12" height="2.4" rx="1.2" fill="rgba(255,255,255,0.28)" />
      <circle
        cx="18"
        cy="19.5"
        r="10.2"
        fill="#080B14"
        stroke="rgba(255,255,255,0.12)"
        strokeWidth="0.9"
      />
      <circle
        cx="18"
        cy="19.5"
        r="5.2"
        fill="#0B1120"
        stroke="url(#studio-emblem-ring)"
        strokeWidth="1.5"
      />
      <rect x="15.2" y="18" width="1.2" height="3" rx="0.6" fill="#7DD3FC" />
      <rect x="17.4" y="16.5" width="1.2" height="6" rx="0.6" fill="#FFFFFF" />
      <rect x="19.6" y="17.8" width="1.2" height="3.4" rx="0.6" fill="#F472B6" />
    </svg>
  );
}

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
    <main className="relative flex h-screen w-screen overflow-hidden bg-[#070910] text-slate-100 select-none">
      {/* Subtle Ambient Studio Aurora Light Pools */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div
          className="absolute -top-28 left-16 h-80 w-80 rounded-full opacity-[0.13] blur-[95px]"
          style={{
            background: "radial-gradient(circle, #8B5CF6 0%, transparent 70%)",
          }}
        />
        <div
          className="absolute right-8 -bottom-24 h-80 w-80 rounded-full opacity-[0.11] blur-[100px]"
          style={{
            background: "radial-gradient(circle, #38BDF8 0%, transparent 70%)",
          }}
        />
        <div
          className="absolute top-1/2 left-1/3 h-64 w-64 rounded-full opacity-[0.06] blur-[90px]"
          style={{
            background: "radial-gradient(circle, #FF3B5C 0%, transparent 70%)",
          }}
        />
      </div>

      {/* Left Frosted Glass Sidebar */}
      <aside className="relative z-10 flex w-56 shrink-0 flex-col justify-between border-r border-white/[0.07] bg-white/[0.022] p-4 backdrop-blur-xl">
        <div>
          <div className="mb-6 flex items-center gap-2.5 px-1.5 pt-1">
            <StudioVinylEmblem />
            <div className="min-w-0">
              <h1 className="truncate text-[13.5px] font-semibold tracking-tight text-white">
                GlassIsland
              </h1>
              <p className="text-[10.5px] tracking-wide text-slate-400">
                Studio Preferences
              </p>
            </div>
          </div>

          <nav className="flex flex-col gap-1" aria-label="Settings sections">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-all ${
                    active
                      ? "bg-white/[0.08] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
                      : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100"
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-gradient-to-b from-violet-400 via-sky-300 to-rose-400"
                    />
                  )}
                  {item.id === "ACCOUNTS" && (
                    <Radio className="h-4 w-4 shrink-0 opacity-85" />
                  )}
                  {item.id === "APPEARANCE" && (
                    <Palette className="h-4 w-4 shrink-0 opacity-85" />
                  )}
                  {item.id === "NOTCH_HUD" && (
                    <BellRing className="h-4 w-4 shrink-0 opacity-85" />
                  )}
                  {item.id === "SYSTEM" && (
                    <SlidersHorizontal className="h-4 w-4 shrink-0 opacity-85" />
                  )}
                  {item.id === "HOTKEYS" && (
                    <Keyboard className="h-4 w-4 shrink-0 opacity-85" />
                  )}
                  {item.id === "STORAGE" && (
                    <HardDrive className="h-4 w-4 shrink-0 opacity-85" />
                  )}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.07] px-2 pt-3">
          <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 font-mono text-[10px] font-medium text-slate-300">
            v3.9.0
          </span>
          <span className="text-[10px] text-slate-500">Liquid Glass</span>
        </div>
      </aside>

      {/* Right Scrollable Studio Canvas */}
      <section className="relative z-10 flex flex-1 flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto px-7 py-6">
          <div className="mx-auto max-w-2xl">
            {activeTab === "ACCOUNTS" && <AccountsTab />}
            {activeTab === "APPEARANCE" && <AppearanceTab />}
            {activeTab === "NOTCH_HUD" && <NotchHudTab />}
            {activeTab === "SYSTEM" && <SystemControlsTab />}
            {activeTab === "HOTKEYS" && <HotkeysTab />}
            {activeTab === "STORAGE" && <StorageTab />}
          </div>
        </div>

        {/* Floating Frosted Micro-Toast (Zero Layout Shift) */}
        {(lastError || statusMessage) && (
          <div className="pointer-events-auto fixed right-6 bottom-5 z-30">
            {lastError ? (
              <div className="flex items-center gap-2 rounded-full border border-rose-400/35 bg-[#190c12]/90 px-3.5 py-2 text-xs text-rose-100 shadow-[0_12px_28px_rgba(0,0,0,0.55)] backdrop-blur-xl">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span className="max-w-xs truncate">{lastError.message}</span>
                <button
                  type="button"
                  onClick={clearFeedback}
                  aria-label="Dismiss error"
                  className="ml-1 cursor-pointer rounded-full p-0.5 text-rose-200/75 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-full border border-white/15 bg-[#0f1422]/90 px-3.5 py-2 text-xs text-slate-100 shadow-[0_12px_28px_rgba(0,0,0,0.55)] backdrop-blur-xl">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>{statusMessage}</span>
                <button
                  type="button"
                  onClick={clearFeedback}
                  aria-label="Dismiss notice"
                  className="ml-1 cursor-pointer rounded-full p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
