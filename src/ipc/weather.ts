import type { WeatherCityOption, WeatherReport } from "../types";
import { invokeCommand } from "./client";

export function weatherGet(params?: {
  lat?: number;
  lon?: number;
  city?: string;
}): Promise<WeatherReport> {
  return invokeCommand<
    WeatherReport,
    { lat?: number; lon?: number; city?: string }
  >("weather_get", {
    lat: params?.lat,
    lon: params?.lon,
    city: params?.city,
  });
}

export function weatherSearchCity(query: string): Promise<WeatherCityOption[]> {
  return invokeCommand<WeatherCityOption[], { query: string }>(
    "weather_search_city",
    { query },
  );
}
