/** A watched place as the API sends it ("Place" in docs/API_CONTRACTS.md). */
export interface Place {
  id: string;
  userId: string;
  name: string;
  label: PlaceLabel;
  lat: number;
  lon: number;
  radiusKm: number;
  minMagnitude: number;
  categories: string[];
  createdAt: string;
  updatedAt: string;
}

export type PlaceLabel = "home" | "family" | "trip" | "other";

/** What the form sends to create or edit a place. */
export interface PlaceInput {
  name: string;
  label: PlaceLabel;
  lat: number;
  lon: number;
  radiusKm: number;
  minMagnitude: number;
  categories: string[];
}

export interface GeocodeResult {
  name: string;
  label: string;
  country: string | null;
  countryCode: string | null;
  lat: number;
  lon: number;
  population: number | null;
}

export const LABELS: Array<{ value: PlaceLabel; text: string }> = [
  { value: "home", text: "Home" },
  { value: "family", text: "Family" },
  { value: "trip", text: "Trip" },
  { value: "other", text: "Other" },
];

/** Hazards a place can watch. "weather" and "airQuality" (F8) are extremes measured AT the place. */
export const WATCHABLE_CATEGORIES = [
  "earthquakes",
  "weather",
  "airQuality",
  "wildfires",
  "severeStorms",
  "volcanoes",
  "floods",
  "landslides",
  "dustHaze",
  "tempExtremes",
];

export const DEFAULT_PLACE: Omit<PlaceInput, "name" | "lat" | "lon"> = {
  label: "other",
  radiusKm: 300,
  minMagnitude: 4.5,
  categories: ["earthquakes", "weather", "airQuality", "wildfires", "severeStorms", "volcanoes", "floods"],
};

export const MAX_PLACES = 20;
export const PLACE_COLOR = "#22c55e";
