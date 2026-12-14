import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  FolderPlus,
  LayoutGrid,
  Plus,
  Search,
  X,
} from "lucide-react";
import { pushNotchHudEvent, useAppsStore, useUiStore } from "../../store";
import { filterAppsByQuery, getAppMonogram } from "../../utils/appsLogic";

interface AppsPanelProps {
  primaryColor: string;
  secondaryColor: string;
  onCollapse: () => void;
  onInputFocusChange: (focused: boolean) => void;
}

export function AppsPanel({
  primaryColor,
  secondaryColor,
  onCollapse,
  onInputFocusChange,
}: AppsPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [showInstalled, setShowInstalled] = useState(false);
  const [installedQuery, setInstalledQuery] = useState("");

  const pinnedApps = useAppsStore((s) => s.pinnedApps);
  const installedApps = useAppsStore((s) => s.installedApps);
  const scanningInstalled = useAppsStore((s) => s.scanningInstalled);
  const browseAndPinApp = useAppsStore((s) => s.browseAndPinApp);
  const scanInstalledApps = useAppsStore((s) => s.scanInstalledApps);
  const refreshPinnedAppIcons = useAppsStore((s) => s.refreshPinnedAppIcons);
  const pinDiscoveredApp = useAppsStore((s) => s.pinDiscoveredApp);
  const removePinnedApp = useAppsStore((s) => s.removePinnedApp);
  const movePinnedApp = useAppsStore((s) => s.movePinnedApp);
  const launchApp = useAppsStore((s) => s.launchApp);
  const themeMode = useUiStore((s) => s.themeMode);
  const isLight = themeMode === "light";

  useEffect(() => {
    void refreshPinnedAppIcons();
  }, [refreshPinnedAppIcons]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 25);
    return () => window.clearTimeout(id);
  }, []);

  const filteredPinned = useMemo(
    () => filterAppsByQuery(pinnedApps, query),
    [pinnedApps, query],
  );

  const filteredInstalled = useMemo(
    () => filterAppsByQuery(installedApps, installedQuery).slice(0, 40),
    [installedApps, installedQuery],
  );

  const pinnedPathSet = useMemo(
    () => new Set(pinnedApps.map((a) => a.path.trim().toLowerCase())),
    [pinnedApps],
  );

  const handleOpenInstalled = () => {
    const next = !showInstalled;
    setShowInstalled(next);
    if (next && installedApps.length === 0) {
      void scanInstalledApps();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && filteredPinned.length > 0) {
      event.preventDefault();
      const top = filteredPinned[0];
      if (top) {
        void launchApp(top).then((ok) => {
          if (ok) {
            pushNotchHudEvent({
              kind: "app_launch",
              title: top.name,
              detail: top.name,
            });
            onCollapse();
          }
        });
      }
    }
  };

  const cardCls = isLight
    ? "border-slate-900/[0.09] bg-slate-900/[0.045] hover:border-slate-900/20 hover:bg-slate-900/[0.09]"
    : "border-white/10 bg-white/[0.045] hover:border-white/25 hover:bg-white/[0.11]";
  const iconBoxCls = isLight
    ? "border-slate-900/[0.09] bg-white/80 shadow-xs"
    : "border-white/[0.08] bg-white/[0.06]";
  const actionChipCls = isLight
    ? "bg-slate-900/[0.08] text-slate-800 hover:bg-slate-900/[0.14]"
    : "bg-white/10 text-white/90 hover:bg-white/18";

  return (
    <div className="relative flex h-full flex-col gap-2">
      {/* Top Bar: Filter Input + Browse + Installed */}
      <div className="flex items-center gap-1.5">
        <div
          className={`flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-full border px-2.5 ${
            isLight
              ? "border-slate-900/12 bg-slate-900/[0.05]"
              : "border-white/15 bg-white/10"
          }`}
        >
          <Search
            className={`h-3 w-3 shrink-0 ${
              isLight ? "text-slate-500" : "text-white/55"
            }`}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            placeholder="Search pinned apps (Enter to launch)..."
            aria-label="Filter pinned apps"
            onFocus={() => onInputFocusChange(true)}
            onBlur={() => onInputFocusChange(false)}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            className={`min-w-0 flex-1 bg-transparent text-xs outline-none ${
              isLight
                ? "text-slate-900 placeholder-slate-500"
                : "text-white placeholder-white/45"
            }`}
          />
        </div>

        <button
          type="button"
          onClick={() => void browseAndPinApp()}
          title="Browse .exe or .lnk"
          className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10px] font-medium transition-colors ${actionChipCls}`}
        >
          <FolderPlus className="h-3 w-3" />
          <span>Browse</span>
        </button>

        <button
          type="button"
          onClick={handleOpenInstalled}
          style={showInstalled ? { backgroundColor: primaryColor } : undefined}
          className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10px] font-semibold transition-colors ${
            showInstalled
              ? "text-slate-950"
              : isLight
                ? "bg-slate-900/[0.10] text-slate-900 hover:bg-slate-900/[0.16]"
                : "bg-white/12 text-white hover:bg-white/20"
          }`}
        >
          <Plus className="h-3 w-3" />
          <span>Installed</span>
        </button>
      </div>

      {/* Installed Start Menu Apps Popover */}
      {showInstalled ? (
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] p-2">
          <div className="flex items-center gap-1.5">
            <Search className="h-3 w-3 text-white/55" />
            <input
              type="text"
              autoFocus
              value={installedQuery}
              placeholder="Search Start Menu apps (VS Code, Chrome, Discord...)"
              aria-label="Search installed apps"
              onFocus={() => onInputFocusChange(true)}
              onBlur={() => onInputFocusChange(false)}
              onChange={(e) => setInstalledQuery(e.target.value)}
              className="h-6 min-w-0 flex-1 bg-transparent text-[11px] text-white placeholder-white/45 outline-none"
            />
            <button
              type="button"
              onClick={() => setShowInstalled(false)}
              aria-label="Close installed apps"
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/60 hover:bg-white/12 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto pr-1">
            {scanningInstalled ? (
              <p className="py-6 text-center text-[11px] text-white/55">
                Scanning Start Menu shortcuts...
              </p>
            ) : filteredInstalled.length === 0 ? (
              <p className="py-6 text-center text-[11px] text-white/50">
                No matching Start Menu apps found.
              </p>
            ) : (
              <ul className="grid w-full grid-cols-5 gap-2.5">
                {filteredInstalled.map((app) => {
                  const alreadyPinned = pinnedPathSet.has(
                    app.path.trim().toLowerCase(),
                  );
                  return (
                    <li key={app.path} className="min-w-0">
                      <button
                        type="button"
                        disabled={alreadyPinned}
                        onClick={() => void pinDiscoveredApp(app)}
                        className={`relative flex w-full min-w-0 cursor-pointer flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-center transition-colors ${
                          alreadyPinned
                            ? "border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                            : "border-white/10 bg-white/[0.04] text-white/90 hover:border-white/25 hover:bg-white/12"
                        }`}
                      >
                        <div className="mx-auto flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/[0.08] bg-white/[0.06]">
                          <span
                            style={{
                              background: alreadyPinned
                                ? "rgba(52, 211, 153, 0.25)"
                                : `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`,
                            }}
                            className={`flex h-6 w-6 items-center justify-center rounded-md text-xs leading-none font-semibold ${
                              alreadyPinned ? "text-emerald-200" : "text-slate-950"
                            }`}
                          >
                            {alreadyPinned ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              getAppMonogram(app.name)
                            )}
                          </span>
                        </div>
                        <span className="mt-1.5 w-full truncate px-0.5 text-center text-[11px] leading-tight font-medium">
                          {app.name}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : (
        /* Frosted Glass App Grid — symmetrical 5-column cards aligned edge-to-edge with search bar */
        <div className="flex-1 overflow-y-auto px-0">
          {filteredPinned.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-white/[0.02] text-center text-white/55">
              <LayoutGrid className="h-5 w-5 opacity-60" />
              <p className="text-xs font-medium text-white/80">
                Pin your favorite Windows apps
              </p>
              <p className="text-[10px]">
                Click <strong>+ Installed</strong> for 1-click Start Menu apps or{" "}
                <strong>Browse</strong> for any .exe.
              </p>
            </div>
          ) : (
            <div className="grid w-full grid-cols-5 gap-2.5">
              {filteredPinned.map((app, idx) => (
                <div
                  key={app.id}
                  className={`group relative flex min-w-0 flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-center transition-all hover:-translate-y-0.5 ${cardCls}`}
                >
                  {/* Strictly absolute hover controls so icon & label stay dead-center */}
                  <div className="pointer-events-none absolute top-1.5 right-1.5 left-1.5 z-10 flex items-center justify-between opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
                    <div className="flex items-center gap-0.5">
                      {idx > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            movePinnedApp(app.id, -1);
                          }}
                          title="Move left"
                          aria-label={`Move ${app.name} left`}
                          className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full bg-slate-950/75 text-white/80 hover:text-white"
                        >
                          <ChevronLeft className="h-2.5 w-2.5" />
                        </button>
                      )}
                      {idx < filteredPinned.length - 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            movePinnedApp(app.id, 1);
                          }}
                          title="Move right"
                          aria-label={`Move ${app.name} right`}
                          className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full bg-slate-950/75 text-white/80 hover:text-white"
                        >
                          <ChevronRight className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removePinnedApp(app.id);
                      }}
                      title="Unpin app"
                      aria-label={`Remove ${app.name}`}
                      className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full bg-slate-950/75 text-white/75 hover:bg-rose-500/80 hover:text-white"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      void launchApp(app).then((ok) => {
                        if (ok) {
                          pushNotchHudEvent({
                            kind: "app_launch",
                            title: app.name,
                            detail: app.name,
                          });
                          onCollapse();
                        }
                      });
                    }}
                    className="flex w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-2 text-center"
                  >
                    <div
                      className={`relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border ${iconBoxCls}`}
                    >
                      {app.iconDataUrl ? (
                        <img
                          src={app.iconDataUrl}
                          alt={app.name}
                          className="pointer-events-none block h-7 w-7 object-contain select-none"
                        />
                      ) : (
                        <span
                          style={{
                            background: `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`,
                          }}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-xs leading-none font-semibold text-slate-950"
                        >
                          {getAppMonogram(app.name)}
                        </span>
                      )}
                    </div>
                    <span
                      className={`w-full truncate text-center text-[11px] leading-tight font-medium ${
                        isLight ? "text-slate-900" : "text-white/90"
                      }`}
                    >
                      {app.name}
                    </span>
                  </button>
                </div>
              ))}
              {filteredPinned.length < 5 && !query.trim() && (
                <button
                  type="button"
                  onClick={() => void browseAndPinApp()}
                  className={`flex min-w-0 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-2 py-2.5 text-center transition-colors ${
                    isLight
                      ? "border-slate-900/16 bg-slate-900/[0.025] text-slate-600 hover:border-slate-900/30 hover:bg-slate-900/[0.06] hover:text-slate-900"
                      : "border-white/16 bg-white/[0.02] text-white/60 hover:border-white/30 hover:bg-white/[0.06] hover:text-white"
                  }`}
                >
                  <div
                    className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-dashed ${
                      isLight
                        ? "border-slate-900/15 bg-white/60"
                        : "border-white/15 bg-white/[0.03]"
                    }`}
                  >
                    <Plus className="h-4 w-4" strokeWidth={2} />
                  </div>
                  <span className="w-full truncate text-center text-[11px] leading-tight font-medium">
                    Pin App
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
