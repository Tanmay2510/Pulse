import { z } from "zod";

/**
 * Tool results are summarised BEFORE the model sees them: small models have a short memory,
 * and a list of 2,000 raw quakes would drown the important numbers.
 */

const fdsnFeature = z.object({
  properties: z.object({ mag: z.number().nullable(), place: z.string().nullable().optional(), time: z.number() }),
});

export interface QuakeHistory {
  years: number;
  radiusKm: number;
  minMagnitude: number;
  total: number;
  byBand: Record<string, number>;
  largest: Array<{ magnitude: number; place: string; date: string }>;
  byDecade: Record<string, number>;
}

/** USGS archive answer → counts by size, the 5 largest, and counts per decade. */
export function summarizeHistory(
  body: unknown,
  query: { years: number; radiusKm: number; minMagnitude: number },
): QuakeHistory {
  const features = ((body as { features?: unknown[] })?.features ?? []).flatMap((f) => {
    const parsed = fdsnFeature.safeParse(f);
    return parsed.success && parsed.data.properties.mag !== null ? [parsed.data.properties] : [];
  });
  const band = (m: number) => (m >= 7 ? "M7+" : m >= 6 ? "M6–6.9" : m >= 5 ? "M5–5.9" : "below M5");
  const byBand: Record<string, number> = {};
  const byDecade: Record<string, number> = {};
  for (const q of features) {
    byBand[band(q.mag!)] = (byBand[band(q.mag!)] ?? 0) + 1;
    const decade = `${Math.floor(new Date(q.time).getUTCFullYear() / 10) * 10}s`;
    byDecade[decade] = (byDecade[decade] ?? 0) + 1;
  }
  const largest = [...features]
    .sort((a, b) => b.mag! - a.mag!)
    .slice(0, 5)
    .map((q) => ({ magnitude: q.mag!, place: q.place ?? "unknown place", date: new Date(q.time).toISOString().slice(0, 10) }));
  return { ...query, total: features.length, byBand, largest, byDecade };
}

/** The same history in a few short lines for the model. */
export function historyText(h: QuakeHistory): string {
  if (h.total === 0) return `No quakes of M${h.minMagnitude}+ within ${h.radiusKm} km in the last ${h.years} years (USGS).`;
  const bands = Object.entries(h.byBand)
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
  const decades = Object.entries(h.byDecade)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
  const largest = h.largest.map((q) => `M${q.magnitude.toFixed(1)} ${q.place} (${q.date})`).join("; ");
  return [
    `USGS quake history, ${h.radiusKm} km around, last ${h.years} years, M${h.minMagnitude}+: ${h.total} quakes.`,
    `By size: ${bands}.`,
    `By decade: ${decades}.`,
    `Largest: ${largest}.`,
    `Source: https://earthquake.usgs.gov/earthquakes/search/`,
  ].join("\n");
}

export interface CurrentWeather {
  temperatureC: number;
  windKmh: number;
  gustKmh: number;
  precipitationMm: number;
  usAqi: number | null;
  pm25: number | null;
}

export function weatherText(w: Partial<CurrentWeather>): string {
  const parts = [];
  if (w.temperatureC !== undefined) parts.push(`temperature ${w.temperatureC} °C`);
  if (w.windKmh !== undefined) parts.push(`wind ${w.windKmh} km/h (gusts ${w.gustKmh ?? "?"} km/h)`);
  if (w.precipitationMm !== undefined) parts.push(`precipitation ${w.precipitationMm} mm in the last 15 min`);
  if (w.usAqi !== undefined && w.usAqi !== null) parts.push(`US AQI ${w.usAqi}${w.pm25 ? ` (PM2.5 ${w.pm25} µg/m³)` : ""}`);
  return parts.length ? `Now: ${parts.join(", ")}. Source: https://open-meteo.com/` : "No current data.";
}

/** A list of events, a few short lines each. */
export function eventsText(
  events: Array<{ id?: string; title: string; time: string; distanceKm?: number; url?: string; severity?: string }>,
  limit = 8,
  /** F11 (chat): write each title as an app link `[title](event://id)` the model can copy. */
  appLinks = false,
): string {
  if (events.length === 0) return "No other events found.";
  return events
    .slice(0, limit)
    .map((e) => {
      const name = appLinks && e.id ? `[${e.title.replace(/[[\]]/g, "")}](event://${e.id})` : e.title;
      return `- ${name} (${e.time.slice(0, 16).replace("T", " ")} UTC${e.distanceKm !== undefined ? `, ${Math.round(e.distanceKm)} km away` : ""}${e.severity ? `, ${e.severity}` : ""})${e.url && !appLinks ? ` ${e.url}` : ""}`;
    })
    .join("\n");
}

/** Keeps any one tool result from flooding the model's memory. */
export function clip(text: string, max = 1500): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…(cut short)`;
}
