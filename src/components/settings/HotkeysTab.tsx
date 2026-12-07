import { useState, type KeyboardEvent } from "react";
import { Keyboard, RotateCcw } from "lucide-react";
import { useSettingsStore } from "../../store";

const ACTION_LABELS: Record<string, { title: string; desc: string }> = {
  SEARCH: {
    title: "Quick Search",
    desc: "Expand Dynamic Island and focus cross-platform search",
  },
  COMMAND: {
    title: "Quick App Launcher",
    desc: "Open the Dynamic Island App Dock to search and launch pinned Windows apps",
  },
  NEXT: {
    title: "Next Track",
    desc: "Skip forward in the active queue",
  },
  PREV: {
    title: "Previous Track",
    desc: "Restart track or step back in the queue",
  },
  TOGGLE_ISLAND: {
    title: "Toggle Dynamic Island",
    desc: "Show or hide the Dynamic Island overlay",
  },
  TOGGLE_LYRICS: {
    title: "Toggle Lyrics",
    desc: "Open or close the Synced Lyrics panel",
  },
};

function formatRecordedCombo(e: KeyboardEvent<HTMLButtonElement>): string | null {
  const modifiers: string[] = [];
  if (e.ctrlKey) modifiers.push("Ctrl");
  if (e.altKey) modifiers.push("Alt");
  if (e.shiftKey) modifiers.push("Shift");
  if (e.metaKey) modifiers.push("Super");

  const ignoredKeys = new Set(["Control", "Alt", "Shift", "Meta"]);
  if (ignoredKeys.has(e.key) || modifiers.length === 0) {
    return null;
  }

  let key = e.key;
  if (key === " ") key = "Space";
  else if (key === "ArrowRight") key = "Right";
  else if (key === "ArrowLeft") key = "Left";
  else if (key === "ArrowUp") key = "Up";
  else if (key === "ArrowDown") key = "Down";
  else if (key.length === 1) key = key.toUpperCase();

  return [...modifiers, key].join("+");
}

export function HotkeysTab() {
  const hotkeys = useSettingsStore((s) => s.hotkeys);
  const busyAction = useSettingsStore((s) => s.busyAction);
  const saveHotkey = useSettingsStore((s) => s.saveHotkey);
  const resetHotkeys = useSettingsStore((s) => s.resetHotkeys);

  const [recordingAction, setRecordingAction] = useState<string | null>(null);

  const handleRecordKeyDown = (
    actionId: string,
    enabled: boolean,
    e: KeyboardEvent<HTMLButtonElement>,
  ) => {
    if (recordingAction !== actionId) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    if (e.key === "Escape") {
      setRecordingAction(null);
      return;
    }

    const combo = formatRecordedCombo(e);
    if (!combo) {
      return;
    }

    setRecordingAction(null);
    void saveHotkey(actionId, combo, enabled);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">Global Hotkeys</h2>
          <p className="mt-0.5 text-xs text-slate-300">
            System-wide shortcuts that work even when GlassIsland is not
            focused. Click a shortcut pill and press a new modifier + key combo.
          </p>
        </div>
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void resetHotkeys()}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Defaults
        </button>
      </div>

      <section className="studio-card flex flex-col divide-y divide-white/[0.07] rounded-2xl">
        {hotkeys.map((binding) => {
          const meta = ACTION_LABELS[binding.action_id] ?? {
            title: binding.action_id,
            desc: "Global action",
          };
          const isRecording = recordingAction === binding.action_id;

          return (
            <div
              key={binding.action_id}
              className="flex items-center justify-between gap-4 p-4"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-white">{meta.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-300">{meta.desc}</p>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    setRecordingAction(isRecording ? null : binding.action_id)
                  }
                  onKeyDown={(e) =>
                    handleRecordKeyDown(binding.action_id, binding.enabled, e)
                  }
                  onBlur={() => {
                    if (isRecording) {
                      setRecordingAction(null);
                    }
                  }}
                  className={`inline-flex min-w-[144px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs transition-colors ${
                    isRecording
                      ? "border-sky-400 bg-sky-500/20 text-sky-200"
                      : "border-slate-700 bg-slate-950 text-slate-100 hover:border-slate-500"
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {isRecording ? "Press keys... (Esc)" : binding.shortcut}
                  </span>
                </button>

                <button
                  type="button"
                  role="switch"
                  aria-checked={binding.enabled}
                  aria-label={`Enable ${meta.title} hotkey`}
                  disabled={busyAction !== null}
                  onClick={() =>
                    void saveHotkey(
                      binding.action_id,
                      binding.shortcut,
                      !binding.enabled,
                    )
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    binding.enabled ? "bg-sky-500" : "bg-slate-700"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      binding.enabled ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
