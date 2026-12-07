import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  Bell,
  Calculator,
  Check,
  Copy,
  CornerDownLeft,
  Scale,
  Terminal,
  Timer,
} from "lucide-react";
import {
  captureScreenshot,
  systemLockPc,
  systemVolumeToggleMute,
} from "../../ipc";
import {
  usePlaybackStore,
  useProductivityStore,
  useProductivityV2Store,
  useShelfStore,
  useUiStore,
  type IslandPanelTab,
} from "../../store";
import {
  evaluateSafeMath,
  evaluateUnitConversion,
  filterCommandActions,
  parseQuickReminderCommand,
  parseQuickTimerCommand,
  type CommandPaletteAction,
} from "../../utils/commandEngine";

interface CommandPanelProps {
  primaryColor: string;
  onSelectPanel: (panel: IslandPanelTab) => void;
  onInputFocusChange: (focused: boolean) => void;
}

const BASE_ACTIONS: readonly CommandPaletteAction[] = [
  { id: "PANEL:SEARCH", label: "Quick Search Music", keywords: ["music", "search", "ytm", "sc", "sp"], category: "PANEL" },
  { id: "PANEL:LYRICS", label: "Synced Lyrics", keywords: ["lyrics", "sing"], category: "PANEL" },
  { id: "PANEL:QUEUE", label: "Playback Queue", keywords: ["queue", "playlist", "up next"], category: "PANEL" },
  { id: "PANEL:TODO", label: "Todo List", keywords: ["todo", "tasks", "checklist"], category: "PANEL" },
  { id: "PANEL:CALENDAR", label: "Mini Calendar", keywords: ["calendar", "date", "month"], category: "PANEL" },
  { id: "PANEL:TIMER", label: "Timer & Stopwatch", keywords: ["timer", "pomodoro", "stopwatch"], category: "PANEL" },
  { id: "PANEL:WEATHER", label: "Live Weather", keywords: ["weather", "temp", "forecast"], category: "PANEL" },
  { id: "PANEL:CLIPBOARD", label: "Clipboard History", keywords: ["clipboard", "copy", "paste", "history"], category: "PANEL" },
  { id: "PANEL:TEXT_TOOLS", label: "Text Tools Workbench", keywords: ["text", "json", "base64", "case", "url"], category: "PANEL" },
  { id: "PANEL:NOTES", label: "Quick Notes & Reminders", keywords: ["notes", "markdown", "remind", "reminder"], category: "PANEL" },
  { id: "PANEL:SHELF", label: "Open File Shelf", keywords: ["shelf", "files", "drop", "tray"], category: "PANEL" },
  { id: "PANEL:CONTROLS", label: "Open Control Center", keywords: ["controls", "volume", "wifi", "bluetooth", "power"], category: "PANEL" },
  { id: "ACTION:CAPTURE_FULL", label: "Capture Fullscreen", keywords: ["screenshot", "capture", "screen", "snap"], category: "TOGGLE" },
  { id: "ACTION:CAPTURE_3S", label: "Capture Screen (3s)", keywords: ["screenshot", "delay", "3s", "capture"], category: "TOGGLE" },
  { id: "ACTION:EYEDROPPER", label: "Pick Color (Eyedropper)", keywords: ["color", "eyedropper", "hex", "picker"], category: "TOGGLE" },
  { id: "ACTION:LOCK_PC", label: "Lock PC", keywords: ["lock", "workstation", "security"], category: "TOGGLE" },
  { id: "ACTION:SYS_MUTE", label: "Toggle System Mute", keywords: ["mute", "sound", "volume", "audio"], category: "TOGGLE" },
  { id: "TOGGLE:THEME", label: "Toggle Light / Dark Glass Theme", keywords: ["theme", "light", "dark", "sun", "moon"], category: "TOGGLE" },
  { id: "TOGGLE:PET", label: "Toggle Notch Companion Pet", keywords: ["pet", "cat", "companion"], category: "TOGGLE" },
  { id: "MUSIC:TOGGLE", label: "Play / Pause Music", keywords: ["play", "pause", "music"], category: "MUSIC" },
  { id: "MUSIC:NEXT", label: "Next Track", keywords: ["next", "skip", "track"], category: "MUSIC" },
];

export function CommandPanel({
  primaryColor,
  onSelectPanel,
  onInputFocusChange,
}: CommandPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);

  const toggleThemeMode = useUiStore((s) => s.toggleThemeMode);
  const togglePetEnabled = useUiStore((s) => s.togglePetEnabled);
  const triggerSplitActivity = useUiStore((s) => s.triggerSplitActivity);
  const control = usePlaybackStore((s) => s.control);
  const setTimerCustom = useProductivityStore((s) => s.setTimerCustom);
  const startTimer = useProductivityStore((s) => s.startTimer);
  const copyRawText = useProductivityV2Store((s) => s.copyRawText);
  const createReminder = useProductivityV2Store((s) => s.createReminder);
  const setLastScreenshot = useShelfStore((s) => s.setLastScreenshot);
  const requestEyedropperAutoStart = useShelfStore(
    (s) => s.requestEyedropperAutoStart,
  );

  useEffect(() => {
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 25);
    return () => window.clearTimeout(id);
  }, []);

  const mathResult = useMemo(() => evaluateSafeMath(query), [query]);
  const unitResult = useMemo(() => evaluateUnitConversion(query), [query]);
  const timerCmd = useMemo(() => parseQuickTimerCommand(query), [query]);
  const reminderCmd = useMemo(() => parseQuickReminderCommand(query), [query]);

  const filteredActions = useMemo(
    () => filterCommandActions(BASE_ACTIONS, query),
    [query],
  );

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  const showTempFeedback = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 1600);
  };

  const executePrimaryCommand = async () => {
    if (mathResult !== null) {
      const str = String(mathResult);
      await copyRawText(str);
      triggerSplitActivity({ kind: "INFO", label: `Copied ${str}`, accentHex: primaryColor });
      showTempFeedback(`Copied ${str}`);
      return;
    }
    if (unitResult !== null) {
      await copyRawText(unitResult.formatted);
      triggerSplitActivity({
        kind: "INFO",
        label: `Copied ${unitResult.formatted}`,
        accentHex: primaryColor,
      });
      showTempFeedback(`Copied ${unitResult.formatted}`);
      return;
    }
    if (timerCmd !== null) {
      setTimerCustom(timerCmd.minutes, timerCmd.seconds);
      startTimer();
      triggerSplitActivity({
        kind: "INFO",
        label: `Timer ${timerCmd.label}`,
        accentHex: "#34D399",
      });
      onSelectPanel("TIMER");
      return;
    }
    if (reminderCmd !== null) {
      const ok = await createReminder(
        reminderCmd.title,
        Date.now() + reminderCmd.delayMs,
      );
      if (ok) {
        triggerSplitActivity({
          kind: "INFO",
          label: `Reminder in ${reminderCmd.delayLabel}`,
          accentHex: "#FBBF24",
        });
        setQuery("");
        showTempFeedback(`Scheduled in ${reminderCmd.delayLabel}`);
      }
      return;
    }

    const action = filteredActions[selectedIdx];
    if (action) {
      executeAction(action);
    }
  };

  const executeAction = (action: CommandPaletteAction) => {
    if (action.id.startsWith("PANEL:")) {
      const target = action.id.slice(6) as IslandPanelTab;
      onSelectPanel(target);
      return;
    }
    if (action.id === "ACTION:CAPTURE_FULL") {
      void captureScreenshot("fullscreen", 0)
        .then((shot) => {
          setLastScreenshot(shot);
          onSelectPanel("CAPTURE");
        })
        .catch(() => {});
      return;
    }
    if (action.id === "ACTION:CAPTURE_3S") {
      showTempFeedback("Capturing in 3s...");
      void captureScreenshot("fullscreen", 3000)
        .then((shot) => {
          setLastScreenshot(shot);
          onSelectPanel("CAPTURE");
        })
        .catch(() => {});
      return;
    }
    if (action.id === "ACTION:EYEDROPPER") {
      requestEyedropperAutoStart(true);
      onSelectPanel("CAPTURE");
      return;
    }
    if (action.id === "ACTION:LOCK_PC") {
      void systemLockPc().catch(() => {});
      return;
    }
    if (action.id === "ACTION:SYS_MUTE") {
      void systemVolumeToggleMute()
        .then((st) => showTempFeedback(st.muted ? "System Muted" : `${st.volume_pct}%`))
        .catch(() => {});
      return;
    }
    if (action.id === "TOGGLE:THEME") {
      toggleThemeMode();
      showTempFeedback("Theme switched");
      return;
    }
    if (action.id === "TOGGLE:PET") {
      togglePetEnabled();
      showTempFeedback("Pet toggled");
      return;
    }
    if (action.id === "MUSIC:TOGGLE") {
      void control("TOGGLE");
      return;
    }
    if (action.id === "MUSIC:NEXT") {
      void control("NEXT");
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIdx((i) =>
        filteredActions.length > 0 ? (i + 1) % filteredActions.length : 0,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIdx((i) =>
        filteredActions.length > 0
          ? (i - 1 + filteredActions.length) % filteredActions.length
          : 0,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      void executePrimaryCommand();
    }
  };

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Command Input */}
      <div className="flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1">
        <Terminal className="h-3.5 w-3.5 shrink-0" style={{ color: primaryColor }} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder="Math (1250*1.1/4), 10 km to mi, timer 10m, remind 15m ..."
          aria-label="Quick Command Bar"
          onFocus={() => onInputFocusChange(true)}
          onBlur={() => onInputFocusChange(false)}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          className="h-5 min-w-0 flex-1 bg-transparent text-xs text-white placeholder-white/45 outline-none"
        />
        {feedback && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/25 px-2 py-0.5 text-[9.5px] font-medium text-emerald-200">
            <Check className="h-2.5 w-2.5" />
            {feedback}
          </span>
        )}
      </div>

      {/* Instant Computed Preview Banner */}
      {mathResult !== null && (
        <button
          type="button"
          onClick={() => void executePrimaryCommand()}
          className="flex cursor-pointer items-center justify-between rounded-xl border border-white/15 bg-white/12 px-3 py-2 text-left transition-colors hover:bg-white/15"
        >
          <div className="flex items-center gap-2">
            <Calculator className="h-4 w-4" style={{ color: primaryColor }} />
            <span className="font-mono text-base font-bold tabular-nums text-white">
              = {mathResult}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] text-white/70">
            <Copy className="h-3 w-3" /> Enter to copy
          </span>
        </button>
      )}

      {unitResult !== null && (
        <button
          type="button"
          onClick={() => void executePrimaryCommand()}
          className="flex cursor-pointer items-center justify-between rounded-xl border border-white/15 bg-white/12 px-3 py-2 text-left transition-colors hover:bg-white/15"
        >
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4" style={{ color: primaryColor }} />
            <span className="font-mono text-base font-bold tabular-nums text-white">
              = {unitResult.formatted}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] text-white/70">
            <Copy className="h-3 w-3" /> Enter to copy
          </span>
        </button>
      )}

      {timerCmd !== null && (
        <button
          type="button"
          onClick={() => void executePrimaryCommand()}
          className="flex cursor-pointer items-center justify-between rounded-xl border border-white/15 bg-white/12 px-3 py-2 text-left transition-colors hover:bg-white/15"
        >
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4 text-emerald-300" />
            <span className="text-xs font-semibold text-white">
              Start {timerCmd.label} countdown timer
            </span>
          </div>
          <CornerDownLeft className="h-3.5 w-3.5 text-white/65" />
        </button>
      )}

      {reminderCmd !== null && (
        <button
          type="button"
          onClick={() => void executePrimaryCommand()}
          className="flex cursor-pointer items-center justify-between rounded-xl border border-white/15 bg-white/12 px-3 py-2 text-left transition-colors hover:bg-white/15"
        >
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-amber-300" />
            <span className="text-xs font-semibold text-white">
              Remind in {reminderCmd.delayLabel}: {reminderCmd.title}
            </span>
          </div>
          <CornerDownLeft className="h-3.5 w-3.5 text-white/65" />
        </button>
      )}

      {/* Fuzzy-Filtered Actions */}
      <div className="flex-1 overflow-y-auto pr-1">
        <ul className="flex flex-col gap-1">
          {filteredActions.map((action, idx) => {
            const selected = idx === selectedIdx;
            return (
              <li key={action.id}>
                <button
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => executeAction(action)}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                    selected
                      ? "bg-white/16 text-white"
                      : "text-white/80 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  <span className="font-medium">{action.label}</span>
                  <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-white/60">
                    {action.category}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
