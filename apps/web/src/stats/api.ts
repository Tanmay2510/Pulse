import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/session";

/** GET /api/stats (F12). Shapes match docs/API_CONTRACTS.md. */
export interface TopQuake {
  id: string;
  title: string;
  magnitude: number;
  time: string;
  lat: number;
  lon: number;
  url: string | null;
}
export interface HourBucket {
  hour: string;
  count: number;
  maxMagnitude: number | null;
}
export interface Stats {
  topQuakes24h: TopQuake[];
  countsByCategory: { "24h": Record<string, number>; "7d": Record<string, number> };
  quakesPerHour24h: HourBucket[];
  totals: { quakes24h: number; quakes7d: number; openNatural: number; biggest24h: TopQuake | null; busiestHour: HourBucket | null };
  generatedAt: string;
}

export interface SourceHealth {
  name: string;
  lastPollAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  lastCount: number;
  emittedTotal: number;
  status: "ok" | "failing" | "stale" | "waiting";
  healthy: boolean;
  cadenceSeconds: number;
}

export function useStats() {
  return useQuery({
    queryKey: ["stats"],
    queryFn: () => api.request<Stats>("/api/stats", { auth: false }),
    refetchInterval: 60_000, // the server caches for 60 s anyway
  });
}

/** Source health, refreshed every 30 s (also while the tab is in the background is not needed). */
export function useSources() {
  return useQuery({
    queryKey: ["sources"],
    queryFn: () => api.request<{ sources: SourceHealth[]; leader: boolean }>("/api/sources", { auth: false }),
    refetchInterval: 30_000,
  });
}

/** Pure: chart rows for the category bars, biggest first, with labels. */
export function categoryRows(counts: Record<string, number>, label: (c: string) => string): Array<{ category: string; label: string; count: number }> {
  return Object.entries(counts)
    .map(([category, count]) => ({ category, label: label(category), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** "14:00" in the viewer's time zone. */
export const hourLabel = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const SOURCE_INFO: Record<string, { label: string; what: string }> = {
  usgs: { label: "USGS earthquakes", what: "Real-time quake feed" },
  eonet: { label: "NASA EONET", what: "Wildfires, storms, volcanoes…" },
  "open-meteo": { label: "Open-Meteo", what: "Weather and air quality for your places" },
};
