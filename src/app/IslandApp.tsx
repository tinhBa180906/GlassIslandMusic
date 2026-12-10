import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { DynamicIsland } from "../components/island/DynamicIsland";
import { classifySystemEventToSplitPill } from "../components/island/splitPillLogic";
import {
  EVENT_MEDIA_STATE,
  EVENT_TASKBAR_STATE,
  getTaskbarState,
  setIslandAnchor,
  subscribeEvent,
  type SystemMediaState,
  type TaskbarState,
} from "../ipc";
import {
  EVENT_NOTCH_HUD,
  pushNotchHudEvent,
  useMediaStore,
  useProductivityV2Store,
  useShelfStore,
  useUiStore,
  type NotchHudPayload,
} from "../store";
import {
  EVENT_CLIPBOARD_CHANGED,
  EVENT_ISLAND_SYSTEM,
} from "../types";

export function IslandApp() {
  const toastTimerRef = useRef<number | null>(null);
  const setEcoModeActive = useUiStore((s) => s.setEcoModeActive);
  const setSystemNotice = useUiStore((s) => s.setSystemNotice);
  const setIslandState = useUiStore((s) => s.setIslandState);
  const setSearchFocused = useUiStore((s) => s.setSearchFocused);
  const notchStyle = useUiStore((s) => s.notchStyle);
  const dockEdge = useUiStore((s) => s.dockEdge);
  const edgeOffsetRatio = useUiStore((s) => s.edgeOffsetRatio);
  const floatingPos = useUiStore((s) => s.floatingPos);
  const setTaskbarState = useUiStore((s) => s.setTaskbarState);

  const hydrateMedia = useMediaStore((s) => s.hydrate);
  const applyMediaState = useMediaStore((s) => s.applyMediaState);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    void hydrateMedia();
    void useProductivityV2Store.getState().hydrateReminders();

    const register = <T extends Promise<() => void>>(promise: T) => {
      promise
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlisteners.push(fn);
          }
        })
        .catch(() => {
          // Running in browser dev mode without Tauri runtime
        });
    };

    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      register(
        listen<SystemMediaState>(EVENT_MEDIA_STATE, (event) => {
          applyMediaState(event.payload);
        }),
      );
      register(
        listen<NotchHudPayload>(EVENT_NOTCH_HUD, (event) => {
          pushNotchHudEvent(event.payload);
        }),
      );
      register(
        listen<TaskbarState>(EVENT_TASKBAR_STATE, (event) => {
          setTaskbarState(event.payload);
        }),
      );
      void getTaskbarState()
        .then((tb) => {
          if (!disposed) setTaskbarState(tb);
        })
        .catch(() => {});
    }

    register(
      subscribeEvent(EVENT_CLIPBOARD_CHANGED, (item) => {
        useProductivityV2Store.getState().prependClipboardItem(item);
      }),
    );

    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      register(
        getCurrentWebview().onDragDropEvent((event) => {
          const shelf = useShelfStore.getState();
          if (event.payload.type === "over" || event.payload.type === "enter") {
            shelf.setDragHovering(true);
          } else if (event.payload.type === "drop") {
            shelf.setDragHovering(false);
            if (event.payload.paths.length > 0) {
              const count = event.payload.paths.length;
              void shelf.addFilePaths(event.payload.paths);
              pushNotchHudEvent({
                kind: "shelf",
                title: `+${count} File${count > 1 ? "s" : ""} Ready`,
              });
              useUiStore.getState().openPanel("SHELF");
            }
          } else {
            shelf.setDragHovering(false);
          }
        }),
      );
    }

    register(
      subscribeEvent(EVENT_ISLAND_SYSTEM, (evt) => {
        switch (evt.kind) {
          case "GLASS_MODE_FALLBACK": {
            setEcoModeActive(evt.severity === "WARN" || evt.severity === "ERROR");
            const pill = classifySystemEventToSplitPill(evt);
            if (pill) {
              useUiStore.getState().triggerSplitActivity(pill);
            }
            break;
          }
          case "FULLSCREEN_ENTER":
            setSearchFocused(false);
            setIslandState("COMPACT");
            break;
          case "FULLSCREEN_EXIT":
            break;
          case "SPLIT_PILL_TOAST": {
            const pill = classifySystemEventToSplitPill(evt);
            if (pill) {
              useUiStore.getState().triggerSplitActivity(pill);
            }
            if (evt.message) {
              setSystemNotice(evt.message);
              if (toastTimerRef.current !== null) {
                window.clearTimeout(toastTimerRef.current);
              }
              toastTimerRef.current = window.setTimeout(() => {
                setSystemNotice(null);
                toastTimerRef.current = null;
              }, 3500);
            }
            break;
          }
          case "FOCUS_SEARCH":
          case "FOCUS_COMMAND":
            useUiStore.getState().openPanel("APPS");
            useUiStore.getState().setSearchFocused(true);
            break;
          case "TOGGLE_LYRICS": {
            const ui = useUiStore.getState();
            if (ui.islandState === "EXTENDED" && ui.activePanel === "LYRICS") {
              ui.setSearchFocused(false);
              ui.setIslandState("COMPACT");
            } else {
              ui.openPanel("LYRICS");
            }
            break;
          }
          case "TOGGLE_ISLAND":
            break;
        }
      }),
    );

    return () => {
      disposed = true;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, [
    applyMediaState,
    hydrateMedia,
    setEcoModeActive,
    setIslandState,
    setSearchFocused,
    setSystemNotice,
  ]);

  useEffect(() => {
    void setIslandAnchor(
      dockEdge,
      edgeOffsetRatio,
      floatingPos !== null,
      floatingPos?.xRatio ?? 0.5,
      floatingPos?.yRatio ?? 0.04,
    )
      .then((tb) => setTaskbarState(tb))
      .catch(() => {});
  }, [dockEdge, edgeOffsetRatio, floatingPos, setTaskbarState]);

  const alignClass = (() => {
    if (floatingPos !== null) {
      return "items-center justify-center";
    }
    if (dockEdge === "left") {
      return `items-center justify-start ${notchStyle === "docked" ? "pl-0" : "pl-[6px]"}`;
    }
    if (dockEdge === "right") {
      return `items-center justify-end ${notchStyle === "docked" ? "pr-0" : "pr-[6px]"}`;
    }
    const horiz =
      edgeOffsetRatio < 0.3
        ? "justify-start px-3"
        : edgeOffsetRatio > 0.7
          ? "justify-end px-3"
          : "justify-center";
    if (dockEdge === "bottom") {
      return `items-end pb-0 ${horiz}`;
    }
    return `items-start ${notchStyle === "docked" ? "pt-0" : "pt-[6px]"} ${horiz}`;
  })();

  return (
    <div
      className={`pointer-events-none flex h-[360px] w-[600px] overflow-hidden bg-transparent select-none ${alignClass}`}
    >
      <DynamicIsland />
    </div>
  );
}
