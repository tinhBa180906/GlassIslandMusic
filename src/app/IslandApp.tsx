import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { pingBackend, subscribeEvent, updateIslandBounds } from "../ipc";
import { EVENT_ISLAND_SYSTEM } from "../types";

const ISLAND_SPRING = {
  type: "spring" as const,
  stiffness: 380,
  damping: 28,
  mass: 0.9,
};

export function IslandApp() {
  const pillRef = useRef<HTMLDivElement | null>(null);
  const [backendVersion, setBackendVersion] = useState<string | null>(null);
  const [clickCount, setClickCount] = useState(0);
  const [needsFocus, setNeedsFocus] = useState(false);
  const [ecoFallbackActive, setEcoFallbackActive] = useState(false);

  const reportBounds = useCallback((focusRequested: boolean) => {
    const el = pillRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    updateIslandBounds({
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      needs_focus: focusRequested,
    }).catch(() => {
      // Running in browser dev mode without Tauri runtime
    });
  }, []);

  useEffect(() => {
    let active = true;
    pingBackend()
      .then((res) => {
        if (active) {
          setBackendVersion(res.app_version);
        }
      })
      .catch(() => {
        // Running in browser dev mode without Tauri runtime
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    subscribeEvent(EVENT_ISLAND_SYSTEM, (evt) => {
      if (evt.kind === "GLASS_MODE_FALLBACK") {
        setEcoFallbackActive(evt.severity === "WARN");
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
      if (unlisten) {
        unlisten();
      }
    };
  }, []);

  useEffect(() => {
    reportBounds(needsFocus);
    const el = pillRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      reportBounds(needsFocus);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [needsFocus, reportBounds]);

  return (
    <div className="flex h-[280px] w-[560px] items-start justify-center bg-transparent pt-2">
      <motion.div
        ref={pillRef}
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={ISLAND_SPRING}
        onClick={() => setClickCount((c) => c + 1)}
        className="flex h-[36px] w-[220px] cursor-pointer items-center justify-between rounded-full border border-white/20 bg-slate-950/75 px-3 text-xs font-medium text-white shadow-lg"
      >
        <span
          className={`h-2 w-2 rounded-full ${ecoFallbackActive ? "bg-amber-400" : "bg-emerald-400"}`}
          aria-hidden="true"
        />
        <span className="truncate tracking-tight">
          GlassIsland {backendVersion ? `v${backendVersion}` : ""} ({clickCount})
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setNeedsFocus((prev) => !prev);
          }}
          title="Toggle focusable mode (FR-A03 test)"
          className="rounded-full border border-white/20 px-1.5 py-0.5 text-[10px] text-white/80 hover:bg-white/15"
        >
          {needsFocus ? "FOC" : "NF"}
        </button>
      </motion.div>
    </div>
  );
}
