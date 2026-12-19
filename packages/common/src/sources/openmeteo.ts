import { z } from "zod";
import { geoEventSchema, weatherReadingSchema, type GeoEvent, type Severity, type WeatherReading } from "../events/schemas";
import { aqiSeverity, gustSeverity } from "../events/severity";

/**
 * Open-Meteo (free, no key) -> WeatherReadings for watched places, and "extreme weather" events (F8).
 * Docs: https://open-meteo.com/en/docs and https://open-meteo.com/en/docs/air-quality-api
 */

export const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
export const AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";

/** The query strings we send (times in UTC, so they're easy to compare). */
export function forecastQuery(lat: number, lon: number): string {
  return new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: "temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,weather_code",
    timezone: "GMT",
  }).toString();
}
export function airQualityQuery(lat: number, lon: number): string {
  return new URLSearchParams({ latitude: String(lat), longitude: String(lon), current: "us_aqi,pm2_5", timezone: "GMT" }).toString();
}

export const forecastSchema = z.object({
  current: z.object({
    time: z.string(),
    temperature_2m: z.number(),
    precipitation: z.number(),
    wind_speed_10m: z.number(),
    wind_gusts_10m: z.number(),
    weather_code: z.number().int(),
  }),
});
export const airQualitySchema = z.object({
  current: z.object({ time: z.string(), us_aqi: z.number().nullable(), pm2_5: z.number().nullable() }),
});

/** "2026-12-19T07:30" (UTC, as asked for with timezone=GMT) → "2026-12-19T07:30:00.000Z" */
export function utcTime(openMeteoTime: string): string {
  return new Date(`${openMeteoTime}${openMeteoTime.length === 16 ? ":00" : ""}Z`).toISOString();
}

/**
 * Many places can share one weather "cell": we round to 0.1° (about 11 km) and fetch each
 * cell once. "35.68,139.69" and "35.71,139.66" both become "35.7,139.7".
 */
export function weatherCell(lat: number, lon: number): { key: string; lat: number; lon: number } {
  const r = (n: number) => Math.round(n * 10) / 10;
  const cell = { lat: r(lat), lon: r(lon) };
  // Avoid "-0" in keys.
  return { key: `${cell.lat + 0},${cell.lon + 0}`, lat: cell.lat + 0, lon: cell.lon + 0 };
}

/** Groups places by weather cell: one fetch per cell, however many places are in it. */
export function groupByCell<T extends { lat: number; lon: number }>(places: T[]): Map<string, { lat: number; lon: number; places: T[] }> {
  const groups = new Map<string, { lat: number; lon: number; places: T[] }>();
  for (const place of places) {
    const cell = weatherCell(place.lat, place.lon);
    const group = groups.get(cell.key) ?? { lat: cell.lat, lon: cell.lon, places: [] };
    group.places.push(place);
    groups.set(cell.key, group);
  }
  return groups;
}

/** Builds one place's reading from the two answers (air quality may be missing). */
export function buildReading(
  place: { id: string; lat: number; lon: number },
  forecast: unknown,
  airQuality: unknown,
): WeatherReading {
  const f = forecastSchema.parse(forecast).current;
  const aq = airQualitySchema.safeParse(airQuality);
  return weatherReadingSchema.parse({
    placeId: place.id,
    time: utcTime(f.time),
    lat: place.lat,
    lon: place.lon,
    temperatureC: f.temperature_2m,
    windKmh: f.wind_speed_10m,
    gustKmh: f.wind_gusts_10m,
    precipitationMm: f.precipitation,
    weatherCode: f.weather_code,
    usAqi: aq.success ? aq.data.current.us_aqi : null,
    pm25: aq.success ? aq.data.current.pm2_5 : null,
  });
}

/** When a reading counts as "extreme" (docs/API_CONTRACTS.md 4.4). Tests and demos can override them. */
export interface WeatherThresholds {
  gustKmh: number;
  heatC: number;
  coldC: number;
  rainMmPer15Min: number;
  usAqi: number;
}
export const DEFAULT_THRESHOLDS: WeatherThresholds = { gustKmh: 75, heatC: 40, coldC: -20, rainMmPer15Min: 7.5, usAqi: 151 };

type ExtremeKind = "gust" | "heat" | "cold" | "rain" | "aqi";

/**
 * Turns a reading into "extreme weather" events, which then flow through the normal pipeline
 * (event-service → alert-service), so alerts work with no extra code.
 * The id has the day in it: one event (so at most one alert) per place, kind and day.
 * These events are PRIVATE to the place's owner (event-service keeps them out of public lists).
 */
export function weatherExtremes(
  reading: WeatherReading,
  placeName: string,
  thresholds: WeatherThresholds = DEFAULT_THRESHOLDS,
): GeoEvent[] {
  const day = reading.time.slice(0, 10);
  const found: Array<{ kind: ExtremeKind; category: "weather" | "airQuality"; title: string; severity: Severity; magnitude: number; unit: string }> = [];

  if (reading.gustKmh >= thresholds.gustKmh) {
    const sev = gustSeverity(reading.gustKmh);
    found.push({ kind: "gust", category: "weather", title: `Wind gusts of ${Math.round(reading.gustKmh)} km/h at ${placeName}`, severity: sev === "info" ? "severe" : sev, magnitude: reading.gustKmh, unit: "km/h" });
  }
  if (reading.temperatureC >= thresholds.heatC) {
    found.push({ kind: "heat", category: "weather", title: `Extreme heat: ${reading.temperatureC.toFixed(1)} °C at ${placeName}`, severity: "severe", magnitude: reading.temperatureC, unit: "°C" });
  }
  if (reading.temperatureC <= thresholds.coldC) {
    found.push({ kind: "cold", category: "weather", title: `Extreme cold: ${reading.temperatureC.toFixed(1)} °C at ${placeName}`, severity: "severe", magnitude: reading.temperatureC, unit: "°C" });
  }
  if (reading.precipitationMm >= thresholds.rainMmPer15Min) {
    found.push({ kind: "rain", category: "weather", title: `Heavy rain: ${reading.precipitationMm.toFixed(1)} mm in 15 min at ${placeName}`, severity: "severe", magnitude: reading.precipitationMm, unit: "mm/15 min" });
  }
  if (reading.usAqi !== null && reading.usAqi >= thresholds.usAqi) {
    const sev = aqiSeverity(reading.usAqi);
    found.push({ kind: "aqi", category: "airQuality", title: `Unhealthy air: US AQI ${Math.round(reading.usAqi)} at ${placeName}`, severity: sev === "info" ? "moderate" : sev, magnitude: reading.usAqi, unit: "US AQI" });
  }

  return found.map((x) =>
    geoEventSchema.parse({
      id: `open-meteo:${reading.placeId}:${x.kind}:${day}`,
      source: "open-meteo",
      externalId: `${reading.placeId}:${x.kind}:${day}`,
      category: x.category,
      title: x.title,
      time: reading.time,
      sourceUpdatedAt: reading.time,
      status: "open",
      severity: x.severity,
      magnitude: Math.round(x.magnitude * 10) / 10,
      magnitudeUnit: x.unit,
      location: { lon: reading.lon, lat: reading.lat },
      url: "https://open-meteo.com/",
      details: { placeId: reading.placeId, kind: x.kind, reading },
    }),
  );
}

/** Events that belong to one person's place and must never be shown publicly. */
export const isPrivateEvent = (event: { source: string }) => event.source === "open-meteo";
