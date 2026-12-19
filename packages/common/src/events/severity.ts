import type { Severity } from "./schemas";

/**
 * Our 5-level severity scale (docs/API_CONTRACTS.md section 4.4), as pure functions.
 * More kinds (storms, weather, air quality) are added with the features that need them.
 */

/** Earthquakes by magnitude: <3 info · 3–4.4 minor · 4.5–5.9 moderate · 6–6.9 severe · ≥7 extreme. */
export function quakeSeverity(magnitude: number | null | undefined): Severity {
  if (magnitude === null || magnitude === undefined || Number.isNaN(magnitude)) return "info";
  if (magnitude >= 7) return "extreme";
  if (magnitude >= 6) return "severe";
  if (magnitude >= 4.5) return "moderate";
  if (magnitude >= 3) return "minor";
  return "info";
}

/**
 * NASA EONET events (F5).
 * Storms by wind speed (Saffir-Simpson style): <34 kts minor · 34–63 moderate · 64–95 severe · ≥96 extreme.
 * Wildfires, floods and landslides are moderate. Volcanoes are severe. Everything else is minor.
 */
export function naturalEventSeverity(category: string, magnitude?: number, unit?: string): Severity {
  if (category === "severeStorms") {
    if (magnitude === undefined || unit !== "kts") return "moderate";
    if (magnitude >= 96) return "extreme";
    if (magnitude >= 64) return "severe";
    if (magnitude >= 34) return "moderate";
    return "minor";
  }
  if (category === "volcanoes") return "severe";
  if (category === "wildfires" || category === "floods" || category === "landslides") return "moderate";
  return "minor";
}

/** US AQI (F8): 151–200 moderate · 201–300 severe · ≥301 extreme. Below 151 isn't an alert. */
export function aqiSeverity(usAqi: number): Severity {
  if (usAqi >= 301) return "extreme";
  if (usAqi >= 201) return "severe";
  if (usAqi >= 151) return "moderate";
  return "info";
}

/** Wind gusts in km/h (F8): 75–99 severe · ≥100 extreme. */
export function gustSeverity(gustKmh: number): Severity {
  if (gustKmh >= 100) return "extreme";
  if (gustKmh >= 75) return "severe";
  return "info";
}

const ORDER: Severity[] = ["info", "minor", "moderate", "severe", "extreme"];

/** Is `a` at least as serious as `b`? e.g. atLeast("severe", "moderate") === true */
export function atLeast(a: Severity, b: Severity): boolean {
  return ORDER.indexOf(a) >= ORDER.indexOf(b);
}
