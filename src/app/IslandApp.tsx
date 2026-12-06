import { useEffect, useRef } from "react";
import { DynamicIsland } from "../components/island/DynamicIsland";
import { subscribeEvent } from "../ipc";
import { useUiStore } from "../store";
import { EVENT_ISLAND_SYSTEM } from "../types";

export function IslandApp() {
  const toastTimerRef = useRef<number | null>(null);
  const setEcoModeActive = useUiStore((s) => s.setEcoModeActive);
  const setSystemNotice = useUiStore((s) => s.setSystemNotice);
  const setIslandState = useUiStore((s) => s.setIslandState);
  const setSearchFocused = useUiStore((s) => s.setSearchFocused);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    subscribeEvent(EVENT_ISLAND_SYSTEM, (evt) => {
      switch (evt.kind) {
        case "GLASS_MODE_FALLBACK":
          setEcoModeActive(evt.severity === "WARN");
          break;
        case "FULLSCREEN_ENTER":
          setSearchFocused(false);
          setIslandState("COMPACT");
          break;
        case "FULLSCREEN_EXIT":
          break;
        case "SPLIT_PILL_TOAST":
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
        case "FOCUS_SEARCH":
          useUiStore.getState().openPanel("SEARCH");
          break;
        case "TOGGLE_LYRICS":
          useUiStore.getState().openPanel("LYRICS");
          break;
        case "TOGGLE_ISLAND":
          break;
      }
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Running in browser dev mode without Tauri runtime
      });

    return () => {
      disposed = true;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (unlisten) {
        unlisten();
      }
    };
  }, [setEcoModeActive, setIslandState, setSearchFocused, setSystemNotice]);

  return (
    <div className="flex h-[280px] w-[560px] items-start justify-center overflow-hidden bg-transparent pt-[6px] select-none">
      <DynamicIsland />
    </div>
  );
}
