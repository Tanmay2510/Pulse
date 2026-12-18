import { z } from "zod";
import { geoEventSchema, type GeoEvent } from "../events/schemas";
import { naturalEventSeverity } from "../events/severity";

/**
 * NASA EONET v3 (Earth Observatory Natural Event Tracker) -> our GeoEvent shape.
 * API docs: https://eonet.gsfc.nasa.gov/docs/v3
 *
 * One EONET event has a list of geometries over time (e.g. a storm's position every 6 hours).
 * We keep: the newest geometry as the event's location, a series of Points as a `track`,
 * and a Polygon (e.g. a burned area) as its centroid plus the polygon itself.
 */

export const EONET_URL = "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30";

export const eonetFeedSchema = z.object({ events: z.array(z.unknown()) });

const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).rest(z.number());

const geometrySchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("Point"),
    date: z.iso.datetime(),
    coordinates: position,
    magnitudeValue: z.number().nullable().optional(),
    magnitudeUnit: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal("Polygon"),
    date: z.iso.datetime(),
    coordinates: z.array(z.array(position).min(3)).min(1), // [outer ring, holes...]
    magnitudeValue: z.number().nullable().optional(),
    magnitudeUnit: z.string().nullable().optional(),
  }),
]);

export const eonetEventSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().nullable().optional(),
  link: z.string().optional(),
  closed: z.string().nullable().optional(),
  categories: z.array(z.object({ id: z.string().min(1), title: z.string().optional() })).min(1),
  sources: z.array(z.object({ id: z.string(), url: z.string() })).default([]),
  geometry: z.array(geometrySchema).min(1),
});
export type EonetEvent = z.infer<typeof eonetEventSchema>;

export type EonetNormalizeResult =
  | { ok: true; event: GeoEvent }
  | { ok: false; reason: "invalid" | "skipped"; detail?: string };

/** EONET's `magnitudeUnit` strings, shown nicely. */
const UNITS: Record<string, string> = { kts: "kts", acres: "acres", "NM^2": "NM²" };

export function normalizeEonetEvent(raw: unknown): EonetNormalizeResult {
  const parsed = eonetEventSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "invalid", detail: parsed.error.issues[0]?.message };
  const e = parsed.data;

  const category = e.categories[0]!.id;
  // We already get earthquakes, in more detail, from USGS.
  if (category === "earthquakes") return { ok: false, reason: "skipped", detail: "earthquakes come from USGS" };

  const geometries = [...e.geometry].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const first = geometries[0]!;
  const latest = geometries.at(-1)!;

  let location: { lon: number; lat: number };
  let polygon: Array<Array<[number, number]>> | undefined;
  if (latest.type === "Point") {
    location = { lon: latest.coordinates[0], lat: latest.coordinates[1] };
  } else {
    polygon = latest.coordinates.map((ring) => ring.map(([lon, lat]) => [lon, lat] as [number, number]));
    location = centroid(polygon[0]!);
  }

  // A storm's positions over time become its path (oldest → newest).
  const points = geometries.filter((g) => g.type === "Point");
  const track = points.length >= 2 ? points.map((g) => [g.coordinates[0], g.coordinates[1]] as [number, number]) : undefined;

  // The newest geometry that has a size (wind speed, area…).
  const sized = [...geometries].reverse().find((g) => typeof g.magnitudeValue === "number");
  const magnitude = sized?.magnitudeValue ?? undefined;
  const magnitudeUnit = sized?.magnitudeUnit ? (UNITS[sized.magnitudeUnit] ?? sized.magnitudeUnit) : undefined;

  const candidate: GeoEvent = {
    id: `eonet:${e.id}`,
    source: "eonet",
    externalId: e.id,
    category,
    title: e.title,
    time: new Date(first.date).toISOString(), // when it started
    sourceUpdatedAt: new Date(latest.date).toISOString(), // its latest observation
    status: e.closed ? "closed" : "open",
    severity: naturalEventSeverity(category, magnitude, magnitudeUnit),
    ...(magnitude === undefined ? {} : { magnitude }),
    ...(magnitudeUnit ? { magnitudeUnit } : {}),
    location,
    ...(track ? { track } : {}),
    ...(firstUrl(e) ? { url: firstUrl(e) } : {}),
    details: {
      categoryTitle: e.categories[0]!.title ?? category,
      description: e.description ?? null,
      eonetLink: e.link ?? null,
      sources: e.sources.map((s) => ({ id: s.id, url: s.url })),
      observations: geometries.length,
      ...(polygon ? { polygon } : {}),
    },
  };

  const checked = geoEventSchema.safeParse(candidate);
  if (!checked.success) return { ok: false, reason: "invalid", detail: checked.error.issues[0]?.message };
  return { ok: true, event: checked.data };
}

function firstUrl(e: EonetEvent): string | undefined {
  const candidates = [...e.sources.map((s) => s.url), e.link ?? ""];
  return candidates.find((url) => z.url().safeParse(url).success);
}

/**
 * The middle of a polygon (its "centroid"), using the shoelace formula on the outer ring.
 * Treats the small area as flat, which is fine for fires and floods. Falls back to the
 * average of the corners if the area is zero.
 */
export function centroid(ring: Array<[number, number]>): { lon: number; lat: number } {
  const pts = ring.length > 1 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[(i + 1) % pts.length]!;
    const cross = x1 * y2 - x2 * y1;
    area += cross;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  if (Math.abs(area) < 1e-12) {
    return {
      lon: pts.reduce((sum, p) => sum + p[0], 0) / pts.length,
      lat: pts.reduce((sum, p) => sum + p[1], 0) / pts.length,
    };
  }
  area /= 2;
  return { lon: cx / (6 * area), lat: cy / (6 * area) };
}

/**
 * Dedup key: a new key whenever EONET adds an observation (more geometries, or a newer date),
 * so storm updates are published again but unchanged events are not.
 */
export function eonetDedupKey(event: Pick<GeoEvent, "externalId" | "sourceUpdatedAt" | "details">): string {
  return `dedup:eonet:${event.externalId}:${String(event.details.observations ?? 0)}:${Date.parse(event.sourceUpdatedAt)}`;
}

/** The "closed" version of an event we published before: same data, status closed. */
export function closedVersion(event: GeoEvent): GeoEvent {
  return { ...event, status: "closed" };
}
