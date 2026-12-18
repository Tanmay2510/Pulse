import type { Bearing } from "./events/schemas";

/** A point on Earth. */
export interface LonLat {
  lon: number;
  lat: number;
}

/** Mean Earth radius in kilometres. */
export const EARTH_RADIUS_KM = 6371.0088;

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Great-circle distance between two points (haversine formula), in km. */
export function haversineKm(a: LonLat, b: LonLat): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial compass bearing from `from` to `to`, in degrees (0 = north, 90 = east). */
export function bearingDeg(from: LonLat, to: LonLat): number {
  const phi1 = toRad(from.lat);
  const phi2 = toRad(to.lat);
  const dLon = toRad(to.lon - from.lon);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

const COMPASS: Bearing[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** Turns degrees into one of 8 compass points, e.g. 44° -> "NE". */
export function compassPoint(degrees: number): Bearing {
  const normalized = ((degrees % 360) + 360) % 360;
  return COMPASS[Math.round(normalized / 45) % 8] as Bearing;
}

/** The point you reach going `distanceKm` from `start` in direction `bearing` degrees. */
export function destinationPoint(start: LonLat, bearing: number, distanceKm: number): LonLat {
  const delta = distanceKm / EARTH_RADIUS_KM;
  const theta = toRad(bearing);
  const phi1 = toRad(start.lat);
  const lambda1 = toRad(start.lon);
  const phi2 = Math.asin(Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta));
  const lambda2 =
    lambda1 + Math.atan2(Math.sin(theta) * Math.sin(delta) * Math.cos(phi1), Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2));
  return { lat: toDeg(phi2), lon: ((toDeg(lambda2) + 540) % 360) - 180 };
}

/**
 * A circle drawn on the round Earth (every point exactly `radiusKm` from the centre),
 * as a closed GeoJSON ring of [lon, lat] pairs. Used to draw place radius circles.
 */
export function circlePolygon(center: LonLat, radiusKm: number, steps = 64): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  for (let i = 0; i < steps; i++) {
    const point = destinationPoint(center, (i * 360) / steps, radiusKm);
    ring.push([point.lon, point.lat]);
  }
  ring.push(ring[0] as [number, number]);
  return ring;
}
