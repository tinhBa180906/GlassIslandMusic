import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Bell,
  Bold,
  Check,
  CheckSquare,
  Code,
  Copy,
  List,
  Pin,
  Plus,
  Trash2,
} from "lucide-react";
import { useProductivityV2Store } from "../../store";

interface NotesPanelProps {
  primaryColor: string;
  onInputFocusChange: (focused: boolean) => void;
}

type NotesSubTab = "NOTES" | "REMINDERS";

function formatTriggerTime(tsMs: number): string {
  const dt = new Date(tsMs);
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  return `${dt.toLocaleDateString([], { month: "short", day: "numeric" })} ${hh}:${mm}`;
}

export function NotesPanel({
  primaryColor,
  onInputFocusChange,
}: NotesPanelProps) {
  const [subTab, setSubTab] = useState<NotesSubTab>("NOTES");
  const [noteQuery, setNoteQuery] = useState("");
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [copiedNote, setCopiedNote] = useState(false);

  // Reminder state
  const [remTitle, setRemTitle] = useState("");
  const [customTime, setCustomTime] = useState("");

  const saveTimerRef = useRef<number | null>(null);

  const notes = useProductivityV2Store((s) => s.notes);
  const notesHydrated = useProductivityV2Store((s) => s.notesHydrated);
  const hydrateNotes = useProductivityV2Store((s) => s.hydrateNotes);
  const createNote = useProductivityV2Store((s) => s.createNote);
  const updateNote = useProductivityV2Store((s) => s.updateNote);
  const togglePinNote = useProductivityV2Store((s) => s.togglePinNote);
  const deleteNote = useProductivityV2Store((s) => s.deleteNote);
  const copyRawText = useProductivityV2Store((s) => s.copyRawText);

  const reminders = useProductivityV2Store((s) => s.reminders);
  const remindersHydrated = useProductivityV2Store((s) => s.remindersHydrated);
  const activeReminderAlert = useProductivityV2Store((s) => s.activeReminderAlert);
  const hydrateReminders = useProductivityV2Store((s) => s.hydrateReminders);
  const createReminder = useProductivityV2Store((s) => s.createReminder);
  const snoozeReminder = useProductivityV2Store((s) => s.snoozeReminder);
  const dismissReminderAlert = useProductivityV2Store((s) => s.dismissReminderAlert);
  const deleteReminder = useProductivityV2Store((s) => s.deleteReminder);

  useEffect(() => {
    if (!notesHydrated) void hydrateNotes();
    if (!remindersHydrated) void hydrateReminders();
  }, [notesHydrated, remindersHydrated, hydrateNotes, hydrateReminders]);

  const filteredNotes = useMemo(() => {
    const q = noteQuery.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q),
    );
  }, [notes, noteQuery]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === selectedNoteId) ?? notes[0] ?? null,
    [notes, selectedNoteId],
  );

  useEffect(() => {
    if (activeNote && activeNote.id !== selectedNoteId) {
      setSelectedNoteId(activeNote.id);
      setEditTitle(activeNote.title);
      setEditBody(activeNote.body);
    } else if (!activeNote && selectedNoteId !== null) {
      setSelectedNoteId(null);
      setEditTitle("");
      setEditBody("");
    }
  }, [activeNote, selectedNoteId]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const scheduleAutoSave = (id: string, title: string, body: string) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void updateNote(id, title, body);
    }, 500);
  };

  const handleSelectNote = (id: string) => {
    const target = notes.find((n) => n.id === id);
    if (!target) return;
    setSelectedNoteId(target.id);
    setEditTitle(target.title);
    setEditBody(target.body);
  };

  const handleCreateNote = async () => {
    const created = await createNote("New Note", "");
    if (created) {
      setSelectedNoteId(created.id);
      setEditTitle(created.title);
      setEditBody(created.body);
    }
  };

  const appendMarkdown = (snippet: string) => {
    if (!activeNote) return;
    const nextBody = editBody ? `${editBody}\n${snippet}` : snippet;
    setEditBody(nextBody);
    scheduleAutoSave(activeNote.id, editTitle, nextBody);
  };

  const handleAddReminderWithDelay = async (delayMs: number) => {
    const title = remTitle.trim();
    if (!title) return;
    const ok = await createReminder(title, Date.now() + delayMs);
    if (ok) setRemTitle("");
  };

  const handleAddTomorrow9am = async () => {
    const title = remTitle.trim();
    if (!title) return;
    const dt = new Date();
    dt.setDate(dt.getDate() + 1);
    dt.setHours(9, 0, 0, 0);
    const ok = await createReminder(title, dt.getTime());
    if (ok) setRemTitle("");
  };

  const handleAddCustomTime = async (event: FormEvent) => {
    event.preventDefault();
    const title = remTitle.trim();
    if (!title) return;
    const parts = customTime.split(":");
    if (parts.length === 2) {
      const hh = Number(parts[0]);
      const mm = Number(parts[1]);
      if (Number.isFinite(hh) && Number.isFinite(mm)) {
        const dt = new Date();
        dt.setHours(hh, mm, 0, 0);
        if (dt.getTime() <= Date.now()) {
          dt.setDate(dt.getDate() + 1);
        }
        const ok = await createReminder(title, dt.getTime());
        if (ok) setRemTitle("");
        return;
      }
    }
    await handleAddReminderWithDelay(10 * 60 * 1000);
  };

  return (
    <div className="flex h-full flex-col gap-1.5">
      {/* Sub-Tab Toggle + Active Due Reminder Alert */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-full border border-white/12 bg-white/[0.06] p-0.5">
          <button
            type="button"
            onClick={() => setSubTab("NOTES")}
            className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
              subTab === "NOTES" ? "bg-white/20 text-white" : "text-white/65"
            }`}
          >
            Notes ({notes.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("REMINDERS")}
            className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
              subTab === "REMINDERS"
                ? "bg-white/20 text-white"
                : "text-white/65"
            }`}
          >
            Reminders ({reminders.filter((r) => !r.triggered).length})
          </button>
        </div>

        {activeReminderAlert && (
          <div className="flex min-w-0 items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 text-[9.5px] text-amber-100">
            <Bell className="h-2.5 w-2.5 shrink-0" />
            <span className="max-w-[110px] truncate font-semibold">
              {activeReminderAlert.title}
            </span>
            <button
              type="button"
              onClick={() =>
                void snoozeReminder(activeReminderAlert.id, 10 * 60 * 1000)
              }
              className="cursor-pointer rounded-full bg-white/15 px-1.5 py-0.2 hover:bg-white/25"
            >
              +10m
            </button>
            <button
              type="button"
              onClick={dismissReminderAlert}
              className="cursor-pointer rounded-full bg-white/15 px-1.5 py-0.2 hover:bg-white/25"
            >
              OK
            </button>
          </div>
        )}
      </div>

      {subTab === "NOTES" ? (
        <div className="flex min-h-0 flex-1 gap-2.5">
          {/* Left: Notes List */}
          <div className="flex w-[36%] flex-col gap-1.5">
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={noteQuery}
                placeholder="Search..."
                aria-label="Search notes"
                onFocus={() => onInputFocusChange(true)}
                onBlur={() => onInputFocusChange(false)}
                onChange={(e) => setNoteQuery(e.target.value)}
                className="h-6 min-w-0 flex-1 rounded-full border border-white/12 bg-white/8 px-2 text-[10px] text-white placeholder-white/40 outline-none"
              />
              <button
                type="button"
                onClick={() => void handleCreateNote()}
                title="New note"
                aria-label="Create new note"
                style={{ backgroundColor: primaryColor }}
                className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-950"
              >
                <Plus className="h-3 w-3" strokeWidth={2.5} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto pr-0.5">
              {filteredNotes.length === 0 ? (
                <p className="pt-4 text-center text-[10px] text-white/45">
                  Click + to add a note.
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {filteredNotes.map((n) => {
                    const selected = activeNote?.id === n.id;
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectNote(n.id)}
                          className={`flex w-full cursor-pointer items-center justify-between gap-1 rounded-lg px-2 py-1 text-left text-[10.5px] transition-colors ${
                            selected
                              ? "bg-white/18 font-semibold text-white"
                              : "bg-white/[0.03] text-white/75 hover:bg-white/10"
                          }`}
                        >
                          <span className="truncate">{n.title}</span>
                          {n.pinned && (
                            <Pin
                              className="h-2.5 w-2.5 shrink-0"
                              style={{ color: primaryColor }}
                            />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* Right: Markdown Note Editor */}
          <div className="flex min-w-0 flex-1 flex-col gap-1 border-l border-white/10 pl-2.5">
            {activeNote ? (
              <>
                <div className="flex items-center justify-between gap-1">
                  <input
                    type="text"
                    value={editTitle}
                    aria-label="Note title"
                    onFocus={() => onInputFocusChange(true)}
                    onBlur={() => onInputFocusChange(false)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditTitle(val);
                      scheduleAutoSave(activeNote.id, val, editBody);
                    }}
                    className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-white outline-none"
                  />
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => appendMarkdown("**bold**")}
                      title="Bold"
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/65 hover:bg-white/12 hover:text-white"
                    >
                      <Bold className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => appendMarkdown("- ")}
                      title="Bullet List"
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/65 hover:bg-white/12 hover:text-white"
                    >
                      <List className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => appendMarkdown("- [ ] ")}
                      title="Checklist"
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/65 hover:bg-white/12 hover:text-white"
                    >
                      <CheckSquare className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => appendMarkdown("`code`")}
                      title="Code"
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/65 hover:bg-white/12 hover:text-white"
                    >
                      <Code className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void togglePinNote(activeNote.id)}
                      title="Pin note"
                      style={
                        activeNote.pinned ? { color: primaryColor } : undefined
                      }
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/65 hover:bg-white/12"
                    >
                      <Pin className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void copyRawText(`${editTitle}\n\n${editBody}`).then(
                          (ok) => {
                            if (ok) {
                              setCopiedNote(true);
                              window.setTimeout(() => setCopiedNote(false), 1200);
                            }
                          },
                        );
                      }}
                      title="Copy Note"
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/65 hover:bg-white/12 hover:text-white"
                    >
                      {copiedNote ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteNote(activeNote.id)}
                      title="Delete note"
                      className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-white/55 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <textarea
                  value={editBody}
                  placeholder="Write markdown notes... (auto-saves)"
                  aria-label="Note body"
                  onFocus={() => onInputFocusChange(true)}
                  onBlur={() => onInputFocusChange(false)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditBody(val);
                    scheduleAutoSave(activeNote.id, editTitle, val);
                  }}
                  className="flex-1 resize-none rounded-lg border border-white/10 bg-white/[0.03] p-2 text-[11px] leading-relaxed text-white placeholder-white/40 outline-none focus:border-white/25"
                />
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-[11px] text-white/50">
                Select or create a note to start writing.
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Reminders Sub-tab */
        <div className="flex min-h-0 flex-1 flex-col gap-1.5">
          <form
            onSubmit={(e) => void handleAddCustomTime(e)}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={remTitle}
              placeholder="Remind me to..."
              aria-label="Reminder title"
              onFocus={() => onInputFocusChange(true)}
              onBlur={() => onInputFocusChange(false)}
              onChange={(e) => setRemTitle(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-full border border-white/15 bg-white/10 px-2.5 text-xs text-white placeholder-white/45 outline-none"
            />
            <input
              type="time"
              value={customTime}
              aria-label="Custom reminder time"
              onFocus={() => onInputFocusChange(true)}
              onBlur={() => onInputFocusChange(false)}
              onChange={(e) => setCustomTime(e.target.value)}
              className="h-7 w-[76px] rounded-full border border-white/15 bg-white/10 px-2 font-mono text-[10px] text-white outline-none"
            />
            <button
              type="submit"
              disabled={!remTitle.trim()}
              style={{ backgroundColor: primaryColor }}
              className="h-7 shrink-0 cursor-pointer rounded-full px-2.5 text-[10px] font-semibold text-slate-950 disabled:opacity-40"
            >
              Add
            </button>
          </form>

          {/* Quick Preset Chips */}
          <div className="flex flex-wrap items-center gap-1 text-[9.5px]">
            <button
              type="button"
              disabled={!remTitle.trim()}
              onClick={() => void handleAddReminderWithDelay(10 * 60 * 1000)}
              className="cursor-pointer rounded-full bg-white/10 px-2 py-0.5 text-white/85 hover:bg-white/18 disabled:opacity-40"
            >
              +10m
            </button>
            <button
              type="button"
              disabled={!remTitle.trim()}
              onClick={() => void handleAddReminderWithDelay(30 * 60 * 1000)}
              className="cursor-pointer rounded-full bg-white/10 px-2 py-0.5 text-white/85 hover:bg-white/18 disabled:opacity-40"
            >
              +30m
            </button>
            <button
              type="button"
              disabled={!remTitle.trim()}
              onClick={() => void handleAddReminderWithDelay(60 * 60 * 1000)}
              className="cursor-pointer rounded-full bg-white/10 px-2 py-0.5 text-white/85 hover:bg-white/18 disabled:opacity-40"
            >
              +1h
            </button>
            <button
              type="button"
              disabled={!remTitle.trim()}
              onClick={() => void handleAddTomorrow9am()}
              className="cursor-pointer rounded-full bg-white/10 px-2 py-0.5 text-white/85 hover:bg-white/18 disabled:opacity-40"
            >
              Tomorrow 9:00
            </button>
          </div>

          <div className="flex-1 overflow-y-auto pr-1">
            {reminders.length === 0 ? (
              <p className="pt-4 text-center text-[10px] text-white/45">
                No reminders scheduled.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {reminders.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className={`truncate font-medium ${
                          r.triggered
                            ? "text-white/45 line-through"
                            : "text-white/95"
                        }`}
                      >
                        {r.title}
                      </p>
                      <p className="font-mono text-[9.5px] text-white/55">
                        {formatTriggerTime(r.trigger_at)}
                        {r.triggered ? " · Done" : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          void snoozeReminder(r.id, 10 * 60 * 1000)
                        }
                        className="cursor-pointer rounded-full bg-white/10 px-2 py-0.5 text-[9.5px] text-white/80 hover:bg-white/18"
                      >
                        +10m
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteReminder(r.id)}
                        aria-label={`Delete reminder ${r.title}`}
                        className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/45 hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
