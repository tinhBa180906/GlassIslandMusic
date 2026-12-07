import { useEffect, useState } from "react";

export interface LiveClockSnapshot {
  time: string;
  dateShort: string;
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
  const day = WEEKDAYS[now.getDay()] ?? "";
  const month = MONTHS[now.getMonth()] ?? "";
  return {
    time: `${hh}:${mm}`,
    dateShort: `${day} ${now.getDate()} ${month}`,
  };
}

/**
 * Lightweight 15-second live clock & date hook (zero per-second React re-render churn).
 */
export function useLiveClock(): LiveClockSnapshot {
  const [clock, setClock] = useState<LiveClockSnapshot>(() => readClock());

  useEffect(() => {
    const id = window.setInterval(() => {
      const next = readClock();
      setClock((prev) =>
        prev.time === next.time && prev.dateShort === next.dateShort
          ? prev
          : next,
      );
    }, 15_000);
    return () => window.clearInterval(id);
  }, []);

  return clock;
}
