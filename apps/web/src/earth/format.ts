/** Small text helpers for showing events to people. */

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "3 minutes ago", "2 hours ago", "just now". */
export function relativeTime(iso: string, now: number = Date.now(), locale?: string): string {
  const diff = Date.parse(iso) - now;
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms) return formatter.format(Math.round(diff / ms), unit);
  }
  return "just now";
}

/** "18 Dec 2026, 18:24" in the viewer's own time zone. */
export function localTime(iso: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

/** "35.68° N, 139.69° E" */
export function formatCoords(lon: number, lat: number): string {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(2)}° ${ns}, ${Math.abs(lon).toFixed(2)}° ${ew}`;
}

/** How big it is, in its own unit: "M 4.3" (quake), "35 kts" (storm wind), "2,166 acres" (fire). Empty if unknown. */
export function formatSize(event: { category: string; magnitude?: number; magnitudeUnit?: string }, locale?: string): string {
  if (event.category === "earthquakes") return formatMagnitude(event.magnitude);
  if (event.magnitude === undefined) return "";
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(event.magnitude);
  return event.magnitudeUnit ? `${value} ${event.magnitudeUnit}` : value;
}

/** "M 4.3" or "M ?" when unknown. */
export function formatMagnitude(magnitude: number | undefined): string {
  return magnitude === undefined ? "M ?" : `M ${magnitude.toFixed(1)}`;
}
