import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useProductivityStore } from "../../store";
import { buildMonthCalendarGrid, getTodayIsoDate } from "../../utils/timerLogic";

interface CalendarPanelProps {
  primaryColor: string;
  onInputFocusChange: (focused: boolean) => void;
}

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export function CalendarPanel({
  primaryColor,
  onInputFocusChange,
}: CalendarPanelProps) {
  const now = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => getTodayIsoDate(now), [now]);

  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth());
  const [quickTitle, setQuickTitle] = useState("");

  const todos = useProductivityStore((s) => s.todos);
  const todosHydrated = useProductivityStore((s) => s.todosHydrated);
  const selectedDate = useProductivityStore((s) => s.selectedCalendarDate);
  const hydrateTodos = useProductivityStore((s) => s.hydrateTodos);
  const setSelectedCalendarDate = useProductivityStore(
    (s) => s.setSelectedCalendarDate,
  );
  const addTodo = useProductivityStore((s) => s.addTodo);
  const toggleTodo = useProductivityStore((s) => s.toggleTodo);

  useEffect(() => {
    if (!todosHydrated) {
      void hydrateTodos();
    }
  }, [hydrateTodos, todosHydrated]);

  const cells = useMemo(
    () => buildMonthCalendarGrid(viewYear, viewMonth, todayIso),
    [viewYear, viewMonth, todayIso],
  );

  const dueDatesWithTasks = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of todos) {
      if (item.due_date) {
        map.set(item.due_date, (map.get(item.due_date) ?? 0) + 1);
      }
    }
    return map;
  }, [todos]);

  const tasksForSelectedDate = useMemo(
    () => todos.filter((t) => t.due_date === selectedDate),
    [todos, selectedDate],
  );

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleJumpToday = () => {
    const fresh = new Date();
    setViewYear(fresh.getFullYear());
    setViewMonth(fresh.getMonth());
    setSelectedCalendarDate(getTodayIsoDate(fresh));
  };

  const handleQuickAdd = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed) {
      return;
    }
    const ok = await addTodo(trimmed, selectedDate);
    if (ok) {
      setQuickTitle("");
    }
  };

  return (
    <div className="flex h-full gap-3">
      {/* Left: Compact Monthly Glass Grid */}
      <div className="flex w-[56%] flex-col">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-tight text-white">
            {MONTH_NAMES[viewMonth]} {viewYear}
          </span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={handleJumpToday}
              className="mr-1 cursor-pointer rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-medium text-white/85 transition-colors hover:bg-white/20"
            >
              Today
            </button>
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Previous month"
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white"
            >
              <ChevronLeft className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Next month"
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white"
            >
              <ChevronRight className="h-3 w-3" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-0.5 text-center text-[9px] font-medium text-white/45">
          {WEEKDAYS.map((wd) => (
            <span key={wd} className="py-0.5">
              {wd}
            </span>
          ))}
        </div>

        <div className="grid flex-1 grid-cols-7 gap-0.5">
          {cells.map((cell) => {
            const isSelected = cell.isoDate === selectedDate;
            const hasTasks = dueDatesWithTasks.has(cell.isoDate);
            return (
              <button
                key={cell.isoDate}
                type="button"
                onClick={() => setSelectedCalendarDate(cell.isoDate)}
                style={
                  cell.isToday
                    ? { backgroundColor: primaryColor }
                    : isSelected
                      ? { borderColor: `${primaryColor}cc` }
                      : undefined
                }
                className={`relative flex cursor-pointer flex-col items-center justify-center rounded-lg border text-[10px] font-medium tabular-nums transition-colors ${
                  cell.isToday
                    ? "border-transparent font-bold text-slate-950"
                    : isSelected
                      ? "bg-white/16 text-white"
                      : cell.inCurrentMonth
                        ? "border-transparent text-white/85 hover:bg-white/10"
                        : "border-transparent text-white/28 hover:bg-white/6"
                }`}
              >
                <span>{cell.day}</span>
                {hasTasks && (
                  <span
                    style={{
                      backgroundColor: cell.isToday ? "#0f172a" : primaryColor,
                    }}
                    className="absolute bottom-0.5 h-1 w-1 rounded-full"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Selected Date Tasks + 1-Click Add */}
      <div className="flex min-w-0 flex-1 flex-col border-l border-white/10 pl-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="font-mono text-[10px] font-semibold text-white/85">
            {selectedDate}
          </span>
          <span className="text-[9px] text-white/50">
            {tasksForSelectedDate.length} task
            {tasksForSelectedDate.length === 1 ? "" : "s"}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto pr-0.5">
          {tasksForSelectedDate.length === 0 ? (
            <p className="pt-4 text-center text-[10px] text-white/45">
              No tasks due on this date.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {tasksForSelectedDate.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => void toggleTodo(item.id)}
                    className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg bg-white/[0.05] px-2 py-1 text-left transition-colors hover:bg-white/12"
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
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                        item.completed
                          ? "text-slate-950"
                          : "border-white/35 bg-transparent"
                      }`}
                    >
                      {item.completed && (
                        <Check className="h-2 w-2" strokeWidth={3} />
                      )}
                    </span>
                    <span
                      className={`truncate text-[11px] ${
                        item.completed
                          ? "text-white/40 line-through"
                          : "text-white/90"
                      }`}
                    >
                      {item.title}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <form
          onSubmit={(e) => void handleQuickAdd(e)}
          className="mt-1.5 flex items-center gap-1"
        >
          <input
            type="text"
            value={quickTitle}
            maxLength={200}
            placeholder={`Add for ${selectedDate.slice(5)}...`}
            aria-label={`Add task for ${selectedDate}`}
            onFocus={() => onInputFocusChange(true)}
            onBlur={() => onInputFocusChange(false)}
            onChange={(e) => setQuickTitle(e.target.value)}
            className="h-6 min-w-0 flex-1 rounded-full border border-white/12 bg-white/8 px-2.5 text-[10px] text-white placeholder-white/40 outline-none focus:border-white/35"
          />
          <button
            type="submit"
            disabled={!quickTitle.trim()}
            aria-label="Add task for selected date"
            style={{ backgroundColor: primaryColor }}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-950 disabled:opacity-40"
          >
            <Plus className="h-3 w-3" strokeWidth={2.5} />
          </button>
        </form>
      </div>
    </div>
  );
}
