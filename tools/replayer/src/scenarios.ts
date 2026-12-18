/**
 * Famous earthquake sequences we can replay. Each one is just a question for the USGS archive:
 * "every quake of at least this size, within this distance of this point, between these times".
 */
export interface Scenario {
  name: string;
  title: string;
  description: string;
  center: { lat: number; lon: number };
  radiusKm: number;
  start: string; // ISO time (UTC)
  end: string;
  minMagnitude: number;
}

export const SCENARIOS: Record<string, Scenario> = {
  "noto-2024": {
    name: "noto-2024",
    title: "2024 Noto Peninsula, Japan",
    description: "The M7.5 New Year's Day earthquake on 1 Jan 2024 (16:10 local time) and its first two days of aftershocks.",
    center: { lat: 37.5, lon: 137.2 },
    radiusKm: 200,
    start: "2024-01-01T07:00:00Z",
    end: "2024-01-03T00:00:00Z",
    minMagnitude: 3.5,
  },
  "turkey-2023": {
    name: "turkey-2023",
    title: "2023 Kahramanmaraş, Türkiye–Syria",
    description: "The M7.8 earthquake of 6 Feb 2023, the M7.5 that followed nine hours later, and two days of aftershocks.",
    center: { lat: 37.2, lon: 37.0 },
    radiusKm: 300,
    start: "2023-02-06T00:00:00Z",
    end: "2023-02-08T00:00:00Z",
    minMagnitude: 4.0,
  },
};
