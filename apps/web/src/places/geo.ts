/**
 * Drawing a place's radius on the round Earth.
 *
 * A "circle of 300 km" on a globe isn't a flat circle: near the poles the same distance covers
 * many more degrees of longitude. So we walk 300 km from the centre in 64 directions (a
 * "geodesic" circle) and join the points up.
 */

const EARTH_RADIUS_KM = 6371.0088;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Great-circle distance between two points, in km (haversine formula). */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Where you end up after `km` from `start` heading `bearing` degrees (0 = north). Longitude not wrapped. */
function destination(start: { lat: number; lon: number }, bearing: number, km: number) {
  const delta = km / EARTH_RADIUS_KM;
  const theta = toRad(bearing);
  const phi1 = toRad(start.lat);
  const phi2 = Math.asin(Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta));
  const dLambda = Math.atan2(Math.sin(theta) * Math.sin(delta) * Math.cos(phi1), Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2));
  return { lat: toDeg(phi2), lon: start.lon + toDeg(dLambda) };
}

/**
 * A closed ring of [lon, lat] points `radiusKm` from the centre.
 * Longitudes are left continuous (e.g. 181° instead of -179°) so a circle crossing the
 * date line stays one smooth shape for the globe to fill.
 */
export function geodesicCircle(center: { lat: number; lon: number }, radiusKm: number, steps = 64): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  for (let i = 0; i < steps; i++) {
    const p = destination(center, (i * 360) / steps, radiusKm);
    ring.push([p.lon, p.lat]);
  }
  ring.push(ring[0]!);
  return ring;
}

/** "35.68° N, 139.69° E" */
export function formatLatLon(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? "N" : "S"}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? "E" : "W"}`;
}
