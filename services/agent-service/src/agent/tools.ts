import { tool } from "@langchain/core/tools";
import { z } from "zod";
import type { AddPlaceInput } from "./approvals";

/**
 * The agent's TOOLS: functions the model may ask us to run. The model only sees each tool's
 * name, description and input shape (checked by zod); agent-service runs the real code and sends
 * back a short text answer. All tools only READ data (and are cached), so they're safe to repeat
 * when a briefing resumes after a crash.
 */

/** What the tools need from the outside world (real services in production, fakes in tests). */
export interface ToolDeps {
  searchEvents(q: { lat: number; lon: number; radiusKm: number; days: number; categories?: string[] }): Promise<string>;
  getEvent(id: string): Promise<string>;
  historicalQuakes(q: { lat: number; lon: number; radiusKm: number; years: number; minMagnitude: number }): Promise<string>;
  getWeather(q: { lat: number; lon: number }): Promise<string>;
  getAirQuality(q: { lat: number; lon: number }): Promise<string>;
  getUserPlaces(): Promise<string>;
  /**
   * F10: really add the place. Only ever called by the approval step, AFTER a human said yes.
   * `requestId` (the tool call id) makes it idempotent: calling twice never adds two places.
   */
  addWatchedPlace(input: AddPlaceInput, requestId: string): Promise<{ id: string; name: string }>;
}

const lat = z.number().min(-90).max(90).describe("latitude in degrees");
const lon = z.number().min(-180).max(180).describe("longitude in degrees");

export function createTools(deps: ToolDeps) {
  return [
    tool(({ lat, lon, radius_km, days, categories }) => deps.searchEvents({ lat, lon, radiusKm: radius_km, days, categories }), {
      name: "search_events",
      description: "Find recent natural events (quakes, fires, storms…) near a point.",
      schema: z.object({
        lat,
        lon,
        radius_km: z.number().min(1).max(2000).default(300),
        days: z.number().int().min(1).max(30).default(7),
        categories: z.array(z.string()).optional().describe('e.g. ["earthquakes"]'),
      }),
    }),
    tool(({ id }) => deps.getEvent(id), {
      name: "get_event",
      description: "Get the full details of one event by its id (e.g. usgs:us7000abcd).",
      schema: z.object({ id: z.string().min(1).max(200) }),
    }),
    tool(
      ({ lat, lon, radius_km, years, min_mag }) =>
        deps.historicalQuakes({ lat, lon, radiusKm: radius_km, years, minMagnitude: min_mag }),
      {
        name: "historical_quakes",
        description: "How often big quakes happened near a point in past decades (USGS archive): counts by size and decade, and the largest ones.",
        schema: z.object({
          lat,
          lon,
          radius_km: z.number().min(10).max(500).default(200),
          years: z.number().int().min(1).max(50).default(30),
          min_mag: z.number().min(3).max(8).default(5),
        }),
      },
    ),
    tool(({ lat, lon }) => deps.getWeather({ lat, lon }), {
      name: "get_weather",
      description: "Current weather at a point: temperature, wind, gusts, rain.",
      schema: z.object({ lat, lon }),
    }),
    tool(({ lat, lon }) => deps.getAirQuality({ lat, lon }), {
      name: "get_air_quality",
      description: "Current air quality at a point (US AQI, PM2.5).",
      schema: z.object({ lat, lon }),
    }),
    tool(() => deps.getUserPlaces(), {
      name: "get_user_places",
      description: "The user's watched places, with their circles.",
      schema: z.object({}),
    }),
  ];
}

/** F11: the chat's extra dependency, searching the knowledge base by meaning. */
export interface ChatToolDeps extends ToolDeps {
  searchKnowledge(query: string, k: number): Promise<string>;
}

/** The chat's tools: the six read-only ones plus `search_knowledge` (RAG). */
export function createChatTools(deps: ChatToolDeps) {
  return [
    ...createTools(deps),
    tool(({ query, k }) => deps.searchKnowledge(query, k), {
      name: "search_knowledge",
      description:
        "Search earlier briefings and notable events BY MEANING (not exact words). Use for 'have we seen this before?', 'anything similar?', 'what happened last time near…'.",
      schema: z.object({ query: z.string().min(2).max(300).describe("what to look for, in plain words"), k: z.number().int().min(1).max(8).default(5) }),
    }),
  ];
}

export const TOOL_NAMES = ["search_events", "get_event", "historical_quakes", "get_weather", "get_air_quality", "get_user_places"] as const;
