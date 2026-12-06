import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { pingBackend } from "../ipc/system";

const ISLAND_SPRING = {
  type: "spring" as const,
  stiffness: 380,
  damping: 28,
  mass: 0.9,
};

export function IslandApp() {
  const [backendVersion, setBackendVersion] = useState<string | null>(null);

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

  return (
    <div className="flex h-[280px] w-[560px] items-start justify-center bg-transparent pt-2">
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={ISLAND_SPRING}
        className="flex h-[36px] w-[220px] items-center justify-between rounded-full border border-white/20 bg-slate-950/75 px-3 text-xs font-medium text-white shadow-lg"
      >
        <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
        <span className="truncate tracking-tight">GlassIsland Music</span>
        <span className="text-[10px] text-white/60">
          {backendVersion ? `v${backendVersion}` : "scaffold"}
        </span>
      </motion.div>
    </div>
  );
}
