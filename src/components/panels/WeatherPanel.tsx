import { useEffect, useMemo, useState } from "react";
import {
  Droplets,
  MapPin,
  RefreshCw,
  Search,
  Sunrise,
  Sunset,
  Wind,
  X,
} from "lucide-react";
import { useUiStore, useWeatherStore } from "../../store";
import {
  computeDailyRangeBar,
  formatShortWeekday,
  wmoCodeToVisual,
} from "../../utils/weatherLogic";

interface WeatherPanelProps {
  primaryColor: string;
  secondaryColor: string;
  onInputFocusChange: (focused: boolean) => void;
}

export function WeatherPanel({
  primaryColor,
  secondaryColor,
  onInputFocusChange,
}: WeatherPanelProps) {
  const themeMode = useUiStore((s) => s.themeMode);
  const isLight = themeMode === "light";
  const cardSurfaceClass = isLight
    ? "border border-slate-900/[0.09] bg-slate-900/[0.045]"
    : "border border-white/[0.08] bg-white/[0.045]";
  const dividerClass = isLight ? "border-slate-900/[0.09]" : "border-white/[0.08]";
  const report = useWeatherStore((s) => s.report);
  const location = useWeatherStore((s) => s.location);
  const loading = useWeatherStore((s) => s.loading);
  const error = useWeatherStore((s) => s.error);
  const searchResults = useWeatherStore((s) => s.searchResults);
  const searching = useWeatherStore((s) => s.searching);

  const hydrateWeather = useWeatherStore((s) => s.hydrateWeather);
  const refreshWeather = useWeatherStore((s) => s.refreshWeather);
  const searchCities = useWeatherStore((s) => s.searchCities);
  const selectCity = useWeatherStore((s) => s.selectCity);
  const clearSearchResults = useWeatherStore((s) => s.clearSearchResults);

  const [showCitySearch, setShowCitySearch] = useState(false);
  const [cityQuery, setCityQuery] = useState("");

  useEffect(() => {
    void hydrateWeather();
  }, [hydrateWeather]);

  useEffect(() => {
    if (!showCitySearch) {
      return;
    }
    const id = window.setTimeout(() => {
      void searchCities(cityQuery);
    }, 280);
    return () => window.clearTimeout(id);
  }, [cityQuery, showCitySearch, searchCities]);

  const weekSpan = useMemo(() => {
    if (!report || report.daily.length === 0) {
      return { min: 0, max: 30 };
    }
    let min = Infinity;
    let max = -Infinity;
    for (const d of report.daily) {
      if (d.min_c < min) min = d.min_c;
      if (d.max_c > max) max = d.max_c;
    }
    return { min, max };
  }, [report]);

  const currentVisual = report ? wmoCodeToVisual(report.weather_code) : null;

  return (
    <div className="flex h-full gap-3">
      {/* Left Card: City Picker + Current Conditions (Unified Notch Surface) */}
      <div
        className={`relative flex w-[44%] flex-col justify-between rounded-xl p-2.5 ${cardSurfaceClass}`}
      >
        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => {
              setShowCitySearch((v) => !v);
              setCityQuery("");
              clearSearchResults();
            }}
            className={`inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
              isLight
                ? "bg-slate-900/[0.08] text-slate-900 hover:bg-slate-900/[0.14]"
                : "bg-white/10 text-white hover:bg-white/15"
            }`}
            title="Change city"
          >
            <MapPin className="h-3 w-3 shrink-0" style={{ color: primaryColor }} />
            <span className="truncate">{report?.city ?? location.name}</span>
          </button>
          <button
            type="button"
            onClick={() => void refreshWeather()}
            disabled={loading}
            aria-label="Refresh weather"
            className={`flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full disabled:opacity-40 ${
              isLight
                ? "text-slate-600 hover:bg-slate-900/[0.08] hover:text-slate-950"
                : "text-white/70 hover:bg-white/15 hover:text-white"
            }`}
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* City Search Popover */}
        {showCitySearch && (
          <div className="absolute inset-x-1.5 top-9 z-20 rounded-xl border border-white/15 bg-slate-950/95 p-2 shadow-xl">
            <div className="flex items-center gap-1">
              <Search className="h-3 w-3 text-white/55" />
              <input
                type="text"
                autoFocus
                value={cityQuery}
                placeholder="Search city..."
                aria-label="Search weather city"
                onFocus={() => onInputFocusChange(true)}
                onBlur={() => onInputFocusChange(false)}
                onChange={(e) => setCityQuery(e.target.value)}
                className="h-6 min-w-0 flex-1 bg-transparent text-[11px] text-white placeholder-white/45 outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setShowCitySearch(false);
                  onInputFocusChange(false);
                }}
                aria-label="Close city search"
                className="text-white/60 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            <div className="mt-1.5 max-h-28 overflow-y-auto">
              {searching ? (
                <p className="py-1 text-center text-[10px] text-white/55">
                  Searching...
                </p>
              ) : searchResults.length > 0 ? (
                <ul className="flex flex-col gap-0.5">
                  {searchResults.map((c) => (
                    <li key={`${c.name}-${c.lat}-${c.lon}`}>
                      <button
                        type="button"
                        onClick={() => {
                          setShowCitySearch(false);
                          onInputFocusChange(false);
                          void selectCity(c);
                        }}
                        className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2 py-1 text-left text-[10.5px] text-white/90 hover:bg-white/15"
                      >
                        <span className="truncate font-medium">{c.name}</span>
                        <span className="ml-1 shrink-0 text-[9px] text-white/55">
                          {c.admin1 ? `${c.admin1}, ` : ""}
                          {c.country}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : cityQuery.trim().length >= 2 ? (
                <p className="py-1 text-center text-[10px] text-white/50">
                  No cities found
                </p>
              ) : null}
            </div>
          </div>
        )}

        {report && currentVisual ? (
          <>
            <div className="my-1 flex items-center justify-between">
              <div>
                <div className="font-mono text-3xl leading-none font-bold tracking-tight tabular-nums text-white">
                  {Math.round(report.temp_c)}°
                </div>
                <p className="mt-1 text-[11px] font-medium text-white/85">
                  {report.condition}
                </p>
                <p className="text-[9.5px] text-white/55">
                  Feels like {Math.round(report.feels_like_c)}°
                </p>
              </div>
              <span className="text-3xl leading-none" aria-hidden="true">
                {currentVisual.emoji}
              </span>
            </div>

            <div
              className={`grid grid-cols-2 gap-1.5 border-t pt-1.5 text-[9.5px] text-white/75 ${dividerClass}`}
            >
              <div className="flex items-center gap-1">
                <Wind className="h-3 w-3 text-white/55" />
                <span className="tabular-nums">
                  {Math.round(report.wind_kmh)} km/h
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Droplets className="h-3 w-3 text-white/55" />
                <span className="tabular-nums">{report.humidity_pct}%</span>
              </div>
              <div className="flex items-center gap-1">
                <Sunrise className="h-3 w-3 text-amber-300" />
                <span className="font-mono tabular-nums">{report.sunrise}</span>
              </div>
              <div className="flex items-center gap-1">
                <Sunset className="h-3 w-3 text-rose-300" />
                <span className="font-mono tabular-nums">{report.sunset}</span>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <p className="text-xs text-white/65">
              {loading ? "Loading weather..." : error ?? "Weather unavailable"}
            </p>
          </div>
        )}
      </div>

      {/* Right Column: Hourly Strip (Next 8h) + 7-Day Range Forecast */}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 overflow-hidden">
        {/* Hourly Strip */}
        <div
          className={`flex gap-1.5 overflow-x-auto rounded-xl p-1.5 ${cardSurfaceClass}`}
        >
          {(report?.hourly.slice(0, 8) ?? []).map((pt, idx) => {
            const vis = wmoCodeToVisual(pt.weather_code);
            return (
              <div
                key={`${pt.time}-${idx}`}
                className={`flex w-[34px] shrink-0 flex-col items-center rounded-lg py-1 text-[9px] ${
                  isLight ? "bg-black/[0.04]" : "bg-white/[0.04]"
                }`}
              >
                <span className="font-mono text-white/60">
                  {idx === 0 ? "Now" : pt.time.slice(0, 2)}
                </span>
                <span className="my-0.5 text-xs leading-none" aria-hidden="true">
                  {vis.emoji}
                </span>
                <span className="font-mono font-semibold tabular-nums text-white">
                  {Math.round(pt.temp_c)}°
                </span>
              </div>
            );
          })}
        </div>

        {/* 7-Day Forecast with Visual Range Bars */}
        <div
          className={`flex-1 overflow-y-auto rounded-xl px-2.5 py-1.5 ${cardSurfaceClass}`}
        >
          <ul className="flex flex-col gap-1">
            {(report?.daily ?? []).map((day, idx) => {
              const vis = wmoCodeToVisual(day.weather_code);
              const bar = computeDailyRangeBar(
                day.min_c,
                day.max_c,
                weekSpan.min,
                weekSpan.max,
              );
              return (
                <li
                  key={day.date}
                  className="flex items-center gap-1.5 text-[10px]"
                >
                  <span className="w-9 shrink-0 font-medium text-white/80">
                    {formatShortWeekday(day.date, idx)}
                  </span>
                  <span className="w-4 shrink-0 text-center" aria-hidden="true">
                    {vis.emoji}
                  </span>
                  <span className="w-6 shrink-0 text-right font-mono text-[9.5px] tabular-nums text-white/55">
                    {Math.round(day.min_c)}°
                  </span>
                  <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                    <div
                      style={{
                        left: `${bar.leftPct}%`,
                        width: `${bar.widthPct}%`,
                        background: `linear-gradient(90deg, ${primaryColor}, ${secondaryColor})`,
                      }}
                      className="absolute inset-y-0 rounded-full"
                    />
                  </div>
                  <span className="w-6 shrink-0 font-mono text-[9.5px] font-semibold tabular-nums text-white/95">
                    {Math.round(day.max_c)}°
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
