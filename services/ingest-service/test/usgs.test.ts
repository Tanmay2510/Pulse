import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeUsgsFeature, usgsDedupKey, usgsFeedSchema } from "../src/usgs";

const feed = JSON.parse(readFileSync(new URL("./fixtures/usgs-feed.json", import.meta.url), "utf8"));
const [alaska, japan, quarryBlast, noMagnitude, broken] = feed.features;

describe("normalizeUsgsFeature", () => {
  it("turns a USGS quake into a GeoEvent", () => {
    const result = normalizeUsgsFeature(alaska);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.event).toMatchObject({
      id: "usgs:aka2026yyxvvc",
      source: "usgs",
      externalId: "aka2026yyxvvc",
      category: "earthquakes",
      title: "M 1.7 - 49 km WNW of Clam Gulch, Alaska",
      status: "open",
      severity: "info",
      magnitude: 1.7,
      magnitudeUnit: "ml",
      url: "https://earthquake.usgs.gov/earthquakes/eventpage/aka2026yyxvvc",
    });
    expect(result.event.time).toBe(new Date(1797581085790).toISOString());
    expect(result.event.sourceUpdatedAt).toBe(new Date(1797581182818).toISOString());
  });

  it("keeps only [lon, lat] as the location and moves depth into details", () => {
    const result = normalizeUsgsFeature(alaska);
    if (!result.ok) throw new Error("expected ok");
    expect(result.event.location).toEqual({ lon: -152.0123, lat: 60.3341 });
    expect(result.event.details.depthKm).toBe(67.4);
  });

  it("maps magnitude to severity and keeps the useful extras", () => {
    const result = normalizeUsgsFeature(japan);
    if (!result.ok) throw new Error("expected ok");
    expect(result.event.severity).toBe("severe"); // M6.3
    expect(result.event.details).toMatchObject({ tsunami: true, alert: "yellow", felt: 120, reviewStatus: "reviewed" });
  });

  it("skips events that aren't earthquakes (quarry blasts, explosions…)", () => {
    expect(normalizeUsgsFeature(quarryBlast)).toEqual({ ok: false, reason: "not-an-earthquake", detail: "quarry blast" });
  });

  it("copes with a quake that has no magnitude or title yet", () => {
    const result = normalizeUsgsFeature(noMagnitude);
    if (!result.ok) throw new Error("expected ok");
    expect(result.event.magnitude).toBeUndefined();
    expect(result.event.severity).toBe("info");
    expect(result.event.title).toBe("M ? - Central Mid-Atlantic Ridge");
  });

  it("rejects a malformed feature instead of crashing", () => {
    expect(normalizeUsgsFeature(broken)).toMatchObject({ ok: false, reason: "invalid" });
    expect(normalizeUsgsFeature("nonsense")).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("rejects impossible coordinates", () => {
    const bad = { ...alaska, geometry: { type: "Point", coordinates: [200, 95, 10] } };
    expect(normalizeUsgsFeature(bad)).toMatchObject({ ok: false, reason: "invalid" });
  });
});

describe("usgsDedupKey", () => {
  it("changes when USGS revises the quake (new `updated` time), not otherwise", () => {
    const v1 = { externalId: "abc", sourceUpdatedAt: "2026-12-18T10:00:00.000Z" };
    const v2 = { externalId: "abc", sourceUpdatedAt: "2026-12-18T10:05:00.000Z" };
    expect(usgsDedupKey(v1)).toBe(usgsDedupKey({ ...v1 }));
    expect(usgsDedupKey(v1)).not.toBe(usgsDedupKey(v2));
    expect(usgsDedupKey(v1)).toMatch(/^dedup:usgs:abc:\d+$/);
  });
});

describe("feed schema", () => {
  it("accepts the sample feed", () => {
    expect(usgsFeedSchema.safeParse(feed).success).toBe(true);
    expect(usgsFeedSchema.safeParse({ hello: 1 }).success).toBe(false);
  });
});
