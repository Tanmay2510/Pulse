import { z } from "zod";
import { KNOWN_CATEGORIES, placeSchema, type Place } from "@earth-pulse/common";
import { PLACE_LABELS, type PlaceDoc } from "./model";

/**
 * places-service's rules, as pure functions (no database, easy to test).
 */

export const MAX_PLACES_PER_USER = 20;

/** The hazards a new place watches unless the user picks others. */
export const DEFAULT_CATEGORIES = ["earthquakes", "weather", "airQuality", "wildfires", "severeStorms", "volcanoes", "floods"];

/** The fields of a place and their limits (no defaults, so it can also check partial edits). */
const placeFields = z.object({
  name: z.string().trim().min(1, "Give the place a name").max(60, "Keep the name under 60 characters"),
  label: z.enum(PLACE_LABELS),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  radiusKm: z.number().min(10, "The circle must be at least 10 km").max(1000, "The circle can be at most 1000 km"),
  minMagnitude: z.number().min(2.5).max(8),
  categories: z
    .array(z.enum(KNOWN_CATEGORIES))
    .min(1, "Pick at least one kind of event to watch")
    .max(KNOWN_CATEGORIES.length)
    .transform((list) => [...new Set(list)]),
});

/** What a user sends to create a place. Missing optional fields get sensible defaults. */
export const placeInputSchema = placeFields.extend({
  label: placeFields.shape.label.default("other"),
  radiusKm: placeFields.shape.radiusKm.default(300),
  minMagnitude: placeFields.shape.minMagnitude.default(4.5),
  categories: placeFields.shape.categories.default(DEFAULT_CATEGORIES as Array<(typeof KNOWN_CATEGORIES)[number]>),
});
export type PlaceInput = z.infer<typeof placeInputSchema>;

/**
 * An edit: any subset of the fields, but at least one. Built from the fields WITHOUT defaults,
 * otherwise editing only the radius would quietly reset the label, magnitude and categories.
 */
export const placePatchSchema = placeFields
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Nothing to change")
  .refine((patch) => (patch.lat === undefined) === (patch.lon === undefined), "Send lat and lon together");
export type PlacePatch = z.infer<typeof placePatchSchema>;

/** Turns an edit into a MongoDB `$set`. */
export function patchToSet(patch: PlacePatch) {
  const { lat, lon, ...rest } = patch;
  return {
    ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
    ...(lat !== undefined && lon !== undefined ? { location: { type: "Point" as const, coordinates: [lon, lat] } } : {}),
  };
}

/** The fields to store for a new place. */
export function inputToDoc(userId: string, input: PlaceInput) {
  return {
    userId,
    name: input.name,
    label: input.label,
    location: { type: "Point" as const, coordinates: [input.lon, input.lat] as [number, number] },
    radiusKm: input.radiusKm,
    minMagnitude: input.minMagnitude,
    categories: input.categories,
    deletedAt: null,
  };
}

/** May this user add one more place? */
export function canAddPlace(currentCount: number): boolean {
  return currentCount < MAX_PLACES_PER_USER;
}

/**
 * The shape used by the API and by the `places.changes` topic ("Place" in API_CONTRACTS).
 * Coordinates become plain `lat` / `lon` numbers, which are easier for browsers.
 */
export function toPlace(doc: Pick<PlaceDoc, "_id" | "userId" | "name" | "label" | "location" | "radiusKm" | "minMagnitude" | "categories" | "createdAt" | "updatedAt">): Place {
  return placeSchema.parse({
    id: String(doc._id),
    userId: doc.userId,
    name: doc.name,
    label: doc.label,
    lat: doc.location.coordinates[1],
    lon: doc.location.coordinates[0],
    radiusKm: doc.radiusKm,
    minMagnitude: doc.minMagnitude,
    categories: doc.categories,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  });
}

// --- Geocoding (Open-Meteo) ---------------------------------------------------------------

export const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";

export const geocodeQuerySchema = z.object({
  q: z.string().trim().min(2, "Type at least 2 letters").max(100),
});

/** Same cache entry for "Tokyo", " tokyo " and "TOKYO". */
export function geocodeCacheKey(q: string): string {
  return `cache:geocode:${q.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

const openMeteoResultSchema = z.object({
  name: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  country: z.string().optional(),
  country_code: z.string().optional(),
  admin1: z.string().optional(),
  population: z.number().optional(),
});

export interface GeocodeResult {
  name: string;
  /** "Tokyo, Japan" or "Springfield, Illinois, United States" */
  label: string;
  country: string | null;
  countryCode: string | null;
  lat: number;
  lon: number;
  population: number | null;
}

/** Cleans Open-Meteo's answer into our shape (skipping anything malformed). No results → []. */
export function normalizeGeocode(body: unknown): GeocodeResult[] {
  const results = (body as { results?: unknown[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results.flatMap((raw) => {
    const parsed = openMeteoResultSchema.safeParse(raw);
    if (!parsed.success) return [];
    const r = parsed.data;
    const parts = [r.name, r.admin1 && r.admin1 !== r.name ? r.admin1 : undefined, r.country].filter(Boolean);
    return [
      {
        name: r.name,
        label: parts.join(", "),
        country: r.country ?? null,
        countryCode: r.country_code ?? null,
        lat: Math.round(r.latitude * 10_000) / 10_000,
        lon: Math.round(r.longitude * 10_000) / 10_000,
        population: r.population ?? null,
      },
    ];
  });
}
