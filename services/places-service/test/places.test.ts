import { describe, expect, it } from "vitest";
import { Types } from "mongoose";
import { TOPICS, placeSchema, type Envelope, type Place } from "@earth-pulse/common";
import {
  DEFAULT_CATEGORIES,
  MAX_PLACES_PER_USER,
  canAddPlace,
  geocodeCacheKey,
  inputToDoc,
  normalizeGeocode,
  patchToSet,
  placeInputSchema,
  placePatchSchema,
  toPlace,
} from "../src/logic";
import { placeEvents } from "../src/events";

const tokyo = { name: "Tokyo", lat: 35.6895, lon: 139.6917 };

describe("place input", () => {
  it("fills in sensible defaults", () => {
    expect(placeInputSchema.parse(tokyo)).toEqual({
      ...tokyo,
      label: "other",
      radiusKm: 300,
      minMagnitude: 4.5,
      categories: DEFAULT_CATEGORIES,
    });
  });

  it("trims the name and removes repeated categories", () => {
    const input = placeInputSchema.parse({ ...tokyo, name: "  Tokyo  ", categories: ["earthquakes", "earthquakes", "floods"] });
    expect(input.name).toBe("Tokyo");
    expect(input.categories).toEqual(["earthquakes", "floods"]);
  });

  it("refuses values outside the limits", () => {
    const bad = (extra: object) => placeInputSchema.safeParse({ ...tokyo, ...extra }).success;
    expect(bad({ radiusKm: 5 })).toBe(false);
    expect(bad({ radiusKm: 1001 })).toBe(false);
    expect(bad({ minMagnitude: 2 })).toBe(false);
    expect(bad({ minMagnitude: 8.5 })).toBe(false);
    expect(bad({ lat: 91 })).toBe(false);
    expect(bad({ lon: -181 })).toBe(false);
    expect(bad({ name: "   " })).toBe(false);
    expect(bad({ name: "x".repeat(61) })).toBe(false);
    expect(bad({ label: "office" })).toBe(false);
    expect(bad({ categories: [] })).toBe(false);
    expect(bad({ categories: ["dragons"] })).toBe(false);
    expect(bad({ radiusKm: 10, minMagnitude: 8 })).toBe(true); // the limits themselves are fine
  });

  it("allows partial edits, but not empty ones, unknown fields, or half a location", () => {
    expect(placePatchSchema.parse({ radiusKm: 500 })).toEqual({ radiusKm: 500 });
    expect(placePatchSchema.safeParse({}).success).toBe(false);
    expect(placePatchSchema.safeParse({ userId: "someone-else" }).success).toBe(false);
    expect(placePatchSchema.safeParse({ lat: 10 }).success).toBe(false);
  });

  it("turns an edit into a MongoDB update, with coordinates as GeoJSON [lon, lat]", () => {
    expect(patchToSet({ radiusKm: 500, lat: 1, lon: 2 })).toEqual({
      radiusKm: 500,
      location: { type: "Point", coordinates: [2, 1] },
    });
    expect(inputToDoc("u1", placeInputSchema.parse(tokyo)).location).toEqual({ type: "Point", coordinates: [139.6917, 35.6895] });
  });

  it("caps each user at 20 places", () => {
    expect(MAX_PLACES_PER_USER).toBe(20);
    expect(canAddPlace(19)).toBe(true);
    expect(canAddPlace(20)).toBe(false);
  });
});

describe("toPlace (API and Kafka shape)", () => {
  it("gives plain lat/lon and matches the shared Place contract", () => {
    const id = new Types.ObjectId();
    const now = new Date("2026-12-19T10:00:00.000Z");
    const place = toPlace({ _id: id, ...inputToDoc("u1", placeInputSchema.parse(tokyo)), createdAt: now, updatedAt: now });
    expect(place).toMatchObject({ id: String(id), userId: "u1", lat: 35.6895, lon: 139.6917, createdAt: now.toISOString() });
    expect(placeSchema.safeParse(place).success).toBe(true);
  });
});

describe("places.changes publishing", () => {
  const place: Place = {
    id: "p1",
    userId: "u1",
    ...tokyo,
    label: "trip",
    radiusKm: 300,
    minMagnitude: 4.5,
    categories: ["earthquakes"],
    createdAt: "2026-12-19T10:00:00.000Z",
    updatedAt: "2026-12-19T10:00:00.000Z",
  };

  function fakeProducer() {
    const sent: Array<{ topic: string; key: string; value: Envelope | null }> = [];
    return { sent, publish: async (topic: string, m: { key: string; value: Envelope | null }) => void sent.push({ topic, ...m }) };
  }

  it("publishes the whole place, keyed by its id", async () => {
    const producer = fakeProducer();
    await placeEvents(producer, "places-service").upserted(place);
    expect(producer.sent).toHaveLength(1);
    expect(producer.sent[0]).toMatchObject({ topic: TOPICS.placesChanges, key: "p1" });
    expect(producer.sent[0]!.value).toMatchObject({ type: "place.upserted", source: "places-service", payload: place });
  });

  it("publishes a tombstone (null value) when a place is deleted", async () => {
    const producer = fakeProducer();
    await placeEvents(producer, "places-service").deleted("p1");
    expect(producer.sent).toEqual([{ topic: TOPICS.placesChanges, key: "p1", value: null }]);
  });
});

describe("geocoding", () => {
  it("cleans Open-Meteo's answer and skips broken entries", () => {
    const body = {
      results: [
        { name: "Tokyo", latitude: 35.6895, longitude: 139.69171, country: "Japan", country_code: "JP", admin1: "Tokyo", population: 9733276 },
        { name: "Springfield", latitude: 39.80172, longitude: -89.64371, country: "United States", admin1: "Illinois" },
        { name: "Broken" },
      ],
    };
    expect(normalizeGeocode(body)).toEqual([
      { name: "Tokyo", label: "Tokyo, Japan", country: "Japan", countryCode: "JP", lat: 35.6895, lon: 139.6917, population: 9733276 },
      { name: "Springfield", label: "Springfield, Illinois, United States", country: "United States", countryCode: null, lat: 39.8017, lon: -89.6437, population: null },
    ]);
  });

  it("returns an empty list when nothing matches (Open-Meteo leaves out `results`)", () => {
    expect(normalizeGeocode({ generationtime_ms: 0.4 })).toEqual([]);
    expect(normalizeGeocode(null)).toEqual([]);
  });

  it("shares one cache entry for the same words typed differently", () => {
    expect(geocodeCacheKey("  Tokyo ")).toBe("cache:geocode:tokyo");
    expect(geocodeCacheKey("NEW   york")).toBe(geocodeCacheKey("new york"));
  });
});
