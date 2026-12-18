import { normalizeUsgsFeature, type GeoEvent } from "@earth-pulse/common";
import type { Scenario } from "./scenarios";

/**
 * The replay "maths", as pure functions:
 *   1. build the USGS archive (FDSN) query for a scenario
 *   2. turn the answer into a timetable: when to send each quake, with its time moved to "now"
 */

export const FDSN_BASE = "https://earthquake.usgs.gov/fdsnws/event/1/query";

export function fdsnQueryUrl(scenario: Scenario, base: string = FDSN_BASE): string {
  const params = new URLSearchParams({
    format: "geojson",
    starttime: scenario.start,
    endtime: scenario.end,
    latitude: String(scenario.center.lat),
    longitude: String(scenario.center.lon),
    maxradiuskm: String(scenario.radiusKm),
    minmagnitude: String(scenario.minMagnitude),
    orderby: "time-asc",
    limit: "2000",
  });
  return `${base}?${params.toString()}`;
}

export interface ReplayItem {
  /** When to send it (epoch ms). */
  sendAt: number;
  /** The quake as it will be published: new id, "[Replay]" title, times moved to sendAt. */
  event: GeoEvent;
}

export interface ReplayPlan {
  items: ReplayItem[];
  skipped: number;
  /** How long the replay takes at this speed (ms). */
  durationMs: number;
  /** How long the real sequence took (ms). */
  originalSpanMs: number;
}

/**
 * Time shifting: the first quake is sent at `startAt`, and every later quake keeps its real
 * spacing from the first one, divided by `speed` (600 = ten real hours in one minute).
 * Each quake's own time becomes the moment it's sent, so the globe treats it as happening now.
 */
export function planReplay(
  features: unknown[],
  scenario: Pick<Scenario, "name">,
  options: { speed: number; startAt: number },
): ReplayPlan {
  if (!(options.speed > 0)) throw new Error("speed must be greater than 0");

  const quakes: GeoEvent[] = [];
  let skipped = 0;
  for (const feature of features) {
    const result = normalizeUsgsFeature(feature);
    if (result.ok) quakes.push(result.event);
    else skipped++;
  }
  quakes.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  if (quakes.length === 0) return { items: [], skipped, durationMs: 0, originalSpanMs: 0 };

  const firstTime = Date.parse(quakes[0]!.time);
  const items = quakes.map((quake) => {
    const sendAt = options.startAt + Math.round((Date.parse(quake.time) - firstTime) / options.speed);
    const shifted = new Date(sendAt).toISOString();
    const event: GeoEvent = {
      ...quake,
      id: replayId(scenario.name, quake.externalId),
      title: `[Replay] ${quake.title}`,
      time: shifted,
      sourceUpdatedAt: shifted,
      replay: { scenario: scenario.name, originalTime: quake.time },
    };
    return { sendAt, event };
  });

  const originalSpanMs = Date.parse(quakes.at(-1)!.time) - firstTime;
  return { items, skipped, durationMs: items.at(-1)!.sendAt - options.startAt, originalSpanMs };
}

/** Replays get their own ids, so they never overwrite the real quake (`usgs:…`). */
export function replayId(scenario: string, usgsId: string): string {
  return `replay:${scenario}:${usgsId}`;
}

/** 246_000 → "4 min 6 s" */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours) return `${hours} h ${minutes} min`;
  if (minutes) return `${minutes} min ${seconds} s`;
  return `${seconds} s`;
}
