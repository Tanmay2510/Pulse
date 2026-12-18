/**
 * Where is the Sun directly overhead right now? (the "subsolar point")
 * Its latitude is the Sun's declination (+23.4° in June, −23.4° in December);
 * its longitude follows the clock, moving 15° west every hour.
 * Accurate to well under a degree, which is plenty for drawing day and night.
 * Formulas: the NOAA / Astronomical Almanac low-precision solar position.
 */

const RAD = Math.PI / 180;

export function subsolarPoint(date: Date): { lat: number; lng: number } {
  const daysSinceJ2000 = date.getTime() / 86_400_000 - 10_957.5; // days since 2000-01-01 12:00 UTC

  const meanLongitude = normalizeDegrees(280.46 + 0.9856474 * daysSinceJ2000);
  const meanAnomaly = normalizeDegrees(357.528 + 0.9856003 * daysSinceJ2000) * RAD;
  const eclipticLongitude =
    (meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) * RAD;
  const obliquity = (23.439 - 0.0000004 * daysSinceJ2000) * RAD;

  // Latitude = declination: how far north/south of the equator the Sun is.
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude)) / RAD;

  // Equation of time: how far a sundial runs ahead of the clock (minutes).
  const rightAscension =
    Math.atan2(Math.cos(obliquity) * Math.sin(eclipticLongitude), Math.cos(eclipticLongitude)) / RAD;
  const equationOfTimeMinutes = 4 * wrap180(meanLongitude - rightAscension);

  // Solar noon happens where local solar time is 12:00.
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const lng = wrap180(-15 * (utcHours - 12) - equationOfTimeMinutes / 4);

  return { lat: declination, lng };
}

/**
 * The direction from the Earth's centre towards the Sun, in the globe's 3D coordinates
 * (same convention as three-globe: lat/lng 0/0 points along +Z, the North Pole along +Y).
 */
export function sunDirection(point: { lat: number; lng: number }): [number, number, number] {
  const phi = (90 - point.lat) * RAD;
  const theta = (90 - point.lng) * RAD;
  return [Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)];
}

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

function wrap180(value: number): number {
  return ((((value + 180) % 360) + 360) % 360) - 180;
}
