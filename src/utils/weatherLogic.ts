/**
 * Pure WMO weather icon/label mapping, daily range-bar math, and LiquidWave amplitude clamping.
 * DOM-free TypeScript module verified directly via Node `node --test`.
 */

export type WeatherVisualKind =
  | "CLEAR"
  | "PARTLY_CLOUDY"
  | "CLOUDY"
  | "FOG"
  | "RAIN"
  | "SNOW"
  | "STORM";

export interface WeatherVisual {
  label: string;
  emoji: string;
  kind: WeatherVisualKind;
}

export function wmoCodeToVisual(code: number): WeatherVisual {
  if (code === 0) {
    return { label: "Clear Sky", emoji: "☀️", kind: "CLEAR" };
  }
  if (code === 1 || code === 2) {
    return { label: "Partly Cloudy", emoji: "⛅", kind: "PARTLY_CLOUDY" };
  }
  if (code === 3) {
    return { label: "Overcast", emoji: "☁️", kind: "CLOUDY" };
  }
  if (code === 45 || code === 48) {
    return { label: "Foggy", emoji: "🌫️", kind: "FOG" };
  }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { label: "Rain", emoji: "🌧️", kind: "RAIN" };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { label: "Snow", emoji: "❄️", kind: "SNOW" };
  }
  if (code >= 95 && code <= 99) {
    return { label: "Thunderstorm", emoji: "⛈️", kind: "STORM" };
  }
  return { label: "Cloudy", emoji: "☁️", kind: "CLOUDY" };
}

export interface DailyRangeBarPct {
  leftPct: number;
  widthPct: number;
}

/**
 * Computes `[leftPct, widthPct]` in `0..100` for a day's min..max temperature bar
 * relative to the 7-day `[weekMin, weekMax]` span.
 */
export function computeDailyRangeBar(
  dayMin: number,
  dayMax: number,
  weekMin: number,
  weekMax: number,
): DailyRangeBarPct {
  if (
    !Number.isFinite(dayMin) ||
    !Number.isFinite(dayMax) ||
    !Number.isFinite(weekMin) ||
    !Number.isFinite(weekMax)
  ) {
    return { leftPct: 0, widthPct: 100 };
  }
  const span = Math.max(1, weekMax - weekMin);
  const clampedMin = Math.max(weekMin, Math.min(weekMax, dayMin));
  const clampedMax = Math.max(clampedMin, Math.min(weekMax, dayMax));
  const leftPct = Math.round(((clampedMin - weekMin) / span) * 1000) / 10;
  const rawWidth = Math.round(((clampedMax - clampedMin) / span) * 1000) / 10;
  const widthPct = Math.max(8, Math.min(100 - leftPct, rawWidth));
  return { leftPct, widthPct };
}

/**
 * Clamps LiquidWaveEdge vertical amplitude safely inside `[0, maxAmplitudePx]`
 * so the bottom contour never clips outside the `600x360` transparent envelope.
 */
export function clampLiquidWaveAmplitude(
  rawAmplitude: number,
  maxAmplitudePx = 10,
): number {
  if (!Number.isFinite(rawAmplitude) || !Number.isFinite(maxAmplitudePx)) {
    return 0;
  }
  const safeMax = Math.max(0, maxAmplitudePx);
  return Math.max(0, Math.min(safeMax, rawAmplitude));
}

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function formatShortWeekday(isoDate: string, index: number): string {
  if (index === 0) {
    return "Today";
  }
  const parts = isoDate.split("-");
  if (parts.length !== 3) {
    return isoDate;
  }
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return isoDate;
  }
  const dt = new Date(y, m - 1, d);
  return SHORT_WEEKDAYS[dt.getDay()] ?? isoDate;
}
