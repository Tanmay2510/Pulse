import { describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS, fillHours, orderTopQuakes, shapeStats, statsPipeline, toCounts, type FacetResult } from "../src/stats";

const now = Date.parse("2026-12-20T14:37:00.000Z");

describe("the stats pipeline (F12)", () => {
  it("leaves out replays and private weather events, and uses the right date per kind", () => {
    const [match, addFields, facet] = statsPipeline(now) as Array<Record<string, any>>;
    expect(match!.$match.replay).toBeNull();
    expect(match!.$match.source).toEqual({ $ne: "open-meteo" });
    expect(match!.$match.$or).toEqual([
      { category: "earthquakes", time: { $gte: new Date(now - 7 * DAY_MS) } },
      { category: { $ne: "earthquakes" }, sourceUpdatedAt: { $gte: new Date(now - 7 * DAY_MS) } },
    ]);
    expect(addFields!.$addFields.at.$cond[1]).toBe("$time"); // quakes: when they happened
    expect(addFields!.$addFields.at.$cond[2]).toBe("$sourceUpdatedAt"); // natural events: latest update
    expect(Object.keys(facet!.$facet)).toEqual(["7d", "24h", "perHour"]);
    expect(facet!.$facet["24h"][0]).toEqual({ $match: { at: { $gte: new Date(now - DAY_MS) } } });
    expect(facet!.$facet.perHour[1].$group._id).toEqual({ $dateTrunc: { date: "$time", unit: "hour" } });
  });

  it("counts by category, biggest first", () => {
    expect(Object.entries(toCounts([{ _id: "wildfires", n: 3 }, { _id: "earthquakes", n: 270 }, { _id: "volcanoes", n: 3 }]))).toEqual([
      ["earthquakes", 270],
      ["volcanoes", 3],
      ["wildfires", 3],
    ]);
  });

  it("fills every one of the 24 hours (quiet hours are 0), ending with the current hour", () => {
    const hours = fillHours(
      [
        { _id: new Date("2026-12-20T14:00:00.000Z"), n: 5, maxMagnitude: 4.4 },
        { _id: "2026-12-20T03:00:00.000Z", n: 2, maxMagnitude: 2.1 },
        { _id: new Date("2026-12-19T13:00:00.000Z"), n: 9, maxMagnitude: 5 }, // before the 24 buckets: ignored
      ],
      now,
    );
    expect(hours).toHaveLength(24);
    expect(hours[0]!.hour).toBe("2026-12-19T15:00:00.000Z");
    expect(hours[23]).toEqual({ hour: "2026-12-20T14:00:00.000Z", count: 5, maxMagnitude: 4.4 });
    expect(hours.find((h) => h.hour === "2026-12-20T03:00:00.000Z")).toMatchObject({ count: 2 });
    expect(hours.filter((h) => h.count === 0)).toHaveLength(22);
    expect(Date.parse(hours[1]!.hour) - Date.parse(hours[0]!.hour)).toBe(HOUR_MS);
  });

  it("keeps the leaderboard's order from Redis and skips ids that are gone", () => {
    const doc = (id: string, magnitude: number) => [id, { id, title: id, magnitude, time: "t", lat: 0, lon: 0, url: null }] as const;
    const top = orderTopQuakes(["b", "7.1", "gone", "6", "a", "5.5"], new Map([doc("a", 5.5), doc("b", 7.1)]));
    expect(top.map((q) => [q.id, q.magnitude])).toEqual([
      ["b", 7.1],
      ["a", 5.5],
    ]);
  });

  it("shapes the answer, with totals for the stat cards", () => {
    const facet: FacetResult = {
      "7d": [{ _id: "earthquakes", n: 1900 }, { _id: "wildfires", n: 20 }],
      "24h": [{ _id: "earthquakes", n: 270 }],
      perHour: [{ _id: new Date("2026-12-20T09:00:00.000Z"), n: 30, maxMagnitude: 5.1 }],
    };
    const s = shapeStats(facet, [], 37, now);
    expect(s.totals).toMatchObject({ quakes24h: 270, quakes7d: 1900, openNatural: 37, biggest24h: null });
    expect(s.totals.busiestHour).toEqual({ hour: "2026-12-20T09:00:00.000Z", count: 30, maxMagnitude: 5.1 });
    expect(s.countsByCategory["7d"]).toEqual({ earthquakes: 1900, wildfires: 20 });
    expect(s.generatedAt).toBe("2026-12-20T14:37:00.000Z");
    expect(shapeStats({ "7d": [], "24h": [], perHour: [] }, [], 0, now).totals.busiestHour).toBeNull(); // a quiet day
  });
});
