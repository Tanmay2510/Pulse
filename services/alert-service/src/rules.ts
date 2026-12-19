import { bearingDeg, compassPoint, haversineKm, type Alert, type Bearing, type GeoEvent, type Place } from "@earth-pulse/common";

/**
 * alert-service's decisions, as pure functions (no Redis, no Kafka, easy to test).
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** We only look this far around an event for candidate places (the biggest allowed radius). */
export const SEARCH_RADIUS_KM = 1000;

/** Weather and air quality belong to one place each (F8), so they only alert that place. */
const PER_PLACE_CATEGORIES = new Set(["weather", "airQuality"]);

export type MatchMode = "live" | "nearby-on-add";

export type MatchResult =
  | { ok: true; distanceKm: number; bearing: Bearing }
  | { ok: false; reason: "too-far" | "category-off" | "too-small" | "not-this-place" | "closed" | "too-old" };

/**
 * When something last happened: a quake's time, or an ongoing natural event's latest update.
 * (A wildfire that started 3 weeks ago but is still spreading today is news today.)
 */
export function activityTime(event: Pick<GeoEvent, "category" | "time" | "sourceUpdatedAt">): number {
  return Date.parse(event.category === "earthquakes" ? event.time : event.sourceUpdatedAt);
}

/**
 * Does this event deserve an alert for this place?
 *   inside the place's circle · a kind of event the place watches · quakes at least minMagnitude ·
 *   weather/AQ only for their own place · still open · recent enough
 * "live": happened in the last 24 hours (replays count as "now", because their times are shifted).
 * "nearby-on-add": a place was just added; quakes from the last 7 days, natural events still active.
 */
export function matchEvent(place: Place, event: GeoEvent, now: number, mode: MatchMode = "live"): MatchResult {
  const distanceKm = haversineKm({ lon: place.lon, lat: place.lat }, event.location);
  if (distanceKm > place.radiusKm) return { ok: false, reason: "too-far" };
  if (!place.categories.includes(event.category)) return { ok: false, reason: "category-off" };
  if (event.category === "earthquakes" && !((event.magnitude ?? -Infinity) >= place.minMagnitude)) {
    return { ok: false, reason: "too-small" };
  }
  if (PER_PLACE_CATEGORIES.has(event.category) && event.details.placeId !== place.id) {
    return { ok: false, reason: "not-this-place" };
  }
  if (event.status !== "open") return { ok: false, reason: "closed" };

  const age = now - activityTime(event);
  const maxAge = mode === "live" ? DAY : event.category === "earthquakes" ? 7 * DAY : 30 * DAY;
  if (age > maxAge) return { ok: false, reason: "too-old" };

  // Which way the event is FROM the place ("120 km NE of Pune").
  const bearing = compassPoint(bearingDeg({ lon: place.lon, lat: place.lat }, event.location));
  return { ok: true, distanceKm: Math.round(distanceKm * 10) / 10, bearing };
}

/** The alert to store and publish (without its id, which MongoDB gives it). */
export function buildAlert(
  place: Place,
  event: GeoEvent,
  match: { distanceKm: number; bearing: Bearing },
  reason: Alert["reason"],
  now: Date,
): Omit<Alert, "id"> {
  return {
    userId: place.userId,
    placeId: place.id,
    placeName: place.name,
    eventId: event.id,
    event: {
      title: event.title,
      category: event.category,
      severity: event.severity,
      ...(event.magnitude === undefined ? {} : { magnitude: event.magnitude }),
      ...(event.magnitudeUnit ? { magnitudeUnit: event.magnitudeUnit } : {}),
      time: event.time,
      location: event.location,
      ...(event.url ? { url: event.url } : {}),
    },
    distanceKm: match.distanceKm,
    bearing: match.bearing,
    reason,
    read: false,
    createdAt: now.toISOString(),
  };
}

const KIND: Record<string, string> = {
  earthquakes: "quake",
  wildfires: "Wildfire",
  severeStorms: "Storm",
  volcanoes: "Volcano",
  floods: "Flood",
  landslides: "Landslide",
  dustHaze: "Dust or haze",
  tempExtremes: "Temperature extreme",
  seaLakeIce: "Sea or lake ice",
  snow: "Snow",
  drought: "Drought",
  weather: "Weather warning",
  airQuality: "Air quality warning",
};

/** "M5.2 quake 120 km NE of Pune" · "Wildfire 40 km SW of Home" · weather: its own title ("Wind gusts of 82 km/h at Home") */
export function alertTitle(alert: Pick<Alert, "event" | "distanceKm" | "bearing" | "placeName">): string {
  if (PER_PLACE_CATEGORIES.has(alert.event.category)) return alert.event.title; // measured AT the place
  const where = `${Math.round(alert.distanceKm)} km ${alert.bearing} of ${alert.placeName}`;
  if (alert.event.category === "earthquakes") {
    const m = alert.event.magnitude === undefined ? "M?" : `M${alert.event.magnitude.toFixed(1)}`;
    return `${m} quake ${where}`;
  }
  return `${KIND[alert.event.category] ?? "Event"} ${where}`;
}

export interface NotificationInput {
  userId: string;
  kind: "alert" | "briefing" | "approval";
  title: string;
  body: string;
  link: string;
}

/** The bell-menu entry for an alert. Opens the event on Live Earth. */
export function notificationFor(alert: Omit<Alert, "id">): NotificationInput {
  const body =
    alert.reason === "nearby-on-add" ? `Already happening near ${alert.placeName} when you added it.` : alert.event.title;
  return {
    userId: alert.userId,
    kind: "alert",
    title: alertTitle(alert),
    body,
    link: `/?event=${encodeURIComponent(alert.eventId)}`,
  };
}

/** Redis keys of the places read model and the dedup notes. */
export const KEYS = {
  placesGeo: "places:geo",
  place: (placeId: string) => `place:${placeId}`,
  dedup: (placeId: string, eventId: string) => `alert:dedup:${placeId}:${eventId}`,
};
export const DEDUP_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Redis GEO sets can't store or search points too close to the poles. */
export const fitsRedisGeo = (lat: number) => Math.abs(lat) <= 85.05112878;

/**
 * After a place changes, should we look for events already near it?
 * Yes when it's new, moved, grew its circle, or watches new kinds of events.
 */
export function needsNearbyCheck(before: Place | null, after: Place): boolean {
  if (!before) return true;
  return (
    before.lat !== after.lat ||
    before.lon !== after.lon ||
    after.radiusKm > before.radiusKm ||
    after.minMagnitude < before.minMagnitude ||
    after.categories.some((c) => !before.categories.includes(c))
  );
}

/** Events from event-service's API ("GeoEventDoc") back into the GeoEvent shape the rules use. */
export function fromApiEvent(doc: {
  id: string;
  source: GeoEvent["source"];
  externalId: string;
  category: string;
  title: string;
  time: string;
  sourceUpdatedAt: string;
  status: GeoEvent["status"];
  severity: GeoEvent["severity"];
  magnitude?: number;
  magnitudeUnit?: string;
  location: { coordinates: [number, number] };
  url?: string;
  details?: Record<string, unknown>;
}): GeoEvent {
  return {
    id: doc.id,
    source: doc.source,
    externalId: doc.externalId,
    category: doc.category,
    title: doc.title,
    time: doc.time,
    sourceUpdatedAt: doc.sourceUpdatedAt,
    status: doc.status,
    severity: doc.severity,
    ...(doc.magnitude === undefined ? {} : { magnitude: doc.magnitude }),
    ...(doc.magnitudeUnit ? { magnitudeUnit: doc.magnitudeUnit } : {}),
    location: { lon: doc.location.coordinates[0], lat: doc.location.coordinates[1] },
    ...(doc.url ? { url: doc.url } : {}),
    details: doc.details ?? {},
  };
}
