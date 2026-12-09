import { create } from "zustand";
import {
  todoClearCompleted,
  todoCreate,
  todoDelete,
  todoList,
  todoToggle,
} from "../ipc";
import type { TodoItem } from "../types";
import {
  computeElapsedMs,
  computeRemainingMs,
  getTodayIsoDate,
} from "../utils/timerLogic";
import { pushNotchHudEvent } from "./hudStore";
import { useUiStore } from "./uiStore";

export type TimerStatus = "IDLE" | "RUNNING" | "PAUSED" | "FINISHED";
export type StopwatchStatus = "IDLE" | "RUNNING" | "PAUSED";
export type TimerToolTab = "COUNTDOWN" | "STOPWATCH";

export interface StopwatchLap {
  id: number;
  lapMs: number;
  totalMs: number;
}

const DEFAULT_TIMER_DURATION_MS = 25 * 60 * 1000;

let timerIntervalHandle: ReturnType<typeof setInterval> | null = null;
let timerNoticeTimeout: ReturnType<typeof setTimeout> | null = null;

function stopTimerInterval(): void {
  if (timerIntervalHandle !== null) {
    clearInterval(timerIntervalHandle);
    timerIntervalHandle = null;
  }
}

/**
 * Plays a gentle 2-note Web Audio sine chime (C5 -> E5) on countdown completion.
 * Wrapped in safe try/catch for environments without AudioContext.
 */
function playTimerCompletionChime(): void {
  try {
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) {
      return;
    }
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const scheduleNote = (freq: number, startOffset: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.14, now + startOffset + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.02);
    };

    scheduleNote(523.25, 0, 0.36); // C5
    scheduleNote(659.25, 0.22, 0.52); // E5

    window.setTimeout(() => {
      void ctx.close().catch(() => {
        // Ignore close errors
      });
    }, 1000);
  } catch {
    // Graceful no-op if Web Audio is unavailable
  }
}

interface ProductivityStoreState {
  // Todos
  todos: TodoItem[];
  todosLoading: boolean;
  todosHydrated: boolean;
  todosError: string | null;
  selectedCalendarDate: string;

  hydrateTodos: () => Promise<void>;
  addTodo: (title: string, dueDate?: string | null) => Promise<boolean>;
  toggleTodo: (id: string) => Promise<void>;
  deleteTodo: (id: string) => Promise<void>;
  clearCompleted: () => Promise<void>;
  setSelectedCalendarDate: (isoDate: string) => void;

  // Timer tool active sub-tab
  timerToolTab: TimerToolTab;
  setTimerToolTab: (tab: TimerToolTab) => void;

  // Countdown Timer (drift-free via Date.now() endsAt)
  timerDurationMs: number;
  timerRemainingMs: number;
  timerStatus: TimerStatus;
  timerEndsAtMs: number | null;
  timerLabel: string;

  setTimerLabel: (label: string) => void;
  setTimerPreset: (minutes: number) => void;
  setTimerCustom: (minutes: number, seconds: number) => void;
  startTimer: () => void;
  pauseTimer: () => void;
  resetTimer: () => void;
  tickTimer: () => void;

  // Stopwatch (drift-free via Date.now() startedAt)
  stopwatchElapsedMs: number;
  stopwatchStatus: StopwatchStatus;
  stopwatchStartedAtMs: number | null;
  laps: StopwatchLap[];

  startStopwatch: () => void;
  pauseStopwatch: () => void;
  resetStopwatch: () => void;
  recordLap: () => void;
  getLiveStopwatchMs: () => number;
}

export const useProductivityStore = create<ProductivityStoreState>(
  (set, get) => ({
    todos: [],
    todosLoading: false,
    todosHydrated: false,
    todosError: null,
    selectedCalendarDate: getTodayIsoDate(),

    hydrateTodos: async () => {
      if (get().todosLoading) {
        return;
      }
      set({ todosLoading: true, todosError: null });
      try {
        const items = await todoList();
        set({ todos: items, todosLoading: false, todosHydrated: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to load tasks";
        set({ todosLoading: false, todosHydrated: true, todosError: msg });
      }
    },

    addTodo: async (title, dueDate) => {
      const trimmed = title.trim();
      if (!trimmed) {
        return false;
      }
      try {
        const created = await todoCreate(trimmed, dueDate ?? null);
        set((state) => ({
          todos: [created, ...state.todos],
          todosError: null,
        }));
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to add task";
        set({ todosError: msg });
        return false;
      }
    },

    toggleTodo: async (id) => {
      try {
        const updated = await todoToggle(id);
        set((state) => {
          const next = state.todos.map((t) => (t.id === id ? updated : t));
          next.sort((a, b) => {
            if (a.completed !== b.completed) {
              return a.completed ? 1 : -1;
            }
            return b.created_at - a.created_at;
          });
          return { todos: next, todosError: null };
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to toggle task";
        set({ todosError: msg });
      }
    },

    deleteTodo: async (id) => {
      try {
        await todoDelete(id);
        set((state) => ({
          todos: state.todos.filter((t) => t.id !== id),
          todosError: null,
        }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to delete task";
        set({ todosError: msg });
      }
    },

    clearCompleted: async () => {
      try {
        await todoClearCompleted();
        set((state) => ({
          todos: state.todos.filter((t) => !t.completed),
          todosError: null,
        }));
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Failed to clear completed tasks";
        set({ todosError: msg });
      }
    },

    setSelectedCalendarDate: (selectedCalendarDate) =>
      set({ selectedCalendarDate }),

    timerToolTab: "COUNTDOWN",
    setTimerToolTab: (timerToolTab) => set({ timerToolTab }),

    timerDurationMs: DEFAULT_TIMER_DURATION_MS,
    timerRemainingMs: DEFAULT_TIMER_DURATION_MS,
    timerStatus: "IDLE",
    timerEndsAtMs: null,
    timerLabel: "",

    setTimerLabel: (label) => set({ timerLabel: label.slice(0, 24) }),

    setTimerPreset: (minutes) => {
      stopTimerInterval();
      const clampedMins = Math.max(1, Math.min(180, Math.round(minutes)));
      const durationMs = clampedMins * 60 * 1000;
      set({
        timerDurationMs: durationMs,
        timerRemainingMs: durationMs,
        timerStatus: "IDLE",
        timerEndsAtMs: null,
      });
    },

    setTimerCustom: (minutes, seconds) => {
      stopTimerInterval();
      const safeMin = Math.max(0, Math.min(180, Math.floor(minutes)));
      const safeSec = Math.max(0, Math.min(59, Math.floor(seconds)));
      const totalMs = Math.max(1000, (safeMin * 60 + safeSec) * 1000);
      set({
        timerDurationMs: totalMs,
        timerRemainingMs: totalMs,
        timerStatus: "IDLE",
        timerEndsAtMs: null,
      });
    },

    startTimer: () => {
      const state = get();
      if (state.timerStatus === "RUNNING") {
        return;
      }
      const baseRemaining =
        state.timerStatus === "FINISHED" || state.timerRemainingMs <= 0
          ? state.timerDurationMs
          : state.timerRemainingMs;
      const endsAt = Date.now() + baseRemaining;

      set({
        timerRemainingMs: baseRemaining,
        timerStatus: "RUNNING",
        timerEndsAtMs: endsAt,
      });

      stopTimerInterval();
      timerIntervalHandle = setInterval(() => {
        get().tickTimer();
      }, 250);
    },

    pauseTimer: () => {
      const state = get();
      if (state.timerStatus !== "RUNNING") {
        return;
      }
      stopTimerInterval();
      const remaining =
        state.timerEndsAtMs !== null
          ? computeRemainingMs(state.timerEndsAtMs, Date.now())
          : state.timerRemainingMs;
      set({
        timerRemainingMs: remaining,
        timerStatus: remaining > 0 ? "PAUSED" : "FINISHED",
        timerEndsAtMs: null,
      });
    },

    resetTimer: () => {
      stopTimerInterval();
      set((state) => ({
        timerRemainingMs: state.timerDurationMs,
        timerStatus: "IDLE",
        timerEndsAtMs: null,
      }));
    },

    tickTimer: () => {
      const state = get();
      if (state.timerStatus !== "RUNNING" || state.timerEndsAtMs === null) {
        stopTimerInterval();
        return;
      }
      const remaining = computeRemainingMs(state.timerEndsAtMs, Date.now());
      if (remaining <= 0) {
        stopTimerInterval();
        set({
          timerRemainingMs: 0,
          timerStatus: "FINISHED",
          timerEndsAtMs: null,
        });
        playTimerCompletionChime();
        const doneLabel = state.timerLabel.trim() || "Timer Complete!";
        pushNotchHudEvent({
          kind: "notification",
          title: doneLabel,
          appName: "Timer",
          body: "Countdown finished",
          detail: "00:00",
        });
        const ui = useUiStore.getState();
        ui.triggerSplitActivity({
          kind: "INFO",
          label: "Timer complete!",
          accentHex: "#34D399",
        });
        ui.setSystemNotice("Timer complete!");
        if (timerNoticeTimeout !== null) {
          clearTimeout(timerNoticeTimeout);
        }
        timerNoticeTimeout = setTimeout(() => {
          timerNoticeTimeout = null;
          if (useUiStore.getState().systemNotice === "Timer complete!") {
            useUiStore.getState().setSystemNotice(null);
          }
        }, 4000);
      } else {
        set({ timerRemainingMs: remaining });
      }
    },

    stopwatchElapsedMs: 0,
    stopwatchStatus: "IDLE",
    stopwatchStartedAtMs: null,
    laps: [],

    startStopwatch: () => {
      const state = get();
      if (state.stopwatchStatus === "RUNNING") {
        return;
      }
      set({
        stopwatchStatus: "RUNNING",
        stopwatchStartedAtMs: Date.now(),
      });
    },

    pauseStopwatch: () => {
      const state = get();
      if (state.stopwatchStatus !== "RUNNING") {
        return;
      }
      const total = computeElapsedMs(
        state.stopwatchElapsedMs,
        state.stopwatchStartedAtMs,
        Date.now(),
      );
      set({
        stopwatchElapsedMs: total,
        stopwatchStatus: "PAUSED",
        stopwatchStartedAtMs: null,
      });
    },

    resetStopwatch: () => {
      set({
        stopwatchElapsedMs: 0,
        stopwatchStatus: "IDLE",
        stopwatchStartedAtMs: null,
        laps: [],
      });
    },

    recordLap: () => {
      const state = get();
      const totalMs = computeElapsedMs(
        state.stopwatchElapsedMs,
        state.stopwatchStartedAtMs,
        Date.now(),
      );
      if (totalMs <= 0) {
        return;
      }
      const prevTotal = state.laps[0]?.totalMs ?? 0;
      const lapMs = Math.max(0, totalMs - prevTotal);
      const nextLap: StopwatchLap = {
        id: state.laps.length + 1,
        lapMs,
        totalMs,
      };
      set({ laps: [nextLap, ...state.laps] });
    },

    getLiveStopwatchMs: () => {
      const state = get();
      return computeElapsedMs(
        state.stopwatchElapsedMs,
        state.stopwatchStartedAtMs,
        Date.now(),
      );
    },
  }),
);
