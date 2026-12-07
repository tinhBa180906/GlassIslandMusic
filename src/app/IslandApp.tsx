import { useEffect, useRef } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { DynamicIsland } from "../components/island/DynamicIsland";
import { classifySystemEventToSplitPill } from "../components/island/splitPillLogic";
import { subscribeEvent } from "../ipc";
import {
  usePlaybackStore,
  useProductivityV2Store,
  useShelfStore,
  useUiStore,
} from "../store";
import {
  EVENT_CLIPBOARD_CHANGED,
  EVENT_ISLAND_SYSTEM,
  EVENT_PLAYBACK_STATE,
  EVENT_QUEUE_UPDATED,
} from "../types";

export function IslandApp() {
  const toastTimerRef = useRef<number | null>(null);
  const setEcoModeActive = useUiStore((s) => s.setEcoModeActive);
  const setSystemNotice = useUiStore((s) => s.setSystemNotice);
  const setIslandState = useUiStore((s) => s.setIslandState);
  const setSearchFocused = useUiStore((s) => s.setSearchFocused);
  const notchStyle = useUiStore((s) => s.notchStyle);

  const hydratePlayback = usePlaybackStore((s) => s.hydrate);
  const applySnapshot = usePlaybackStore((s) => s.applySnapshot);
  const applyQueue = usePlaybackStore((s) => s.applyQueue);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    void hydratePlayback();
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

    register(
      subscribeEvent(EVENT_PLAYBACK_STATE, (snapshot) => {
        applySnapshot(snapshot);
      }),
    );

    register(
      subscribeEvent(EVENT_QUEUE_UPDATED, (queueEvent) => {
        applyQueue(queueEvent);
      }),
    );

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
              void shelf.addFilePaths(event.payload.paths);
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
            useUiStore.getState().openPanel("SEARCH");
            useUiStore.getState().setSearchFocused(true);
            break;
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
    applyQueue,
    applySnapshot,
    hydratePlayback,
    setEcoModeActive,
    setIslandState,
    setSearchFocused,
    setSystemNotice,
  ]);

  return (
    <div
      className={`flex h-[360px] w-[600px] items-start justify-center overflow-hidden bg-transparent select-none ${
        notchStyle === "docked" ? "pt-0" : "pt-[6px]"
      }`}
    >
      <DynamicIsland />
    </div>
  );
}
