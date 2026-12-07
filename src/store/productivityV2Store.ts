import { create } from "zustand";
import {
  clipboardClearUnpinned,
  clipboardCopy,
  clipboardDelete,
  clipboardList,
  clipboardTogglePin,
  clipboardWriteText,
  noteCreate,
  noteDelete,
  noteList,
  noteTogglePin,
  noteUpdate,
  reminderCreate,
  reminderDelete,
  reminderList,
  reminderMarkTriggered,
  reminderSnooze,
} from "../ipc";
import type { ClipboardItem, NoteItem, ReminderItem } from "../types";
import { useUiStore } from "./uiStore";

/**
 * Plays a gentle 2-note Web Audio sine chime (C5 -> E5) for due reminders.
 */
export function playGentleReminderChime(): void {
  try {
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const note = (freq: number, offset: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.13, now + offset + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.02);
    };

    note(523.25, 0, 0.34);
    note(659.25, 0.22, 0.5);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 950);
  } catch {
    // Graceful no-op
  }
}

let reminderPollTimer: ReturnType<typeof setInterval> | null = null;

interface ProductivityV2StoreState {
  // Clipboard
  clipboardItems: ClipboardItem[];
  clipboardHydrated: boolean;
  hydrateClipboard: () => Promise<void>;
  prependClipboardItem: (item: ClipboardItem) => void;
  copyClipboardItem: (id: string) => Promise<boolean>;
  copyRawText: (text: string) => Promise<boolean>;
  togglePinClipboardItem: (id: string) => Promise<void>;
  deleteClipboardItem: (id: string) => Promise<void>;
  clearUnpinnedClipboard: () => Promise<void>;

  // Text Tools shared draft
  textToolsDraft: string;
  setTextToolsDraft: (text: string) => void;

  // Notes
  notes: NoteItem[];
  notesHydrated: boolean;
  hydrateNotes: () => Promise<void>;
  createNote: (title: string, body: string) => Promise<NoteItem | null>;
  updateNote: (id: string, title: string, body: string) => Promise<void>;
  togglePinNote: (id: string) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;

  // Reminders
  reminders: ReminderItem[];
  remindersHydrated: boolean;
  activeReminderAlert: ReminderItem | null;
  hydrateReminders: () => Promise<void>;
  createReminder: (title: string, triggerAt: number) => Promise<boolean>;
  snoozeReminder: (id: string, delayMs: number) => Promise<void>;
  dismissReminderAlert: () => void;
  deleteReminder: (id: string) => Promise<void>;
  checkDueReminders: () => Promise<void>;
}

export const useProductivityV2Store = create<ProductivityV2StoreState>(
  (set, get) => ({
    clipboardItems: [],
    clipboardHydrated: false,

    hydrateClipboard: async () => {
      try {
        const items = await clipboardList();
        set({ clipboardItems: items, clipboardHydrated: true });
      } catch {
        set({ clipboardHydrated: true });
      }
    },

    prependClipboardItem: (item) =>
      set((state) => {
        const filtered = state.clipboardItems.filter((x) => x.id !== item.id);
        const next = [item, ...filtered];
        next.sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return b.updated_at - a.updated_at;
        });
        return { clipboardItems: next };
      }),

    copyClipboardItem: async (id) => {
      try {
        await clipboardCopy(id);
        return true;
      } catch {
        return false;
      }
    },

    copyRawText: async (text) => {
      if (!text) return false;
      try {
        await clipboardWriteText(text);
        return true;
      } catch {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      }
    },

    togglePinClipboardItem: async (id) => {
      try {
        const updated = await clipboardTogglePin(id);
        set((state) => {
          const next = state.clipboardItems.map((x) =>
            x.id === id ? updated : x,
          );
          next.sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            return b.updated_at - a.updated_at;
          });
          return { clipboardItems: next };
        });
      } catch {
        // Ignore IPC errors
      }
    },

    deleteClipboardItem: async (id) => {
      try {
        await clipboardDelete(id);
        set((state) => ({
          clipboardItems: state.clipboardItems.filter((x) => x.id !== id),
        }));
      } catch {
        // Ignore
      }
    },

    clearUnpinnedClipboard: async () => {
      try {
        await clipboardClearUnpinned();
        set((state) => ({
          clipboardItems: state.clipboardItems.filter((x) => x.pinned),
        }));
      } catch {
        // Ignore
      }
    },

    textToolsDraft: "",
    setTextToolsDraft: (textToolsDraft) => set({ textToolsDraft }),

    notes: [],
    notesHydrated: false,

    hydrateNotes: async () => {
      try {
        const notes = await noteList();
        set({ notes, notesHydrated: true });
      } catch {
        set({ notesHydrated: true });
      }
    },

    createNote: async (title, body) => {
      try {
        const created = await noteCreate(title, body);
        set((state) => ({ notes: [created, ...state.notes] }));
        return created;
      } catch {
        return null;
      }
    },

    updateNote: async (id, title, body) => {
      try {
        const updated = await noteUpdate(id, title, body);
        set((state) => {
          const next = state.notes.map((n) => (n.id === id ? updated : n));
          next.sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            return b.updated_at - a.updated_at;
          });
          return { notes: next };
        });
      } catch {
        // Ignore
      }
    },

    togglePinNote: async (id) => {
      try {
        const updated = await noteTogglePin(id);
        set((state) => {
          const next = state.notes.map((n) => (n.id === id ? updated : n));
          next.sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            return b.updated_at - a.updated_at;
          });
          return { notes: next };
        });
      } catch {
        // Ignore
      }
    },

    deleteNote: async (id) => {
      try {
        await noteDelete(id);
        set((state) => ({
          notes: state.notes.filter((n) => n.id !== id),
        }));
      } catch {
        // Ignore
      }
    },

    reminders: [],
    remindersHydrated: false,
    activeReminderAlert: null,

    hydrateReminders: async () => {
      if (reminderPollTimer === null && typeof window !== "undefined") {
        reminderPollTimer = setInterval(() => {
          void get().checkDueReminders();
        }, 10_000);
      }
      try {
        const reminders = await reminderList();
        set({ reminders, remindersHydrated: true });
      } catch {
        set({ remindersHydrated: true });
      }
    },

    createReminder: async (title, triggerAt) => {
      const trimmed = title.trim();
      if (!trimmed) return false;
      try {
        const created = await reminderCreate(trimmed, triggerAt);
        set((state) => {
          const next = [...state.reminders, created];
          next.sort((a, b) => {
            if (a.triggered !== b.triggered) return a.triggered ? 1 : -1;
            return a.trigger_at - b.trigger_at;
          });
          return { reminders: next };
        });
        return true;
      } catch {
        return false;
      }
    },

    snoozeReminder: async (id, delayMs) => {
      const nextAt = Date.now() + delayMs;
      try {
        const updated = await reminderSnooze(id, nextAt);
        set((state) => ({
          reminders: state.reminders.map((r) => (r.id === id ? updated : r)),
          activeReminderAlert:
            state.activeReminderAlert?.id === id
              ? null
              : state.activeReminderAlert,
        }));
      } catch {
        // Ignore
      }
    },

    dismissReminderAlert: () => set({ activeReminderAlert: null }),

    deleteReminder: async (id) => {
      try {
        await reminderDelete(id);
        set((state) => ({
          reminders: state.reminders.filter((r) => r.id !== id),
          activeReminderAlert:
            state.activeReminderAlert?.id === id
              ? null
              : state.activeReminderAlert,
        }));
      } catch {
        // Ignore
      }
    },

    checkDueReminders: async () => {
      const now = Date.now();
      const due = get().reminders.filter(
        (r) => !r.triggered && r.trigger_at <= now,
      );
      if (due.length === 0) return;

      for (const item of due) {
        try {
          const updated = await reminderMarkTriggered(item.id);
          set((state) => ({
            reminders: state.reminders.map((r) =>
              r.id === item.id ? updated : r,
            ),
            activeReminderAlert: updated,
          }));
          playGentleReminderChime();
          const ui = useUiStore.getState();
          ui.triggerSplitActivity({
            kind: "INFO",
            label: `Reminder: ${item.title}`,
            accentHex: "#FBBF24",
          });
          ui.setSystemNotice(`Reminder: ${item.title}`);
        } catch {
          // Ignore
        }
      }
    },
  }),
);
