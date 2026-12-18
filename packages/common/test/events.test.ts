import { describe, expect, it } from "vitest";
import {
  TOPICS,
  dlqTopic,
  envelopeSchema,
  geoEventSchema,
  makeEnvelope,
  parsePayload,
  placeSchema,
  type GeoEvent,
} from "../src";

const sampleQuake: GeoEvent = {
  id: "usgs:us7000abcd",
  source: "usgs",
  externalId: "us7000abcd",
  category: "earthquakes",
  title: "M 5.4 - 120 km NE of Tokyo, Japan",
  time: "2026-12-18T10:00:00.000Z",
  sourceUpdatedAt: "2026-12-18T10:05:00.000Z",
  status: "open",
  severity: "moderate",
  magnitude: 5.4,
  magnitudeUnit: "mww",
  location: { lon: 140.6, lat: 36.4 },
  url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000abcd",
  details: { depthKm: 35.2 },
};

describe("envelopes", () => {
  it("makeEnvelope produces a valid envelope with a fresh uuid", () => {
    const a = makeEnvelope("demo.message", "test", { text: "hi" });
    const b = makeEnvelope("demo.message", "test", { text: "hi" });

    expect(envelopeSchema.safeParse(a).success).toBe(true);
    expect(a.eventId).not.toBe(b.eventId);
    expect(a.version).toBe(1);
  });

  it("makeEnvelope can reuse a given eventId (used to demo duplicates)", () => {
    const id = "3b241101-e2bb-4255-8caf-4136c566a962";
    expect(makeEnvelope("demo.message", "test", {}, id).eventId).toBe(id);
  });

  it("rejects envelopes with missing or wrong fields", () => {
    expect(envelopeSchema.safeParse({ type: "x" }).success).toBe(false);
    expect(
      envelopeSchema.safeParse({ ...makeEnvelope("x", "y", {}), eventId: "not-a-uuid" }).success,
    ).toBe(false);
    expect(envelopeSchema.safeParse({ ...makeEnvelope("x", "y", {}), version: 2 }).success).toBe(false);
  });

  it("parsePayload checks the payload against a schema", () => {
    const envelope = makeEnvelope("geo.event.upserted", "ingest-service", sampleQuake);
    expect(parsePayload(envelope, geoEventSchema).magnitude).toBe(5.4);
    expect(() => parsePayload(makeEnvelope("x", "y", { nope: true }), geoEventSchema)).toThrow();
  });
});

describe("GeoEvent schema", () => {
  it("accepts a normal earthquake", () => {
    expect(geoEventSchema.safeParse(sampleQuake).success).toBe(true);
  });

  it("rejects impossible coordinates", () => {
    expect(geoEventSchema.safeParse({ ...sampleQuake, location: { lon: 140, lat: 91 } }).success).toBe(false);
    expect(geoEventSchema.safeParse({ ...sampleQuake, location: { lon: 181, lat: 10 } }).success).toBe(false);
  });

  it("rejects track points with a third number (like USGS depth)", () => {
    const withDepth = { ...sampleQuake, track: [[140, 36, 10]] };
    expect(geoEventSchema.safeParse(withDepth).success).toBe(false);
  });

  it("rejects an unknown severity", () => {
    expect(geoEventSchema.safeParse({ ...sampleQuake, severity: "catastrophic" }).success).toBe(false);
  });
});

describe("Place schema", () => {
  const place = {
    id: "p1",
    userId: "u1",
    name: "Family: Tokyo",
    label: "family",
    lat: 35.68,
    lon: 139.69,
    radiusKm: 300,
    minMagnitude: 4.5,
    categories: ["earthquakes"],
    createdAt: "2026-12-18T10:00:00.000Z",
    updatedAt: "2026-12-18T10:00:00.000Z",
  };

  it("accepts a valid place and enforces the radius limits", () => {
    expect(placeSchema.safeParse(place).success).toBe(true);
    expect(placeSchema.safeParse({ ...place, radiusKm: 5 }).success).toBe(false);
    expect(placeSchema.safeParse({ ...place, radiusKm: 5000 }).success).toBe(false);
  });
});

describe("topics", () => {
  it("names dead-letter topics consistently", () => {
    expect(dlqTopic(TOPICS.geoEventsRaw)).toBe("geo.events.raw.dlq");
  });
});
