import type { PipelineStage } from "mongoose";

/**
 * STATS (F12): the big picture, worked out by MongoDB in ONE trip with an aggregation pipeline,
 * a list of steps the database runs over the documents, like a factory line:
 *
 *   $match     keep only what counts (last 7 days, no replays, no private weather events)
 *   $addFields work out "when it happened": a quake's time, a natural event's latest update
 *   $facet     split the line in three, and run each branch on the same documents:
 *                "7d"      count by category
 *                "24h"     keep the last day, then count by category
 *                "perHour" keep the last day's quakes, then group them by the hour they happened in
 *
 * The biggest-quakes leaderboard doesn't need MongoDB at all: Redis keeps it as a sorted set
 * (`rank:quakes:24h`, score = magnitude), so "top 10" is one ZREVRANGE.
 */

export const HOUR_MS = 3600_000;
export const DAY_MS = 24 * HOUR_MS;
export const TOP_QUAKES = 10;

/** The pipeline for "now" (a pure function: easy to read and to test). */
export function statsPipeline(now: number): PipelineStage[] {
  const since7d = new Date(now - 7 * DAY_MS);
  const since24h = new Date(now - DAY_MS);
  const countBy: PipelineStage.FacetPipelineStage = { $group: { _id: "$category", n: { $sum: 1 } } };
  return [
    {
      $match: {
        replay: null, // replays are history being re-played, not today's events
        source: { $ne: "open-meteo" }, // weather extremes are private to each place (F8)
        $or: [
          { category: "earthquakes", time: { $gte: since7d } },
          { category: { $ne: "earthquakes" }, sourceUpdatedAt: { $gte: since7d } },
        ],
      },
    },
    { $addFields: { at: { $cond: [{ $eq: ["$category", "earthquakes"] }, "$time", "$sourceUpdatedAt"] } } },
    {
      $facet: {
        "7d": [countBy],
        "24h": [{ $match: { at: { $gte: since24h } } }, countBy],
        perHour: [
          { $match: { category: "earthquakes", at: { $gte: since24h } } },
          // $dateTrunc rounds each time DOWN to its hour: 14:37 → 14:00
          { $group: { _id: { $dateTrunc: { date: "$time", unit: "hour" } }, n: { $sum: 1 }, maxMagnitude: { $max: "$magnitude" } } },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ];
}

export interface FacetResult {
  "7d": Array<{ _id: string; n: number }>;
  "24h": Array<{ _id: string; n: number }>;
  perHour: Array<{ _id: Date | string; n: number; maxMagnitude: number | null }>;
}

export interface HourBucket {
  /** The start of the hour (ISO). */
  hour: string;
  count: number;
  maxMagnitude: number | null;
}

/** {category: count}, biggest first. */
export function toCounts(rows: Array<{ _id: string; n: number }>): Record<string, number> {
  return Object.fromEntries([...rows].sort((a, b) => b.n - a.n || a._id.localeCompare(b._id)).map((r) => [r._id, r.n]));
}

/**
 * Exactly 24 hourly buckets, oldest first, ending with the current hour. Hours with no quakes
 * aren't in MongoDB's answer at all, so they're filled in with 0 (a chart needs every bar).
 */
export function fillHours(rows: FacetResult["perHour"], now: number): HourBucket[] {
  const byHour = new Map(rows.map((r) => [new Date(r._id).getTime(), r]));
  const current = Math.floor(now / HOUR_MS) * HOUR_MS;
  return Array.from({ length: 24 }, (_, i) => {
    const start = current - (23 - i) * HOUR_MS;
    const row = byHour.get(start);
    return { hour: new Date(start).toISOString(), count: row?.n ?? 0, maxMagnitude: row?.maxMagnitude ?? null };
  });
}

export interface TopQuake {
  id: string;
  title: string;
  magnitude: number;
  time: string;
  lat: number;
  lon: number;
  url: string | null;
}

/** Redis gives [id, score, id, score…] (biggest first); keep the order, and only ids we still have. */
export function orderTopQuakes(rank: string[], docs: Map<string, Omit<TopQuake, "magnitude"> & { magnitude?: number | null }>): TopQuake[] {
  const out: TopQuake[] = [];
  for (let i = 0; i < rank.length; i += 2) {
    const doc = docs.get(rank[i]!);
    if (doc) out.push({ ...doc, magnitude: doc.magnitude ?? Number(rank[i + 1]) });
  }
  return out;
}

export function shapeStats(facet: FacetResult, topQuakes24h: TopQuake[], openNatural: number, now: number) {
  const perHour = fillHours(facet.perHour, now);
  const counts24h = toCounts(facet["24h"]);
  return {
    topQuakes24h,
    countsByCategory: { "24h": counts24h, "7d": toCounts(facet["7d"]) },
    quakesPerHour24h: perHour,
    totals: {
      quakes24h: counts24h.earthquakes ?? 0,
      quakes7d: toCounts(facet["7d"]).earthquakes ?? 0,
      openNatural,
      biggest24h: topQuakes24h[0] ?? null,
      busiestHour: perHour.reduce<HourBucket | null>((best, h) => (h.count > (best?.count ?? 0) ? h : best), null),
    },
    generatedAt: new Date(now).toISOString(),
  };
}
export type Stats = ReturnType<typeof shapeStats>;
