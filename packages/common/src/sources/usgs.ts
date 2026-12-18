import { z } from "zod";
import { geoEventSchema, type GeoEvent } from "../events/schemas";
import { quakeSeverity } from "../events/severity";

/**
 * USGS real-time earthquake feed -> our GeoEvent shape.
 * Feed docs: https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php
 */

export const USGS_FEED_BASE = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary";
/** all_hour is polled every minute; all_week is fetched once when this copy becomes leader (backfill). */
export type UsgsFeed = "all_hour" | "all_day" | "all_week";

/** The outer feed. Each feature is checked separately, so one bad quake doesn't spoil the rest. */
export const usgsFeedSchema = z.object({
  metadata: z.object({ generated: z.number(), count: z.number() }).partial().optional(),
  features: z.array(z.unknown()),
});

/** One quake as USGS sends it. Many fields can be null, so we accept that. */
export const usgsFeatureSchema = z.object({
  id: z.string().min(1),
  properties: z.object({
    mag: z.number().nullable(),
    place: z.string().nullable().optional(),
    time: z.number(),
    updated: z.number(),
    url: z.string().nullable().optional(),
    title: z.string().nullable().optional(),
    type: z.string(),
    magType: z.string().nullable().optional(),
    tsunami: z.number().nullable().optional(),
    felt: z.number().nullable().optional(),
    alert: z.string().nullable().optional(),
    sig: z.number().nullable().optional(),
    status: z.string().nullable().optional(),
    net: z.string().nullable().optional(),
  }),
  geometry: z.object({
    type: z.literal("Point"),
    coordinates: z.array(z.number()).min(2), // [lon, lat, depthKm]
  }),
});

export type NormalizeResult =
  | { ok: true; event: GeoEvent }
  | { ok: false; reason: "invalid" | "not-an-earthquake"; detail?: string };

/**
 * Turns one USGS feature into a GeoEvent.
 * Key rule: GeoJSON coordinates must be [lon, lat] only, so USGS's third number (depth) moves to details.depthKm.
 * Quarry blasts, explosions and other non-earthquake events are skipped.
 */
export function normalizeUsgsFeature(raw: unknown): NormalizeResult {
  const parsed = usgsFeatureSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "invalid", detail: parsed.error.issues[0]?.message };

  const { id, properties: p, geometry } = parsed.data;
  if (p.type !== "earthquake") return { ok: false, reason: "not-an-earthquake", detail: p.type };

  const [lon, lat, depthKm] = geometry.coordinates as [number, number, number | undefined];
  const magnitude = p.mag ?? undefined;

  const candidate: GeoEvent = {
    id: `usgs:${id}`,
    source: "usgs",
    externalId: id,
    category: "earthquakes",
    title: p.title ?? `M ${magnitude ?? "?"} - ${p.place ?? "Unknown location"}`,
    time: new Date(p.time).toISOString(),
    sourceUpdatedAt: new Date(p.updated).toISOString(),
    status: "open",
    severity: quakeSeverity(magnitude),
    ...(magnitude === undefined ? {} : { magnitude }),
    ...(p.magType ? { magnitudeUnit: p.magType } : {}),
    location: { lon, lat },
    ...(p.url ? { url: p.url } : {}),
    details: {
      depthKm: depthKm ?? null,
      place: p.place ?? null,
      magType: p.magType ?? null,
      tsunami: p.tsunami === 1,
      felt: p.felt ?? null,
      alert: p.alert ?? null, // USGS PAGER impact level: green / yellow / orange / red
      sig: p.sig ?? null,
      reviewStatus: p.status ?? null, // automatic or reviewed (by a seismologist)
      network: p.net ?? null,
    },
  };

  // Final safety net: the result must match the shared GeoEvent contract.
  const checked = geoEventSchema.safeParse(candidate);
  if (!checked.success) return { ok: false, reason: "invalid", detail: checked.error.issues[0]?.message };
  return { ok: true, event: checked.data };
}

/**
 * Dedup key: one per version of each quake. USGS bumps `updated` whenever it revises a quake,
 * so a revision gets a new key and is published again; an unchanged quake is not.
 */
export function usgsDedupKey(event: Pick<GeoEvent, "externalId" | "sourceUpdatedAt">): string {
  return `dedup:usgs:${event.externalId}:${Date.parse(event.sourceUpdatedAt)}`;
}
