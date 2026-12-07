import { create } from "zustand";
import { weatherGet, weatherSearchCity } from "../ipc";
import type { WeatherCityOption, WeatherReport } from "../types";

export interface SavedWeatherLocation {
  name: string;
  lat: number;
  lon: number;
}

const STORAGE_KEY = "glassisland.weather.location.v1";
const REFRESH_INTERVAL_MS = 15 * 60 * 1000;

const DEFAULT_LOCATION: SavedWeatherLocation = {
  name: "Hanoi",
  lat: 21.0285,
  lon: 105.8542,
};

function loadSavedLocation(): SavedWeatherLocation {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return DEFAULT_LOCATION;
    }
    const parsed = JSON.parse(raw) as Partial<SavedWeatherLocation>;
    if (
      typeof parsed.name === "string" &&
      parsed.name.trim().length > 0 &&
      typeof parsed.lat === "number" &&
      Number.isFinite(parsed.lat) &&
      typeof parsed.lon === "number" &&
      Number.isFinite(parsed.lon)
    ) {
      return { name: parsed.name.trim(), lat: parsed.lat, lon: parsed.lon };
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_LOCATION;
}

function persistLocation(loc: SavedWeatherLocation): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(loc));
  } catch {
    // Ignore storage errors
  }
}

let refreshTimer: ReturnType<typeof setInterval> | null = null;

interface WeatherStoreState {
  location: SavedWeatherLocation;
  report: WeatherReport | null;
  loading: boolean;
  error: string | null;
  searchResults: WeatherCityOption[];
  searching: boolean;

  hydrateWeather: () => Promise<void>;
  refreshWeather: () => Promise<void>;
  selectCity: (city: WeatherCityOption) => Promise<void>;
  searchCities: (query: string) => Promise<void>;
  clearSearchResults: () => void;
}

export const useWeatherStore = create<WeatherStoreState>((set, get) => ({
  location: loadSavedLocation(),
  report: null,
  loading: false,
  error: null,
  searchResults: [],
  searching: false,

  hydrateWeather: async () => {
    if (refreshTimer === null && typeof window !== "undefined") {
      refreshTimer = setInterval(() => {
        void get().refreshWeather();
      }, REFRESH_INTERVAL_MS);
    }
    if (!get().report && !get().loading) {
      await get().refreshWeather();
    }
  },

  refreshWeather: async () => {
    const { location } = get();
    set({ loading: true, error: null });
    try {
      const report = await weatherGet({
        lat: location.lat,
        lon: location.lon,
        city: location.name,
      });
      set({ report, loading: false, error: null });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Weather unavailable offline";
      set({ loading: false, error: msg });
    }
  },

  selectCity: async (city) => {
    const nextLoc: SavedWeatherLocation = {
      name: city.name,
      lat: city.lat,
      lon: city.lon,
    };
    persistLocation(nextLoc);
    set({ location: nextLoc, searchResults: [] });
    await get().refreshWeather();
  },

  searchCities: async (query) => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      set({ searchResults: [], searching: false });
      return;
    }
    set({ searching: true });
    try {
      const results = await weatherSearchCity(trimmed);
      set({ searchResults: results, searching: false });
    } catch {
      set({ searchResults: [], searching: false });
    }
  },

  clearSearchResults: () => set({ searchResults: [], searching: false }),
}));
