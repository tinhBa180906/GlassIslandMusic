import { useEffect, useRef, useState, type FormEvent } from "react";
import { Calendar, Check, Plus, Trash2 } from "lucide-react";
import { useProductivityStore } from "../../store";
import { getTodayIsoDate } from "../../utils/timerLogic";

interface TodoPanelProps {
  primaryColor: string;
  onInputFocusChange: (focused: boolean) => void;
}

export function TodoPanel({
  primaryColor,
  onInputFocusChange,
}: TodoPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState("");
  const [attachToday, setAttachToday] = useState(false);

  const todos = useProductivityStore((s) => s.todos);
  const todosHydrated = useProductivityStore((s) => s.todosHydrated);
  const todosError = useProductivityStore((s) => s.todosError);
  const hydrateTodos = useProductivityStore((s) => s.hydrateTodos);
  const addTodo = useProductivityStore((s) => s.addTodo);
  const toggleTodo = useProductivityStore((s) => s.toggleTodo);
  const deleteTodo = useProductivityStore((s) => s.deleteTodo);
  const clearCompleted = useProductivityStore((s) => s.clearCompleted);

  useEffect(() => {
    if (!todosHydrated) {
      void hydrateTodos();
    }
  }, [hydrateTodos, todosHydrated]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(id);
  }, []);

  const completedCount = todos.filter((t) => t.completed).length;
  const remainingCount = todos.length - completedCount;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) {
      return;
    }
    const dueDate = attachToday ? getTodayIsoDate() : null;
    const ok = await addTodo(trimmed, dueDate);
    if (ok) {
      setDraft("");
    }
  };

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Compact Glass Input Bar */}
      <form onSubmit={(e) => void handleSubmit(e)} className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          type="text"
          value={draft}
          maxLength={200}
          placeholder="Add a task..."
          aria-label="New task title"
          onFocus={() => onInputFocusChange(true)}
          onBlur={() => onInputFocusChange(false)}
          onChange={(e) => setDraft(e.target.value)}
          className="h-7 min-w-0 flex-1 rounded-full border border-white/15 bg-white/10 px-3 text-xs text-white placeholder-white/45 outline-none transition-colors focus:border-white/35 focus:bg-white/14"
        />
        <button
          type="button"
          onClick={() => setAttachToday((v) => !v)}
          title={attachToday ? "Remove Today due date" : "Due Today"}
          aria-pressed={attachToday}
          style={
            attachToday
              ? {
                  backgroundColor: `${primaryColor}38`,
                  borderColor: `${primaryColor}99`,
                }
              : undefined
          }
          className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors ${
            attachToday
              ? "text-white"
              : "border-white/12 bg-white/8 text-white/70 hover:bg-white/14 hover:text-white"
          }`}
        >
          <Calendar className="h-3 w-3" />
          <span>Today</span>
        </button>
        <button
          type="submit"
          disabled={!draft.trim()}
          aria-label="Add task"
          style={{ backgroundColor: primaryColor }}
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-950 transition-transform hover:scale-105 active:scale-90 disabled:cursor-default disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2.4} />
        </button>
      </form>

      {/* Status & Clear Done Strip */}
      <div className="flex items-center justify-between px-1 text-[10px] text-white/60">
        <span>
          {remainingCount} active{completedCount > 0 ? ` · ${completedCount} done` : ""}
        </span>
        {completedCount > 0 && (
          <button
            type="button"
            onClick={() => void clearCompleted()}
            className="cursor-pointer rounded-full px-2 py-0.5 text-[10px] font-medium text-white/75 transition-colors hover:bg-white/12 hover:text-white"
          >
            Clear done
          </button>
        )}
      </div>

      {todosError && (
        <p className="px-1 text-[10px] text-rose-300">{todosError}</p>
      )}

      {/* Scrollable Task List */}
      <div className="flex-1 overflow-y-auto pr-1">
        {todos.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-white/45">
            <p className="text-xs font-medium text-white/65">No tasks yet</p>
            <p className="text-[10px]">
              Type above and press Enter to save to SQLite.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {todos.map((item) => (
              <li
                key={item.id}
                className="group flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.04] px-2.5 py-1.5 transition-colors hover:bg-white/[0.09]"
              >
                <button
                  type="button"
                  onClick={() => void toggleTodo(item.id)}
                  aria-label={
                    item.completed ? "Mark incomplete" : "Mark completed"
                  }
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                >
                  <span
                    style={
                      item.completed
                        ? {
                            backgroundColor: primaryColor,
                            borderColor: primaryColor,
                          }
                        : undefined
                    }
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-all ${
                      item.completed
                        ? "text-slate-950"
                        : "border-white/35 bg-transparent group-hover:border-white/65"
                    }`}
                  >
                    {item.completed && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                  </span>
                  <span
                    className={`truncate text-xs transition-opacity ${
                      item.completed
                        ? "text-white/40 line-through"
                        : "text-white/95"
                    }`}
                  >
                    {item.title}
                  </span>
                </button>

                <div className="flex shrink-0 items-center gap-1.5">
                  {item.due_date && (
                    <span className="rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[9px] text-white/75">
                      {item.due_date.slice(5)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => void deleteTodo(item.id)}
                    aria-label={`Delete ${item.title}`}
                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/40 opacity-0 transition-all group-hover:opacity-100 hover:bg-rose-500/20 hover:text-rose-300"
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
  );
}
