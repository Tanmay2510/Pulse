import { z } from "zod";
import { KNOWN_CATEGORIES, type GeoEvent } from "@earth-pulse/common";
import type { EventDoc, Revision } from "./model";

/**
 * event-service's decisions, as pure functions (no database, easy to test).
 */

const HOUR = 60 * 60 * 1000;
export const WINDOWS = { "1h": HOUR, "24h": 24 * HOUR, "7d": 7 * 24 * HOUR } as const;
export type Window = keyof typeof WINDOWS;

/** What to do with an incoming event, given what we already stored. */
export type UpsertPlan =
  | { kind: "create"; revision: Revision }
  | { kind: "update"; revision?: Revision } // a newer version from the source
  | { kind: "touch" } // same version seen again: just note that we saw it
  | { kind: "stale" }; // older than what we have (arrived late): ignore it

export function planUpsert(
  existing: Pick<EventDoc, "sourceUpdatedAt" | "magnitude" | "title"> | null,
  incoming: GeoEvent,
): UpsertPlan {
  const incomingAt = new Date(incoming.sourceUpdatedAt);
  const version: Revision = {
    at: incomingAt,
    title: incoming.title,
    ...(incoming.magnitude === undefined ? {} : { magnitude: incoming.magnitude }),
  };
  if (!existing) return { kind: "create", revision: version };

  const existingAt = existing.sourceUpdatedAt.getTime();
  if (incomingAt.getTime() < existingAt) return { kind: "stale" };
  if (incomingAt.getTime() === existingAt) return { kind: "touch" };

  // Keep a history entry only when something people care about changed.
  const changed = existing.magnitude !== incoming.magnitude || existing.title !== incoming.title;
  return changed ? { kind: "update", revision: version } : { kind: "update" };
}

/** Replayed quakes (F4) clean themselves up after this long. */
export const REPLAY_TTL_MS = 24 * 60 * 60 * 1000;

/** The fields to store for an event (everything except _id, firstSeenAt and revisions). */
export function toStoredFields(event: GeoEvent, now: Date) {
  return {
    source: event.source,
    externalId: event.externalId,
    category: event.category,
    title: event.title,
    time: new Date(event.time),
    sourceUpdatedAt: new Date(event.sourceUpdatedAt),
    lastSeenAt: now,
    status: event.status,
    severity: event.severity,
    magnitude: event.magnitude,
    magnitudeUnit: event.magnitudeUnit,
    location: { type: "Point" as const, coordinates: [event.location.lon, event.location.lat] as [number, number] },
    ...(event.track && event.track.length >= 2
      ? { track: { type: "LineString" as const, coordinates: event.track } }
      : {}),
    url: event.url,
    details: event.details,
    // A replay is marked as such, and MongoDB deletes it by itself once expireAt has passed.
    ...(event.replay ? { replay: event.replay, expireAt: new Date(now.getTime() + REPLAY_TTL_MS) } : {}),
  };
}

/** The shape the API and live updates send to browsers ("GeoEventDoc" in API_CONTRACTS). */
export function toApi(doc: EventDoc) {
  return {
    id: doc._id,
    source: doc.source,
    externalId: doc.externalId,
    category: doc.category,
    title: doc.title,
    time: doc.time.toISOString(),
    sourceUpdatedAt: doc.sourceUpdatedAt.toISOString(),
    lastSeenAt: doc.lastSeenAt.toISOString(),
    status: doc.status,
    severity: doc.severity,
    ...(doc.magnitude === undefined || doc.magnitude === null ? {} : { magnitude: doc.magnitude }),
    ...(doc.magnitudeUnit ? { magnitudeUnit: doc.magnitudeUnit } : {}),
    location: { type: "Point" as const, coordinates: doc.location.coordinates },
    ...(doc.track?.coordinates?.length ? { track: doc.track } : {}),
    ...(doc.url ? { url: doc.url } : {}),
    details: doc.details ?? {},
    revisions: (doc.revisions ?? []).map((r) => ({
      at: new Date(r.at).toISOString(),
      title: r.title,
      ...(r.magnitude === undefined || r.magnitude === null ? {} : { magnitude: r.magnitude }),
    })),
    ...(doc.replay ? { replay: doc.replay } : {}),
  };
}
export type ApiEvent = ReturnType<typeof toApi>;

// --- Query parameters ------------------------------------------------------------------

const csv = z
  .string()
  .optional()
  .transform((value) =>
    value
      ? value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
  )
  .pipe(z.array(z.string().max(40)).max(KNOWN_CATEGORIES.length + 10));

export const listQuerySchema = z.object({
  window: z.enum(["1h", "24h", "7d"]).default("24h"),
  categories: csv,
  minMagnitude: z.coerce.number().min(-2).max(10).optional(),
  status: z.enum(["open", "all"]).default("all"),
  limit: z.coerce.number().int().min(1).max(5000).default(2000),
});

export const nearQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(1).max(2000).default(300),
  window: z.enum(["1h", "24h", "7d"]).default("7d"),
  categories: csv,
  minMagnitude: z.coerce.number().min(-2).max(10).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

/** Turns list filters into a MongoDB query. */
export function mongoFilter(
  q: { window: Window; categories: string[]; minMagnitude?: number; status?: "open" | "all" },
  now: number,
) {
  return {
    time: { $gte: new Date(now - WINDOWS[q.window]) },
    ...(q.categories.length ? { category: { $in: q.categories } } : {}),
    ...(q.minMagnitude === undefined ? {} : { magnitude: { $gte: q.minMagnitude } }),
    ...(q.status === "open" ? { status: "open" as const } : {}),
  };
}

/** Does this quake belong on the "biggest quakes in the last 24 h" leaderboard? (Never a replay.) */
export function isRankableQuake(event: GeoEvent, now: number): boolean {
  return (
    !event.replay &&
    event.category === "earthquakes" &&
    event.magnitude !== undefined &&
    now - Date.parse(event.time) <= WINDOWS["24h"]
  );
}

/** Is this event current enough for the "active events" GEO set (open, last 7 days, not a replay)? */
export function isActive(event: GeoEvent, now: number): boolean {
  return !event.replay && event.status === "open" && now - Date.parse(event.time) <= WINDOWS["7d"];
}

/** Redis GEO sets can't store points too close to the poles. */
export function fitsRedisGeo(lat: number): boolean {
  return Math.abs(lat) <= 85.05112878;
}
