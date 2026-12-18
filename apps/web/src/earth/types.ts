/** An event as the API sends it ("GeoEventDoc" in docs/API_CONTRACTS.md). */
export interface ApiEvent {
  id: string;
  source: string;
  externalId: string;
  category: string;
  title: string;
  time: string;
  sourceUpdatedAt: string;
  lastSeenAt: string;
  status: "open" | "closed";
  severity: "info" | "minor" | "moderate" | "severe" | "extreme";
  magnitude?: number;
  magnitudeUnit?: string;
  location: { type: "Point"; coordinates: [number, number] }; // [lon, lat]
  track?: { type: "LineString"; coordinates: Array<[number, number]> };
  url?: string;
  details: Record<string, unknown> & {
    depthKm?: number | null;
    place?: string | null;
    tsunami?: boolean;
    alert?: string | null;
    felt?: number | null;
    reviewStatus?: string | null;
  };
  revisions: Array<{ at: string; magnitude?: number; title: string }>;
  replay?: { scenario: string; originalTime: string };
}

export interface EventsResponse {
  events: ApiEvent[];
  generatedAt: string;
}

export type TimeWindow = "1h" | "24h" | "7d";

export const lonOf = (e: ApiEvent) => e.location.coordinates[0];
export const latOf = (e: ApiEvent) => e.location.coordinates[1];
