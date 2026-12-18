import type { ApiEvent, TimeWindow } from "./types";

/**
 * Pure helpers for the list of events the page keeps in memory.
 * The page loads the last 7 days once, then filters in the browser (instant to switch),
 * and live updates are merged in place.
 */

const HOUR = 60 * 60 * 1000;
export const WINDOW_MS: Record<TimeWindow, number> = { "1h": HOUR, "24h": 24 * HOUR, "7d": 7 * 24 * HOUR };
export const MAX_EVENTS = 5000;

/**
 * Adds or replaces one event in a newest-first list (by id), keeps it sorted,
 * and drops anything older than 7 days or beyond MAX_EVENTS.
 */
export function mergeEvent(list: ApiEvent[], incoming: ApiEvent, now: number = Date.now()): ApiEvent[] {
  const without = list.filter((event) => event.id !== incoming.id);
  const merged = [incoming, ...without]
    .filter((event) => now - Date.parse(event.time) <= WINDOW_MS["7d"])
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  return merged.slice(0, MAX_EVENTS);
}

/** True when the event wasn't in the list before (a brand-new arrival, not a revision). */
export function isNewArrival(list: ApiEvent[], incoming: ApiEvent): boolean {
  return !list.some((event) => event.id === incoming.id);
}

export interface Filters {
  window: TimeWindow;
  minMagnitude: number;
}

export function filterEvents(list: ApiEvent[], filters: Filters, now: number = Date.now()): ApiEvent[] {
  const since = now - WINDOW_MS[filters.window];
  return list.filter(
    (event) =>
      Date.parse(event.time) >= since &&
      (filters.minMagnitude <= 0 || (event.magnitude ?? -Infinity) >= filters.minMagnitude),
  );
}

/** Text search over place names, e.g. "japan" or "alaska". Best matches first, then newest. */
export function searchEvents(list: ApiEvent[], query: string, limit = 8): ApiEvent[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  return list
    .filter((event) => placeOf(event).toLowerCase().includes(q))
    .sort((a, b) => {
      const aStarts = placeOf(a).toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = placeOf(b).toLowerCase().startsWith(q) ? 0 : 1;
      return aStarts - bStarts || (b.magnitude ?? 0) - (a.magnitude ?? 0);
    })
    .slice(0, limit);
}

/** "M 4.3 - 112 km E of Miyako, Japan" → "112 km E of Miyako, Japan" */
export function placeOf(event: Pick<ApiEvent, "title" | "details">): string {
  const place = typeof event.details?.place === "string" ? event.details.place : null;
  return place ?? event.title.replace(/^M\s*[\d.?-]+\s*-\s*/i, "");
}

/** The biggest quake in a list (used to choose where the globe starts looking). */
export function biggest(list: ApiEvent[]): ApiEvent | undefined {
  return list.reduce<ApiEvent | undefined>(
    (best, event) => ((event.magnitude ?? -Infinity) > (best?.magnitude ?? -Infinity) ? event : best),
    undefined,
  );
}
