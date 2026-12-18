import { describe, expect, it } from "vitest";
import { geoEventSchema } from "@earth-pulse/common";
import { fdsnQueryUrl, formatDuration, planReplay, replayId } from "../src/plan";
import { SCENARIOS } from "../src/scenarios";

/** A minimal USGS feature, like the ones the archive returns. */
function feature(id: string, isoTime: string, mag: number, place = "Noto Peninsula, Japan") {
  const t = Date.parse(isoTime);
  return {
    type: "Feature",
    id,
    properties: { mag, place, time: t, updated: t + 60_000, type: "earthquake", title: `M ${mag} - ${place}`, magType: "mww", url: `https://earthquake.usgs.gov/earthquakes/eventpage/${id}` },
    geometry: { type: "Point", coordinates: [137.27, 37.49, 10] },
  };
}

// Deliberately out of order, plus one broken entry.
const features = [
  feature("b", "2024-01-01T07:10:09Z", 7.5),
  feature("a", "2024-01-01T07:06:00Z", 5.5),
  feature("c", "2024-01-01T08:10:09Z", 4.8),
  { id: "broken" },
];

describe("fdsnQueryUrl", () => {
  it("asks the archive for exactly the scenario's place, time and size", () => {
    const url = new URL(fdsnQueryUrl(SCENARIOS["noto-2024"]!));
    expect(url.origin + url.pathname).toBe("https://earthquake.usgs.gov/fdsnws/event/1/query");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      format: "geojson",
      starttime: "2024-01-01T07:00:00Z",
      endtime: "2024-01-03T00:00:00Z",
      latitude: "37.5",
      longitude: "137.2",
      maxradiuskm: "200",
      minmagnitude: "3.5",
      orderby: "time-asc",
      limit: "2000",
    });
  });
});

describe("planReplay (time shifting)", () => {
  const startAt = Date.parse("2026-12-19T10:00:00.000Z");

  it("puts quakes in time order and keeps their spacing, divided by the speed", () => {
    const plan = planReplay(features, { name: "noto-2024" }, { speed: 60, startAt });

    expect(plan.items.map((i) => i.event.externalId)).toEqual(["a", "b", "c"]);
    expect(plan.items[0]!.sendAt).toBe(startAt); // first quake goes out at the start
    // b was 4 min 9 s after a in real life → 4.15 s at 60× speed
    expect(plan.items[1]!.sendAt - startAt).toBe(4150);
    // c was 1 h 4 min 9 s after a → 64.15 s
    expect(plan.items[2]!.sendAt - startAt).toBe(64_150);
    expect(plan.durationMs).toBe(64_150);
    expect(plan.originalSpanMs).toBe(3_849_000);
    expect(plan.skipped).toBe(1); // the broken entry
  });

  it("moves each quake's time to the moment it is sent, and remembers the real time", () => {
    const { items } = planReplay(features, { name: "noto-2024" }, { speed: 600, startAt });
    const mainShock = items.find((i) => i.event.externalId === "b")!;

    expect(mainShock.event.time).toBe(new Date(mainShock.sendAt).toISOString());
    expect(mainShock.event.sourceUpdatedAt).toBe(mainShock.event.time);
    expect(mainShock.event.replay).toEqual({ scenario: "noto-2024", originalTime: "2024-01-01T07:10:09.000Z" });
  });

  it("labels replays clearly, with ids that can't clash with real quakes", () => {
    const { items } = planReplay(features, { name: "noto-2024" }, { speed: 600, startAt });
    const first = items[0]!.event;

    expect(first.id).toBe("replay:noto-2024:a");
    expect(first.id.startsWith("usgs:")).toBe(false);
    expect(first.title).toBe("[Replay] M 5.5 - Noto Peninsula, Japan");
    expect(first.magnitude).toBe(5.5);
    expect(first.severity).toBe("moderate");
    // and the result is still a valid GeoEvent for the rest of the system
    expect(geoEventSchema.safeParse(first).success).toBe(true);
  });

  it("handles an empty archive answer and refuses a silly speed", () => {
    expect(planReplay([], { name: "x" }, { speed: 600, startAt }).items).toEqual([]);
    expect(() => planReplay(features, { name: "x" }, { speed: 0, startAt })).toThrow(/speed/);
  });
});

describe("helpers", () => {
  it("builds replay ids and readable durations", () => {
    expect(replayId("turkey-2023", "us6000jllz")).toBe("replay:turkey-2023:us6000jllz");
    expect(formatDuration(4_150)).toBe("4 s");
    expect(formatDuration(246_000)).toBe("4 min 6 s");
    expect(formatDuration(147_000_000)).toBe("40 h 50 min");
  });

  it("knows both scenarios", () => {
    expect(Object.keys(SCENARIOS)).toEqual(["noto-2024", "turkey-2023"]);
    for (const s of Object.values(SCENARIOS)) expect(Date.parse(s.end)).toBeGreaterThan(Date.parse(s.start));
  });
});
