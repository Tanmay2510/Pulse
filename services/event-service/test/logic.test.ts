import { describe, expect, it } from "vitest";
import type { GeoEvent } from "@earth-pulse/common";
import {
  activeUntil,
  fitsRedisGeo,
  isActive,
  isRankableQuake,
  listQuerySchema,
  mongoFilter,
  nearQuerySchema,
  planUpsert,
  toApi,
  toStoredFields,
} from "../src/logic";
import type { EventDoc } from "../src/model";

const now = Date.parse("2026-12-18T12:00:00.000Z");

const quake: GeoEvent = {
  id: "usgs:us7000test",
  source: "usgs",
  externalId: "us7000test",
  category: "earthquakes",
  title: "M 4.1 - 112 km E of Miyako, Japan",
  time: "2026-12-18T11:00:00.000Z",
  sourceUpdatedAt: "2026-12-18T11:05:00.000Z",
  status: "open",
  severity: "minor",
  magnitude: 4.1,
  magnitudeUnit: "mb",
  location: { lon: 143.4, lat: 39.6 },
  url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000test",
  details: { depthKm: 35 },
};

const stored = (over: Partial<GeoEvent> = {}) => ({
  sourceUpdatedAt: new Date((over.sourceUpdatedAt ?? quake.sourceUpdatedAt) as string),
  magnitude: over.magnitude ?? quake.magnitude,
  title: over.title ?? quake.title,
});

describe("planUpsert", () => {
  it("creates a new event with its first history entry", () => {
    const plan = planUpsert(null, quake);
    expect(plan.kind).toBe("create");
    expect(plan.kind === "create" && plan.revision).toMatchObject({ magnitude: 4.1, title: quake.title });
  });

  it("records a revision when USGS changes the magnitude", () => {
    const revised = { ...quake, magnitude: 4.3, title: "M 4.3 - 112 km E of Miyako, Japan", sourceUpdatedAt: "2026-12-18T11:20:00.000Z" };
    const plan = planUpsert(stored(), revised);
    expect(plan).toMatchObject({ kind: "update", revision: { magnitude: 4.3 } });
  });

  it("updates without a history entry when nothing people care about changed", () => {
    const plan = planUpsert(stored(), { ...quake, sourceUpdatedAt: "2026-12-18T11:20:00.000Z" });
    expect(plan).toEqual({ kind: "update" });
  });

  it("just touches the same version seen again, and ignores older versions", () => {
    expect(planUpsert(stored(), quake)).toEqual({ kind: "touch" });
    expect(planUpsert(stored(), { ...quake, sourceUpdatedAt: "2026-12-18T10:00:00.000Z" })).toEqual({ kind: "stale" });
  });
});

describe("closing and re-opening (F5)", () => {
  const storm: GeoEvent = {
    ...quake,
    id: "eonet:EONET_27088",
    source: "eonet",
    externalId: "EONET_27088",
    category: "severeStorms",
    title: "Tropical Cyclone Yani",
    magnitude: 50,
    magnitudeUnit: "kts",
    track: [
      [-171.5, -7.7],
      [-169.7, -7.8],
    ],
  };
  const storedStorm = (status: "open" | "closed") => ({ ...stored({ ...storm }), status });

  it("treats the same version with a new status as a real change", () => {
    expect(planUpsert(storedStorm("open"), { ...storm, status: "closed" })).toEqual({ kind: "update" });
    expect(planUpsert(storedStorm("closed"), { ...storm, status: "open" })).toEqual({ kind: "update" });
    expect(planUpsert(storedStorm("open"), storm)).toEqual({ kind: "touch" });
  });

  it("keeps natural events active for 30 days after their latest update, and never when closed", () => {
    const updated = Date.parse(storm.sourceUpdatedAt);
    expect(activeUntil(storm)).toBe(updated + 30 * 24 * 3600_000);
    const oldStart = { ...storm, time: "2026-11-01T00:00:00.000Z" }; // started 7 weeks ago, still updated today
    expect(isActive(oldStart, now)).toBe(true);
    expect(isActive({ ...storm, sourceUpdatedAt: "2026-11-01T00:00:00.000Z" }, now)).toBe(false);
    expect(activeUntil({ ...storm, status: "closed" })).toBeNull();
    expect(activeUntil(quake)).toBe(Date.parse(quake.time) + 7 * 24 * 3600_000);
  });

  it("stores a storm's track as a GeoJSON LineString", () => {
    expect(toStoredFields(storm, new Date(now)).track).toEqual({ type: "LineString", coordinates: storm.track });
  });

  it("can filter by latest update instead of start time", () => {
    const q = listQuerySchema.parse({ window: "30d", by: "updated", status: "open", categories: "wildfires,severeStorms" });
    expect(mongoFilter(q, now)).toEqual({
      source: { $ne: "open-meteo" },
      sourceUpdatedAt: { $gte: new Date(now - 30 * 24 * 3600_000) },
      category: { $in: ["wildfires", "severeStorms"] },
      status: "open",
    });
    expect(listQuerySchema.parse({}).by).toBe("time");
  });
});

describe("stored and API shapes", () => {
  it("stores the location as a GeoJSON Point with [lon, lat]", () => {
    const fields = toStoredFields(quake, new Date(now));
    expect(fields.location).toEqual({ type: "Point", coordinates: [143.4, 39.6] });
    expect(fields.time).toEqual(new Date(quake.time));
  });

  it("returns clean JSON to browsers", () => {
    const doc: EventDoc = {
      _id: quake.id,
      ...toStoredFields(quake, new Date(now)),
      firstSeenAt: new Date(now),
      revisions: [{ at: new Date(quake.sourceUpdatedAt), magnitude: 4.1, title: quake.title }],
    } as EventDoc;
    const api = toApi(doc);
    expect(api).toMatchObject({
      id: "usgs:us7000test",
      time: "2026-12-18T11:00:00.000Z",
      magnitude: 4.1,
      location: { type: "Point", coordinates: [143.4, 39.6] },
      revisions: [{ at: "2026-12-18T11:05:00.000Z", magnitude: 4.1 }],
    });
    expect(api).not.toHaveProperty("_id");
  });
});

describe("query parameters", () => {
  it("fills in defaults and splits categories", () => {
    expect(listQuerySchema.parse({})).toMatchObject({ window: "24h", categories: [], status: "all", limit: 2000 });
    expect(listQuerySchema.parse({ categories: "earthquakes, wildfires", minMagnitude: "4.5" })).toMatchObject({
      categories: ["earthquakes", "wildfires"],
      minMagnitude: 4.5,
    });
  });

  it("rejects bad values", () => {
    expect(listQuerySchema.safeParse({ window: "1y" }).success).toBe(false);
    expect(listQuerySchema.safeParse({ limit: "99999" }).success).toBe(false);
    expect(nearQuerySchema.safeParse({ lat: "91", lon: "0" }).success).toBe(false);
    expect(nearQuerySchema.safeParse({ lat: "35", lon: "139", radiusKm: "5000" }).success).toBe(false);
  });

  it("builds the MongoDB filter", () => {
    const filter = mongoFilter({ window: "1h", categories: ["earthquakes"], minMagnitude: 3, status: "open" }, now);
    expect(filter).toEqual({
      source: { $ne: "open-meteo" }, // per-place weather events are private (F8)
      time: { $gte: new Date(now - 60 * 60 * 1000) },
      category: { $in: ["earthquakes"] },
      magnitude: { $gte: 3 },
      status: "open",
    });
  });
});

describe("Redis view rules", () => {
  it("ranks only earthquakes with a magnitude from the last 24 hours", () => {
    expect(isRankableQuake(quake, now)).toBe(true);
    expect(isRankableQuake({ ...quake, time: "2026-12-16T11:00:00.000Z" }, now)).toBe(false);
    expect(isRankableQuake({ ...quake, magnitude: undefined }, now)).toBe(false);
    expect(isRankableQuake({ ...quake, category: "wildfires" }, now)).toBe(false);
  });

  it("keeps open events of the last 7 days as active", () => {
    expect(isActive(quake, now)).toBe(true);
    expect(isActive({ ...quake, status: "closed" }, now)).toBe(false);
    expect(isActive({ ...quake, time: "2026-12-01T00:00:00.000Z" }, now)).toBe(false);
  });

  it("keeps replays (F4) off the leaderboard and the active map", () => {
    const replay = { ...quake, id: "replay:noto-2024:x", replay: { scenario: "noto-2024", originalTime: "2024-01-01T07:10:09.000Z" } };
    expect(isRankableQuake(replay, now)).toBe(false);
    expect(isActive(replay, now)).toBe(false);
  });

  it("gives replays a 24-hour expiry, and real quakes none", () => {
    const replay = { ...quake, replay: { scenario: "noto-2024", originalTime: "2024-01-01T07:10:09.000Z" } };
    expect(toStoredFields(replay, new Date(now))).toMatchObject({ expireAt: new Date(now + 24 * 3600_000) });
    expect(toStoredFields(quake, new Date(now))).not.toHaveProperty("expireAt");
  });

  it("knows Redis GEO can't store points right at the poles", () => {
    expect(fitsRedisGeo(85)).toBe(true);
    expect(fitsRedisGeo(-89.9)).toBe(false);
  });
});
