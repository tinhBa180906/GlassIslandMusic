import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  Cpu,
  HardDrive,
  Keyboard,
  Palette,
  Radio,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { AccountsTab } from "../components/settings/AccountsTab";
import { AppearanceTab } from "../components/settings/AppearanceTab";
import { AutomationTab } from "../components/settings/AutomationTab";
import { HotkeysTab } from "../components/settings/HotkeysTab";
import { NotchHudTab } from "../components/settings/NotchHudTab";
import { StorageTab } from "../components/settings/StorageTab";
import { SystemControlsTab } from "../components/settings/SystemControlsTab";
import { useSettingsStore, type SettingsTabId } from "../store";

interface NavItemSpec {
  id: SettingsTabId;
  label: string;
  description: string;
}

const NAV_GROUPS: ReadonlyArray<{
  group: string;
  items: ReadonlyArray<NavItemSpec>;
}> = [
  {
    group: "PERSONALIZE",
    items: [
      {
        id: "APPEARANCE",
        label: "Appearance",
        description:
          "Theme, glass material, music ambient glow, and notch visual effects.",
      },
      {
        id: "NOTCH_HUD",
        label: "Notch & Idle",
        description:
          "Silent Bar behavior, Ghost Dodge, dock tabs, and system micro-HUD overlays.",
      },
    ],
  },
  {
    group: "WORKSPACE",
    items: [
      {
        id: "ACCOUNTS",
        label: "Media & Sync",
        description:
          "System media sources, artwork palette sync, and live synced lyrics.",
      },
      {
        id: "AUTOMATION",
        label: "Automation & Displays",
        description:
          "Multi-monitor routing, fullscreen & IDE context rules, and Live Activities API.",
      },
    ],
  },
  {
    group: "SYSTEM",
    items: [
      {
        id: "SYSTEM",
        label: "System & Controls",
        description: "Launch at login, display positioning, and app updates.",
      },
      {
        id: "HOTKEYS",
        label: "Global Hotkeys",
        description: "System-wide keyboard shortcuts for playback and notch control.",
      },
      {
        id: "STORAGE",
        label: "Storage & Privacy",
        description: "Local cache maintenance, database footprint, and factory reset.",
      },
    ],
  },
];

const ALL_NAV_ITEMS: ReadonlyArray<NavItemSpec> = NAV_GROUPS.flatMap(
  (g) => g.items,
);

function StudioVinylEmblem() {
  return (
    <svg
      viewBox="0 0 36 36"
      aria-hidden="true"
      className="h-8 w-8 shrink-0 drop-shadow-[0_4px_12px_rgba(79,106,245,0.35)]"
    >
      <defs>
        <linearGradient
          id="studio-emblem-bg"
          x1="0%"
          y1="0%"
          x2="100%"
          y2="100%"
        >
          <stop offset="0%" stopColor="#131A2E" />
          <stop offset="100%" stopColor="#090D18" />
        </linearGradient>
        <linearGradient
          id="studio-emblem-ring"
          x1="0%"
          y1="0%"
          x2="100%"
          y2="100%"
        >
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="52%" stopColor="#4F6AF5" />
          <stop offset="100%" stopColor="#818CF8" />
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
      <rect
        x="12"
        y="4.5"
        width="12"
        height="2.4"
        rx="1.2"
        fill="rgba(255,255,255,0.28)"
      />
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
      <rect x="19.6" y="17.8" width="1.2" height="3.4" rx="0.6" fill="#A5B4FC" />
    </svg>
  );
}

function NavIcon({ id }: { id: SettingsTabId }) {
  const cls = "h-4 w-4 shrink-0 opacity-85";
  switch (id) {
    case "APPEARANCE":
      return <Palette className={cls} />;
    case "NOTCH_HUD":
      return <BellRing className={cls} />;
    case "ACCOUNTS":
      return <Radio className={cls} />;
    case "AUTOMATION":
      return <Cpu className={cls} />;
    case "SYSTEM":
      return <SlidersHorizontal className={cls} />;
    case "HOTKEYS":
      return <Keyboard className={cls} />;
    case "STORAGE":
      return <HardDrive className={cls} />;
  }
}

export function SettingsApp() {
  const activeTab = useSettingsStore((s) => s.activeTab);
  const statusMessage = useSettingsStore((s) => s.statusMessage);
  const lastError = useSettingsStore((s) => s.lastError);
  const setActiveTab = useSettingsStore((s) => s.setActiveTab);
  const hydrateAll = useSettingsStore((s) => s.hydrateAll);
  const clearFeedback = useSettingsStore((s) => s.clearFeedback);

  const [appVersion, setAppVersion] = useState<string>("v4.0.0");

  useEffect(() => {
    void hydrateAll();
    void getVersion()
      .then((ver) => {
        if (ver && ver.trim()) {
          setAppVersion(`v${ver.trim()}`);
        }
      })
      .catch(() => {});
  }, [hydrateAll]);

  const activeMeta: NavItemSpec = ALL_NAV_ITEMS.find(
    (item) => item.id === activeTab,
  ) ?? {
    id: "APPEARANCE",
    label: "Appearance",
    description:
      "Theme, glass material, music ambient glow, and notch visual effects.",
  };

  return (
    <main className="relative flex h-screen w-screen overflow-hidden bg-[#070910] text-slate-100 select-none">
      {/* Subtle Ambient Studio Aurora Light Pools */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div
          className="absolute -top-28 left-16 h-80 w-80 rounded-full opacity-[0.12] blur-[95px]"
          style={{
            background: "radial-gradient(circle, #4F6AF5 0%, transparent 70%)",
          }}
        />
        <div
          className="absolute right-8 -bottom-24 h-80 w-80 rounded-full opacity-[0.1] blur-[100px]"
          style={{
            background: "radial-gradient(circle, #38BDF8 0%, transparent 70%)",
          }}
        />
      </div>

      {/* Left Frosted Glass Sidebar */}
      <aside className="relative z-10 flex w-60 shrink-0 flex-col justify-between border-r border-white/[0.07] bg-white/[0.022] p-4 backdrop-blur-xl">
        <div className="min-h-0 overflow-y-auto pr-0.5">
          <div className="mb-5 flex items-center gap-2.5 px-1.5 pt-1">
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

          <nav className="flex flex-col gap-4" aria-label="Settings sections">
            {NAV_GROUPS.map((section) => (
              <div key={section.group} className="flex flex-col gap-1">
                <p className="px-3 pb-0.5 text-[10px] font-semibold tracking-wider text-white/45 uppercase">
                  {section.group}
                </p>
                {section.items.map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`relative flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-all ${
                        active
                          ? "bg-white/[0.09] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
                          : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100"
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute top-2 bottom-2 left-0 w-[2.5px] rounded-r-full bg-[#4F6AF5]"
                        />
                      )}
                      <NavIcon id={item.id} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.07] px-2 pt-3">
          <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 font-mono text-[10px] font-medium text-slate-300">
            {appVersion}
          </span>
          <span className="text-[10px] text-slate-500">Liquid Glass</span>
        </div>
      </aside>

      {/* Right Scrollable Studio Canvas with Sticky Section Header */}
      <section className="relative z-10 flex flex-1 flex-col overflow-hidden">
        <header className="sticky top-0 z-20 shrink-0 border-b border-white/[0.07] bg-[#070910]/80 px-7 py-4 backdrop-blur-xl">
          <div className="mx-auto max-w-2xl">
            <h2 className="text-[15px] font-semibold tracking-tight text-white">
              {activeMeta.label}
            </h2>
            <p className="mt-0.5 text-[11.5px] text-slate-400">
              {activeMeta.description}
            </p>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-7 py-6">
          <div className="mx-auto max-w-2xl">
            {activeTab === "APPEARANCE" && <AppearanceTab />}
            {activeTab === "NOTCH_HUD" && <NotchHudTab />}
            {activeTab === "ACCOUNTS" && <AccountsTab />}
            {activeTab === "AUTOMATION" && <AutomationTab />}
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
