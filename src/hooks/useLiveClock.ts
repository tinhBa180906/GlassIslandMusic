import { useEffect, useState } from "react";

export interface LiveClockSnapshot {
  time: string;
  timeWithSeconds: string;
  dateShort: string;
  dateCompact: string;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function readClock(): LiveClockSnapshot {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const day = WEEKDAYS[now.getDay()] ?? "";
  const month = MONTHS[now.getMonth()] ?? "";
  return {
    time: `${hh}:${mm}`,
    timeWithSeconds: `${hh}:${mm}:${ss}`,
    dateShort: `${day} ${now.getDate()} ${month}`,
    dateCompact: `${day} ${now.getDate()}`,
  };
}

/**
 * Lightweight live clock & date hook:
 * - Default (`showSeconds = false`): ticks every 15 seconds (zero per-second churn).
 * - When `showSeconds = true`: ticks every 1 second for live `HH:MM:SS` idle clock widget.
 */
export function useLiveClock(showSeconds = false): LiveClockSnapshot {
  const [clock, setClock] = useState<LiveClockSnapshot>(() => readClock());

  useEffect(() => {
    setClock(readClock());
    const intervalMs = showSeconds ? 1000 : 15_000;
    const id = window.setInterval(() => {
      const next = readClock();
      setClock((prev) =>
        prev.time === next.time &&
        prev.dateShort === next.dateShort &&
        (!showSeconds || prev.timeWithSeconds === next.timeWithSeconds)
          ? prev
          : next,
      );
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [showSeconds]);

  return clock;
}
