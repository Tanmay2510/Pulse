import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  centroid,
  closedVersion,
  eonetDedupKey,
  eonetFeedSchema,
  geoEventSchema,
  naturalEventSeverity,
  normalizeEonetEvent,
  type GeoEvent,
} from "../src";

const feed = JSON.parse(readFileSync(new URL("./fixtures/eonet-feed.json", import.meta.url), "utf8"));
const byId = (id: string) => feed.events.find((e: { id: string }) => e.id === id);

function normalized(id: string): GeoEvent {
  const result = normalizeEonetEvent(byId(id));
  if (!result.ok) throw new Error(`expected ${id} to normalize: ${result.detail}`);
  return result.event;
}

describe("normalizeEonetEvent", () => {
  it("accepts the real feed shape", () => {
    expect(eonetFeedSchema.safeParse(feed).success).toBe(true);
  });

  it("turns a storm's series of Points into a track, with the latest position and wind", () => {
    const storm = normalized("EONET_27088");
    expect(storm).toMatchObject({
      id: "eonet:EONET_27088",
      source: "eonet",
      category: "severeStorms",
      title: "Tropical Cyclone Yani",
      time: "2026-12-11T18:00:00.000Z", // first observation = when it started
      sourceUpdatedAt: "2026-12-12T12:00:00.000Z", // latest observation
      status: "open",
      magnitude: 50,
      magnitudeUnit: "kts",
      severity: "moderate", // 34–63 kts
      location: { lon: -169.7, lat: -7.8 }, // the newest position
    });
    expect(storm.track).toEqual([
      [-171.5, -7.7],
      [-171.1, -7.6],
      [-170.4, -7.7],
      [-169.7, -7.8],
    ]);
    expect(storm.details.observations).toBe(4);
    expect(geoEventSchema.safeParse(storm).success).toBe(true);
  });

  it("orders observations by date even if NASA sends them shuffled", () => {
    const raw = structuredClone(byId("EONET_27088"));
    raw.geometry.reverse();
    const result = normalizeEonetEvent(raw);
    expect(result.ok && result.event.location).toEqual({ lon: -169.7, lat: -7.8 });
  });

  it("handles a single-Point wildfire: no track, size in acres, source link", () => {
    const fire = normalized("EONET_27297");
    expect(fire.track).toBeUndefined();
    expect(fire).toMatchObject({ category: "wildfires", magnitude: 2166, magnitudeUnit: "acres", severity: "moderate" });
    expect(fire.url).toBe("https://irwin.doi.gov/observer/incidents/2026-TXTPR-000061");
  });

  it("handles a volcano with no size", () => {
    const volcano = normalized("EONET_27010");
    expect(volcano.magnitude).toBeUndefined();
    expect(volcano.severity).toBe("severe");
  });

  it("uses a Polygon's centroid for the location and keeps the polygon", () => {
    const flood = normalized("EONET_TEST_POLY");
    expect(flood.location).toEqual({ lon: 12, lat: 11 });
    expect(flood.details.polygon).toEqual([
      [
        [10, 10],
        [14, 10],
        [14, 12],
        [10, 12],
        [10, 10],
      ],
    ]);
    expect(flood.track).toBeUndefined();
  });

  it("marks closed events as closed", () => {
    const raw = { ...byId("EONET_27010"), closed: "2026-12-18T00:00:00Z" };
    const result = normalizeEonetEvent(raw);
    expect(result.ok && result.event.status).toBe("closed");
  });

  it("skips EONET earthquakes (USGS is our quake source) and invalid events", () => {
    expect(normalizeEonetEvent(byId("EONET_TEST_QUAKE"))).toMatchObject({ ok: false, reason: "skipped" });
    expect(normalizeEonetEvent(byId("EONET_BROKEN"))).toMatchObject({ ok: false, reason: "invalid" });
    expect(normalizeEonetEvent({ id: "x" })).toMatchObject({ ok: false, reason: "invalid" });
  });
});

describe("centroid", () => {
  it("finds the middle of a rectangle and of a triangle", () => {
    expect(centroid([[0, 0], [4, 0], [4, 2], [0, 2], [0, 0]])).toEqual({ lon: 2, lat: 1 });
    const t = centroid([[0, 0], [6, 0], [0, 3]]);
    expect(t.lon).toBeCloseTo(2);
    expect(t.lat).toBeCloseTo(1);
  });

  it("falls back to the average when the shape has no area", () => {
    expect(centroid([[0, 0], [2, 2], [4, 4]])).toEqual({ lon: 2, lat: 2 });
  });
});

describe("EONET dedup and closing", () => {
  it("gives a new dedup key when a storm gets a new observation", () => {
    const storm = normalized("EONET_27088");
    const more = { ...storm, sourceUpdatedAt: "2026-12-12T18:00:00.000Z", details: { ...storm.details, observations: 5 } };
    expect(eonetDedupKey(storm)).toBe(`dedup:eonet:EONET_27088:4:${Date.parse("2026-12-12T12:00:00Z")}`);
    expect(eonetDedupKey(more)).not.toBe(eonetDedupKey(storm));
  });

  it("makes a closed copy without changing anything else", () => {
    const storm = normalized("EONET_27088");
    expect(closedVersion(storm)).toEqual({ ...storm, status: "closed" });
  });
});

describe("naturalEventSeverity", () => {
  it("grades storms by wind speed", () => {
    expect(naturalEventSeverity("severeStorms", 30, "kts")).toBe("minor");
    expect(naturalEventSeverity("severeStorms", 34, "kts")).toBe("moderate");
    expect(naturalEventSeverity("severeStorms", 63, "kts")).toBe("moderate");
    expect(naturalEventSeverity("severeStorms", 64, "kts")).toBe("severe");
    expect(naturalEventSeverity("severeStorms", 96, "kts")).toBe("extreme");
    expect(naturalEventSeverity("severeStorms")).toBe("moderate"); // wind unknown
  });

  it("uses fixed levels for other kinds", () => {
    expect(naturalEventSeverity("volcanoes")).toBe("severe");
    expect(naturalEventSeverity("wildfires", 50000, "acres")).toBe("moderate");
    expect(naturalEventSeverity("floods")).toBe("moderate");
    expect(naturalEventSeverity("landslides")).toBe("moderate");
    expect(naturalEventSeverity("seaLakeIce", 136, "NM²")).toBe("minor");
  });
});
