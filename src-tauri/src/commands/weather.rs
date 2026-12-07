use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::core::{AppError, AppResult, CoreError};

const DEFAULT_CITY: &str = "Hanoi";
const DEFAULT_LAT: f64 = 21.0285;
const DEFAULT_LON: f64 = 105.8542;
const CACHE_TTL: Duration = Duration::from_secs(15 * 60);
const HTTP_TIMEOUT: Duration = Duration::from_secs(8);
const FORECAST_API_BASE: &str = "https://api.open-meteo.com/v1/forecast";
const GEOCODING_API_BASE: &str = "https://geocoding-api.open-meteo.com/v1/search";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WeatherCityOption {
    pub name: String,
    pub country: String,
    pub admin1: Option<String>,
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WeatherHourlyPoint {
    pub time: String,
    pub temp_c: f64,
    pub weather_code: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WeatherDailyPoint {
    pub date: String,
    pub min_c: f64,
    pub max_c: f64,
    pub weather_code: u16,
    pub sunrise: String,
    pub sunset: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WeatherReport {
    pub city: String,
    pub lat: f64,
    pub lon: f64,
    pub temp_c: f64,
    pub feels_like_c: f64,
    pub weather_code: u16,
    pub condition: String,
    pub humidity_pct: u8,
    pub wind_kmh: f64,
    pub sunrise: String,
    pub sunset: String,
    pub hourly: Vec<WeatherHourlyPoint>,
    pub daily: Vec<WeatherDailyPoint>,
    pub fetched_at_ms: i64,
}

struct CachedWeather {
    report: WeatherReport,
    stored_at: Instant,
}

static WEATHER_CACHE: OnceLock<Mutex<HashMap<String, CachedWeather>>> = OnceLock::new();

fn cache_store() -> &'static Mutex<HashMap<String, CachedWeather>> {
    WEATHER_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_key(lat: f64, lon: f64) -> String {
    format!("{lat:.2},{lon:.2}")
}

/// Maps WMO weather interpretation codes (Open-Meteo standard) to human-readable labels.
pub fn wmo_code_to_condition(code: u16) -> &'static str {
    match code {
        0 => "Clear Sky",
        1 => "Mainly Clear",
        2 => "Partly Cloudy",
        3 => "Overcast",
        45 | 48 => "Foggy",
        51 | 53 | 55 => "Drizzle",
        56 | 57 => "Freezing Drizzle",
        61 | 63 | 65 => "Rain",
        66 | 67 => "Freezing Rain",
        71 | 73 | 75 | 77 => "Snow",
        80..=82 => "Rain Showers",
        85 | 86 => "Snow Showers",
        95 => "Thunderstorm",
        96 | 99 => "Thunderstorm Hail",
        _ => "Cloudy",
    }
}

#[derive(Debug, Deserialize)]
struct OpenMeteoForecastResponse {
    current: OpenMeteoCurrent,
    #[serde(default)]
    hourly: Option<OpenMeteoHourly>,
    #[serde(default)]
    daily: Option<OpenMeteoDaily>,
}

#[derive(Debug, Deserialize)]
struct OpenMeteoCurrent {
    #[serde(default)]
    time: String,
    temperature_2m: f64,
    #[serde(default)]
    apparent_temperature: Option<f64>,
    #[serde(default)]
    weather_code: u16,
    #[serde(default)]
    relative_humidity_2m: Option<f64>,
    #[serde(default)]
    wind_speed_10m: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct OpenMeteoHourly {
    #[serde(default)]
    time: Vec<String>,
    #[serde(default)]
    temperature_2m: Vec<f64>,
    #[serde(default)]
    weather_code: Vec<u16>,
}

#[derive(Debug, Deserialize)]
struct OpenMeteoDaily {
    #[serde(default)]
    time: Vec<String>,
    #[serde(default)]
    temperature_2m_min: Vec<f64>,
    #[serde(default)]
    temperature_2m_max: Vec<f64>,
    #[serde(default)]
    weather_code: Vec<u16>,
    #[serde(default)]
    sunrise: Vec<String>,
    #[serde(default)]
    sunset: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct OpenMeteoGeocodingResponse {
    #[serde(default)]
    results: Vec<OpenMeteoGeoEntry>,
}

#[derive(Debug, Deserialize)]
struct OpenMeteoGeoEntry {
    name: String,
    #[serde(default)]
    country: Option<String>,
    #[serde(default)]
    admin1: Option<String>,
    latitude: f64,
    longitude: f64,
}

fn extract_hhmm(iso_dt: &str) -> String {
    if let Some((_, time_part)) = iso_dt.split_once('T') {
        time_part.chars().take(5).collect()
    } else {
        iso_dt.chars().take(5).collect()
    }
}

pub fn parse_open_meteo_forecast(
    json_body: &str,
    city: &str,
    lat: f64,
    lon: f64,
) -> Result<WeatherReport, CoreError> {
    let parsed: OpenMeteoForecastResponse = serde_json::from_str(json_body)
        .map_err(|err| CoreError::Network(format!("Invalid Open-Meteo forecast payload: {err}")))?;

    let current_hour_prefix = parsed.current.time.get(..13).unwrap_or("");
    let mut hourly = Vec::new();
    if let Some(h) = parsed.hourly {
        let len = h
            .time
            .len()
            .min(h.temperature_2m.len())
            .min(h.weather_code.len());
        let start_idx = if !current_hour_prefix.is_empty() {
            h.time
                .iter()
                .position(|t| t.as_str() >= current_hour_prefix)
                .unwrap_or(0)
        } else {
            0
        };
        for idx in start_idx..len.min(start_idx + 12) {
            hourly.push(WeatherHourlyPoint {
                time: extract_hhmm(&h.time[idx]),
                temp_c: h.temperature_2m[idx],
                weather_code: h.weather_code[idx],
            });
        }
    }

    let mut daily = Vec::new();
    if let Some(d) = parsed.daily {
        let len = d
            .time
            .len()
            .min(d.temperature_2m_min.len())
            .min(d.temperature_2m_max.len())
            .min(d.weather_code.len());
        for idx in 0..len.min(7) {
            let sr = d
                .sunrise
                .get(idx)
                .map(|s| extract_hhmm(s))
                .unwrap_or_default();
            let ss = d
                .sunset
                .get(idx)
                .map(|s| extract_hhmm(s))
                .unwrap_or_default();
            daily.push(WeatherDailyPoint {
                date: d.time[idx].clone(),
                min_c: d.temperature_2m_min[idx],
                max_c: d.temperature_2m_max[idx],
                weather_code: d.weather_code[idx],
                sunrise: sr,
                sunset: ss,
            });
        }
    }

    let sunrise = daily
        .first()
        .map(|d| d.sunrise.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "06:00".to_owned());
    let sunset = daily
        .first()
        .map(|d| d.sunset.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "18:00".to_owned());

    let humidity_pct = parsed
        .current
        .relative_humidity_2m
        .unwrap_or(0.0)
        .clamp(0.0, 100.0)
        .round() as u8;

    Ok(WeatherReport {
        city: city.to_owned(),
        lat,
        lon,
        temp_c: parsed.current.temperature_2m,
        feels_like_c: parsed
            .current
            .apparent_temperature
            .unwrap_or(parsed.current.temperature_2m),
        weather_code: parsed.current.weather_code,
        condition: wmo_code_to_condition(parsed.current.weather_code).to_owned(),
        humidity_pct,
        wind_kmh: parsed.current.wind_speed_10m.unwrap_or(0.0).max(0.0),
        sunrise,
        sunset,
        hourly,
        daily,
        fetched_at_ms: chrono::Utc::now().timestamp_millis(),
    })
}

fn build_weather_client() -> Result<reqwest::Client, CoreError> {
    reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .user_agent("GlassIslandMusic/2.0")
        .build()
        .map_err(|err| CoreError::Network(format!("Weather HTTP client error: {err}")))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn weather_get(
    lat: Option<f64>,
    lon: Option<f64>,
    city: Option<String>,
) -> AppResult<WeatherReport> {
    let resolved_lat = lat
        .filter(|v| v.is_finite() && (-90.0..=90.0).contains(v))
        .unwrap_or(DEFAULT_LAT);
    let resolved_lon = lon
        .filter(|v| v.is_finite() && (-180.0..=180.0).contains(v))
        .unwrap_or(DEFAULT_LON);
    let resolved_city = city
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_CITY)
        .to_owned();

    let key = cache_key(resolved_lat, resolved_lon);
    if let Ok(guard) = cache_store().lock() {
        if let Some(entry) = guard.get(&key) {
            if entry.stored_at.elapsed() < CACHE_TTL {
                let mut report = entry.report.clone();
                report.city = resolved_city;
                return Ok(report);
            }
        }
    }

    let client = build_weather_client().map_err(AppError::from)?;
    let url = format!(
        "{FORECAST_API_BASE}?latitude={resolved_lat:.4}&longitude={resolved_lon:.4}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&hourly=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset&timezone=auto&forecast_days=7"
    );

    let resp = client.get(&url).send().await.map_err(|err| {
        AppError::from(CoreError::Network(format!("Weather fetch failed: {err}")))
    })?;
    if !resp.status().is_success() {
        return Err(AppError::from(CoreError::Network(format!(
            "Weather API HTTP {}",
            resp.status().as_u16()
        ))));
    }

    let body = resp
        .text()
        .await
        .map_err(|err| AppError::from(CoreError::Network(format!("Weather read failed: {err}"))))?;

    let report = parse_open_meteo_forecast(&body, &resolved_city, resolved_lat, resolved_lon)
        .map_err(AppError::from)?;

    if let Ok(mut guard) = cache_store().lock() {
        guard.insert(
            key,
            CachedWeather {
                report: report.clone(),
                stored_at: Instant::now(),
            },
        );
    }

    Ok(report)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn weather_search_city(query: String) -> AppResult<Vec<WeatherCityOption>> {
    let trimmed = query.trim();
    if trimmed.chars().count() < 2 {
        return Ok(Vec::new());
    }

    let client = build_weather_client().map_err(AppError::from)?;
    let resp = client
        .get(GEOCODING_API_BASE)
        .query(&[
            ("name", trimmed),
            ("count", "6"),
            ("language", "en"),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(|err| {
            AppError::from(CoreError::Network(format!("City geocoding failed: {err}")))
        })?;

    if !resp.status().is_success() {
        return Err(AppError::from(CoreError::Network(format!(
            "Geocoding API HTTP {}",
            resp.status().as_u16()
        ))));
    }

    let payload: OpenMeteoGeocodingResponse = resp.json().await.map_err(|err| {
        AppError::from(CoreError::Network(format!(
            "Invalid geocoding response: {err}"
        )))
    })?;

    Ok(payload
        .results
        .into_iter()
        .map(|entry| WeatherCityOption {
            name: entry.name,
            country: entry.country.unwrap_or_default(),
            admin1: entry.admin1,
            lat: entry.latitude,
            lon: entry.longitude,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_open_meteo_response_and_maps_wmo_codes() {
        assert_eq!(wmo_code_to_condition(0), "Clear Sky");
        assert_eq!(wmo_code_to_condition(2), "Partly Cloudy");
        assert_eq!(wmo_code_to_condition(61), "Rain");
        assert_eq!(wmo_code_to_condition(95), "Thunderstorm");
        assert_eq!(wmo_code_to_condition(999), "Cloudy");

        let sample = r#"{
            "current": {
                "time": "2026-12-07T14:00",
                "temperature_2m": 24.3,
                "apparent_temperature": 25.1,
                "relative_humidity_2m": 68,
                "weather_code": 2,
                "wind_speed_10m": 11.4
            },
            "hourly": {
                "time": ["2026-12-07T13:00", "2026-12-07T14:00", "2026-12-07T15:00"],
                "temperature_2m": [23.0, 24.3, 24.8],
                "weather_code": [1, 2, 3]
            },
            "daily": {
                "time": ["2026-12-07", "2026-12-08"],
                "temperature_2m_min": [18.2, 17.5],
                "temperature_2m_max": [26.0, 25.4],
                "weather_code": [2, 61],
                "sunrise": ["2026-12-07T06:21", "2026-12-08T06:22"],
                "sunset": ["2026-12-07T17:16", "2026-12-08T17:16"]
            }
        }"#;

        let report =
            parse_open_meteo_forecast(sample, "Hanoi", 21.0285, 105.8542).expect("parse forecast");
        assert_eq!(report.city, "Hanoi");
        assert_eq!(report.condition, "Partly Cloudy");
        assert_eq!(report.humidity_pct, 68);
        assert_eq!(report.sunrise, "06:21");
        assert_eq!(report.sunset, "17:16");
        assert_eq!(report.hourly.len(), 2);
        assert_eq!(report.hourly[0].time, "14:00");
        assert_eq!(report.daily.len(), 2);
        assert_eq!(report.daily[1].weather_code, 61);
    }
}
