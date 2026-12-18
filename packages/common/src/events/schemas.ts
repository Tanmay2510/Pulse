import { z } from "zod";

/**
 * Payload shapes for every Kafka topic. These match docs/API_CONTRACTS.md section 4.
 * Coordinates in payloads are plain numbers: `lon` -180..180, `lat` -90..90.
 */

const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);

export const SEVERITIES = ["info", "minor", "moderate", "severe", "extreme"] as const;
export const severitySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof severitySchema>;

export const EVENT_SOURCES = ["usgs", "eonet", "open-meteo"] as const;

/** Categories we know how to draw. EONET may add new ones, so category stays a free string. */
export const KNOWN_CATEGORIES = [
  "earthquakes",
  "wildfires",
  "severeStorms",
  "volcanoes",
  "floods",
  "landslides",
  "seaLakeIce",
  "snow",
  "drought",
  "dustHaze",
  "tempExtremes",
  "manmade",
  "waterColor",
  "weather",
  "airQuality",
] as const;

export const BEARINGS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export type Bearing = (typeof BEARINGS)[number];

export const lonLatSchema = z.object({ lon, lat });

/** geo.events.raw: one natural event in our common shape (a "GeoEvent"). */
export const geoEventSchema = z.object({
  id: z.string().min(1),
  source: z.enum(EVENT_SOURCES),
  externalId: z.string().min(1),
  category: z.string().min(1),
  title: z.string().min(1),
  time: z.iso.datetime(),
  sourceUpdatedAt: z.iso.datetime(),
  status: z.enum(["open", "closed"]),
  severity: severitySchema,
  magnitude: z.number().optional(),
  magnitudeUnit: z.string().optional(),
  location: lonLatSchema,
  track: z.array(z.tuple([lon, lat])).optional(),
  url: z.url().optional(),
  details: z.record(z.string(), z.unknown()),
  replay: z.object({ scenario: z.string(), originalTime: z.iso.datetime() }).optional(),
});
export type GeoEvent = z.infer<typeof geoEventSchema>;

/** places.changes: the latest version of a watched place (a `null` message means deleted). */
export const placeSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().min(1).max(60),
  label: z.enum(["home", "family", "trip", "other"]),
  lat,
  lon,
  radiusKm: z.number().min(10).max(1000),
  minMagnitude: z.number().min(2.5).max(8),
  categories: z.array(z.string().min(1)).min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Place = z.infer<typeof placeSchema>;

/** weather.readings: one weather + air-quality snapshot for a place. */
export const weatherReadingSchema = z.object({
  placeId: z.string().min(1),
  time: z.iso.datetime(),
  lat,
  lon,
  temperatureC: z.number(),
  windKmh: z.number(),
  gustKmh: z.number(),
  precipitationMm: z.number(),
  weatherCode: z.number().int(),
  usAqi: z.number().nullable(),
  pm25: z.number().nullable(),
});
export type WeatherReading = z.infer<typeof weatherReadingSchema>;

/** alerts.created: an event happened near a user's place. */
export const alertSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  placeId: z.string().min(1),
  placeName: z.string().min(1),
  eventId: z.string().min(1),
  event: geoEventSchema.pick({
    title: true,
    category: true,
    severity: true,
    magnitude: true,
    magnitudeUnit: true,
    time: true,
    location: true,
    url: true,
  }),
  distanceKm: z.number().min(0),
  bearing: z.enum(BEARINGS),
  reason: z.enum(["match", "nearby-on-add"]),
  briefingId: z.string().optional(),
  read: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type Alert = z.infer<typeof alertSchema>;

/** briefings.ready: the AI agent finished (or skipped) a briefing. */
export const briefingReadySchema = z.object({
  briefingId: z.string().min(1),
  userId: z.string().min(1),
  placeId: z.string().min(1),
  alertIds: z.array(z.string()),
  status: z.enum(["done", "failed", "skipped"]),
  summary: z.string().optional(),
});
export type BriefingReady = z.infer<typeof briefingReadySchema>;
