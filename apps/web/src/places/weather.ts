import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/session";

/** One weather + air-quality snapshot for a place ("WeatherReading" in docs/API_CONTRACTS.md). */
export interface WeatherReading {
  placeId: string;
  time: string;
  temperatureC: number;
  windKmh: number;
  gustKmh: number;
  precipitationMm: number;
  weatherCode: number;
  usAqi: number | null;
  pm25: number | null;
}

/** The last 48 hours of readings for one of your places (refreshed every 10 minutes). */
export function useWeather(placeId: string, enabled = true) {
  return useQuery({
    queryKey: ["weather", placeId],
    queryFn: async () => (await api.request<{ readings: WeatherReading[] }>(`/api/weather/${encodeURIComponent(placeId)}?hours=48`)).readings,
    enabled,
    staleTime: 5 * 60_000,
    refetchInterval: 10 * 60_000,
  });
}

/** US AQI bands (from the US EPA), with words people understand. */
export function aqiLevel(aqi: number | null): { label: string; color: string } {
  if (aqi === null) return { label: "No data", color: "#94a3b8" };
  if (aqi <= 50) return { label: "Good", color: "#22c55e" };
  if (aqi <= 100) return { label: "Moderate", color: "#eab308" };
  if (aqi <= 150) return { label: "Unhealthy for sensitive groups", color: "#f97316" };
  if (aqi <= 200) return { label: "Unhealthy", color: "#ef4444" };
  if (aqi <= 300) return { label: "Very unhealthy", color: "#a855f7" };
  return { label: "Hazardous", color: "#9f1239" };
}

/** WMO weather codes (what Open-Meteo sends) in plain words. */
export function weatherLabel(code: number): string {
  if (code === 0) return "Clear";
  if (code <= 2) return "Partly cloudy";
  if (code === 3) return "Cloudy";
  if (code === 45 || code === 48) return "Fog";
  if (code >= 51 && code <= 57) return "Drizzle";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "Rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "Snow";
  if (code >= 95) return "Thunderstorm";
  return "Unknown";
}

/** "from 8 to 14 °C" for screen readers, describing a chart in words. */
export function describeRange(values: number[], unit: string): string {
  if (values.length === 0) return "no data yet";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const last = values.at(-1)!;
  const f = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  return `from ${f(min)} to ${f(max)} ${unit}, now ${f(last)} ${unit}`;
}
