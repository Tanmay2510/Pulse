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

const ORDER: Severity[] = ["info", "minor", "moderate", "severe", "extreme"];

/** Is `a` at least as serious as `b`? e.g. atLeast("severe", "moderate") === true */
export function atLeast(a: Severity, b: Severity): boolean {
  return ORDER.indexOf(a) >= ORDER.indexOf(b);
}
