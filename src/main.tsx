import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { IslandApp } from "./app/IslandApp";
import { SettingsApp } from "./app/SettingsApp";
import "./styles/index.css";

type WindowTarget = "island" | "settings";

function resolveWindowTarget(): WindowTarget {
  try {
    const label = getCurrentWindow().label;
    if (label === "settings") {
      return "settings";
    }
    if (label === "island") {
      return "island";
    }
  } catch {
    // Fallback to query string when running outside Tauri WebView2 (e.g., Vite browser preview)
  }

  const params = new URLSearchParams(window.location.search);
  return params.get("window") === "settings" ? "settings" : "island";
}

const target = resolveWindowTarget();
document.documentElement.classList.add(
  target === "island" ? "island-window" : "settings-window",
);

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      {target === "settings" ? <SettingsApp /> : <IslandApp />}
    </StrictMode>,
  );
}
