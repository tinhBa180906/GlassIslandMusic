/**
 * Pure drift-free Countdown Timer, Stopwatch, and Monthly Calendar utilities.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export interface CalendarCell {
  isoDate: string;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
}

/**
 * Computes drift-free remaining milliseconds for a running countdown timer.
 */
export function computeRemainingMs(endsAtMs: number, nowMs: number): number {
  if (!Number.isFinite(endsAtMs) || !Number.isFinite(nowMs)) {
    return 0;
  }
  return Math.max(0, Math.round(endsAtMs - nowMs));
}

/**
 * Computes drift-free elapsed milliseconds for a running stopwatch.
 */
export function computeElapsedMs(
  baseElapsedMs: number,
  startedAtMs: number | null,
  nowMs: number,
): number {
  const safeBase = Number.isFinite(baseElapsedMs) ? Math.max(0, baseElapsedMs) : 0;
  if (startedAtMs === null || !Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) {
    return safeBase;
  }
  return Math.max(0, Math.round(safeBase + Math.max(0, nowMs - startedAtMs)));
}

/**
 * Formats countdown milliseconds as `MM:SS` (using ceiling to nearest second so
 * `00:00` only displays once remaining time actually reaches zero).
 */
export function formatTimerMmSs(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.ceil(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}

/**
 * Formats stopwatch milliseconds as `MM:SS.cc` (centiseconds).
 */
export function formatStopwatchMmSsCc(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalCentis = Math.floor(safeMs / 10);
  const centis = totalCentis % 100;
  const totalSeconds = Math.floor(totalCentis / 100);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}.${centis.toString().padStart(2, "0")}`;
}

/**
 * Formats a compact stopwatch badge as `MM:SS` for the Compact Island pill.
 */
export function formatStopwatchMmSs(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}

/**
 * Formats local `(year, monthIndex 0..11, day 1..31)` as `YYYY-MM-DD`.
 */
export function formatIsoDateLocal(
  year: number,
  monthIndex: number,
  day: number,
): string {
  const y = String(year).padStart(4, "0");
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Returns local today's date as `YYYY-MM-DD`.
 */
export function getTodayIsoDate(now: Date = new Date()): string {
  return formatIsoDateLocal(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * Builds a Monday-first (`Mon`..`Sun`) 42-cell (6x7) monthly calendar grid,
 * accurately handling leap years and month boundaries.
 */
export function buildMonthCalendarGrid(
  year: number,
  monthIndex: number,
  todayIso: string = getTodayIsoDate(),
): CalendarCell[] {
  const firstOfMonth = new Date(year, monthIndex, 1);
  // Convert JS getDay() (Sun=0..Sat=6) to Monday-first offset (Mon=0..Sun=6)
  const leadingDays = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const prevMonthDays = new Date(year, monthIndex, 0).getDate();

  const prevYear = monthIndex === 0 ? year - 1 : year;
  const prevMonth = monthIndex === 0 ? 11 : monthIndex - 1;
  const nextYear = monthIndex === 11 ? year + 1 : year;
  const nextMonth = monthIndex === 11 ? 0 : monthIndex + 1;

  const cells: CalendarCell[] = [];

  for (let i = leadingDays - 1; i >= 0; i -= 1) {
    const day = prevMonthDays - i;
    const isoDate = formatIsoDateLocal(prevYear, prevMonth, day);
    cells.push({
      isoDate,
      day,
      inCurrentMonth: false,
      isToday: isoDate === todayIso,
    });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const isoDate = formatIsoDateLocal(year, monthIndex, day);
    cells.push({
      isoDate,
      day,
      inCurrentMonth: true,
      isToday: isoDate === todayIso,
    });
  }

  let nextDay = 1;
  while (cells.length < 42) {
    const isoDate = formatIsoDateLocal(nextYear, nextMonth, nextDay);
    cells.push({
      isoDate,
      day: nextDay,
      inCurrentMonth: false,
      isToday: isoDate === todayIso,
    });
    nextDay += 1;
  }

  return cells;
}
