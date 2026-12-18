import { describe, expect, it } from "vitest";
import { subsolarPoint, sunDirection } from "../src/earth/sun";
import { escapeHtml, overviewAltitude, quakeAltitude, quakeColor, quakeRadius, rippleRadius } from "../src/earth/style";
import {
  activityTime,
  biggest,
  combineEvents,
  countByCategory,
  filterEvents,
  filterNatural,
  isNewArrival,
  mergeEvent,
  mergeNatural,
  placeOf,
  searchEvents,
  WINDOW_MS,
} from "../src/earth/data";
import { formatCoords, formatMagnitude, formatSize, relativeTime } from "../src/earth/format";
import { NATURAL_CATEGORIES, categoryStyle, eventColor } from "../src/earth/categories";
import type { ApiEvent } from "../src/earth/types";

// --- Sun position ------------------------------------------------------------------------

describe("subsolarPoint (where the Sun is overhead)", () => {
  it("is over the equator near the March equinox, close to Greenwich at 12:00 UTC", () => {
    const p = subsolarPoint(new Date("2026-03-20T12:00:00Z"));
    expect(Math.abs(p.lat)).toBeLessThan(1);
    expect(Math.abs(p.lng)).toBeLessThan(3); // a sundial runs ~7 minutes slow then (equation of time)
  });

  it("is over the Tropic of Cancer at the June solstice", () => {
    expect(subsolarPoint(new Date("2026-06-21T12:00:00Z")).lat).toBeCloseTo(23.44, 0);
  });

  it("is over the Tropic of Capricorn at the December solstice", () => {
    expect(subsolarPoint(new Date("2026-12-21T12:00:00Z")).lat).toBeCloseTo(-23.44, 0);
  });

  it("moves 15° west every hour", () => {
    const noon = subsolarPoint(new Date("2026-03-20T12:00:00Z"));
    const onePm = subsolarPoint(new Date("2026-03-20T13:00:00Z"));
    expect(noon.lng - onePm.lng).toBeCloseTo(15, 0);
  });

  it("is on the far side of the world (date line) at midnight UTC", () => {
    expect(Math.abs(subsolarPoint(new Date("2026-03-20T00:00:00Z")).lng)).toBeGreaterThan(177);
  });

  it("points the light the way three-globe draws the map", () => {
    const [x, y, z] = sunDirection({ lat: 0, lng: 0 }); // lat 0, lng 0 faces +Z
    expect([x, y, z].map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 0, 1]);
    expect(sunDirection({ lat: 90, lng: 0 })[1]).toBeCloseTo(1, 6); // North Pole = +Y
  });
});

// --- Quake styling -----------------------------------------------------------------------

describe("quake styling", () => {
  it("uses the UI guide colours at each magnitude step", () => {
    expect(quakeColor(2)).toBe("#facc15"); // yellow
    expect(quakeColor(3)).toBe("#facc15");
    expect(quakeColor(4.5)).toBe("#fb923c"); // orange
    expect(quakeColor(6)).toBe("#ef4444"); // red
    expect(quakeColor(7)).toBe("#d946ef"); // magenta
    expect(quakeColor(9)).toBe("#d946ef");
    expect(quakeColor(undefined)).toBe("#facc15");
  });

  it("blends smoothly between steps", () => {
    const between = quakeColor(5.25); // halfway orange → red
    expect(between).not.toBe("#fb923c");
    expect(between).not.toBe("#ef4444");
  });

  it("makes bigger quakes taller, wider and ripple further", () => {
    for (const fn of [quakeAltitude, quakeRadius, rippleRadius]) {
      expect(fn(6)).toBeGreaterThan(fn(3));
      expect(fn(3)).toBeGreaterThan(fn(1));
      expect(fn(undefined)).toBeGreaterThan(0);
    }
  });

  it("moves the camera further back on tall, narrow screens so the whole globe fits", () => {
    expect(overviewAltitude(1280, 800)).toBe(2.4); // wide screen: the normal view
    const phone = overviewAltitude(375, 700);
    expect(phone).toBeGreaterThan(3); // a phone needs more distance
    // and that distance really fits: the globe's angular radius is inside the narrow half-view
    const halfWidthView = Math.atan(Math.tan((25 * Math.PI) / 180) * (375 / 700));
    expect(Math.asin(1 / (1 + phone))).toBeLessThan(halfWidthView);
    expect(overviewAltitude(0, 0)).toBe(2.4);
  });

  it("escapes text before it goes into tooltip HTML", () => {
    expect(escapeHtml(`<img src=x onerror="alert('hi')">`)).toBe(
      "&lt;img src=x onerror=&quot;alert(&#39;hi&#39;)&quot;&gt;",
    );
  });
});

// --- Event list helpers ------------------------------------------------------------------

const now = Date.parse("2026-12-18T12:00:00.000Z");
function quake(id: string, minutesAgo: number, magnitude?: number, place = `Place ${id}`): ApiEvent {
  const time = new Date(now - minutesAgo * 60_000).toISOString();
  return {
    id,
    source: "usgs",
    externalId: id,
    category: "earthquakes",
    title: `M ${magnitude ?? "?"} - ${place}`,
    time,
    sourceUpdatedAt: time,
    lastSeenAt: time,
    status: "open",
    severity: "minor",
    ...(magnitude === undefined ? {} : { magnitude }),
    location: { type: "Point", coordinates: [10, 20] },
    details: { place },
    revisions: [],
  };
}

describe("mergeEvent (live updates into the cached list)", () => {
  const list = [quake("a", 5, 2), quake("b", 30, 3), quake("c", 90, 4)];

  it("adds a new quake in time order", () => {
    const merged = mergeEvent(list, quake("d", 10, 5), now);
    expect(merged.map((e) => e.id)).toEqual(["a", "d", "b", "c"]);
  });

  it("replaces a revised quake instead of duplicating it", () => {
    const merged = mergeEvent(list, { ...quake("b", 30, 3.4) }, now);
    expect(merged).toHaveLength(3);
    expect(merged.find((e) => e.id === "b")?.magnitude).toBe(3.4);
  });

  it("drops anything older than 7 days", () => {
    const old = quake("old", WINDOW_MS["7d"] / 60_000 + 5, 6);
    expect(mergeEvent(list, old, now).some((e) => e.id === "old")).toBe(false);
  });

  it("tells new arrivals apart from revisions", () => {
    expect(isNewArrival(list, quake("z", 1))).toBe(true);
    expect(isNewArrival(list, quake("a", 5, 2.5))).toBe(false);
  });
});

describe("filters and search", () => {
  const list = [
    quake("a", 20, 1.2, "10 km N of Anchorage, Alaska"),
    quake("b", 120, 4.8, "Off the coast of Japan"),
    quake("c", 60 * 30, 6.1, "Southern Japan"),
    quake("d", 50, undefined, "Mid-Atlantic Ridge"),
  ];

  it("keeps only the chosen time window", () => {
    expect(filterEvents(list, { window: "1h", minMagnitude: 0, hidden: [] }, now).map((e) => e.id)).toEqual(["a", "d"]);
    expect(filterEvents(list, { window: "24h", minMagnitude: 0, hidden: [] }, now).map((e) => e.id)).toEqual(["a", "b", "d"]);
    expect(filterEvents(list, { window: "7d", minMagnitude: 0, hidden: [] }, now)).toHaveLength(4);
  });

  it("applies the minimum magnitude, hiding quakes with no magnitude", () => {
    expect(filterEvents(list, { window: "7d", minMagnitude: 4.5, hidden: [] }, now).map((e) => e.id)).toEqual(["b", "c"]);
  });

  it("searches place names, best matches first", () => {
    expect(searchEvents(list, "japan").map((e) => e.id)).toEqual(["c", "b"]); // bigger first
    expect(searchEvents(list, "alas").map((e) => e.id)).toEqual(["a"]);
    expect(searchEvents(list, "j")).toEqual([]); // too short
  });

  it("finds the biggest quake and reads place names", () => {
    expect(biggest(list)?.id).toBe("c");
    expect(placeOf({ title: "M 4.3 - 112 km E of Miyako, Japan", details: {} })).toBe("112 km E of Miyako, Japan");
  });
});

describe("formatting", () => {
  it("says how long ago, in words", () => {
    expect(relativeTime(new Date(now - 3 * 60_000).toISOString(), now, "en")).toBe("3 minutes ago");
    expect(relativeTime(new Date(now - 2 * 3_600_000).toISOString(), now, "en")).toBe("2 hours ago");
    expect(relativeTime(new Date(now - 10_000).toISOString(), now, "en")).toBe("just now");
  });

  it("formats coordinates and magnitudes", () => {
    expect(formatCoords(139.69, 35.68)).toBe("35.68° N, 139.69° E");
    expect(formatCoords(-152.01, -60.33)).toBe("60.33° S, 152.01° W");
    expect(formatMagnitude(4.25)).toBe("M 4.3");
    expect(formatMagnitude(undefined)).toBe("M ?");
  });
});

// --- Natural events (F5) ------------------------------------------------------------------

describe("natural events", () => {
  const now = Date.parse("2026-12-18T12:00:00.000Z");
  const day = 24 * 3600_000;
  const natural = (id: string, category: string, updatedDaysAgo: number, extra: Partial<ApiEvent> = {}): ApiEvent => ({
    id,
    source: "eonet",
    externalId: id,
    category,
    title: id,
    time: new Date(now - 40 * day).toISOString(), // started long ago
    sourceUpdatedAt: new Date(now - updatedDaysAgo * day).toISOString(),
    lastSeenAt: new Date(now).toISOString(),
    status: "open",
    severity: "moderate",
    location: { type: "Point", coordinates: [0, 0] },
    details: {},
    revisions: [],
    ...extra,
  });
  const fire = natural("fire", "wildfires", 1);
  const storm = natural("storm", "severeStorms", 0.1, { magnitude: 50, magnitudeUnit: "kts" });
  const ice = natural("ice", "seaLakeIce", 3, { magnitude: 136, magnitudeUnit: "NM²" });
  const stale = natural("stale", "wildfires", 45);
  const closed = natural("closed", "volcanoes", 1, { status: "closed" });

  it("shows open events updated in the last 30 days, whatever their start date, minus hidden kinds", () => {
    const list = [fire, storm, ice, stale, closed];
    expect(filterNatural(list, [], now).map((e) => e.id)).toEqual(["fire", "storm", "ice"]);
    expect(filterNatural(list, ["seaLakeIce"], now).map((e) => e.id)).toEqual(["fire", "storm"]);
  });

  it("drops an event from the list as soon as it closes, and updates it in place otherwise", () => {
    const list = [storm, fire];
    expect(mergeNatural(list, { ...fire, status: "closed" }, now).map((e) => e.id)).toEqual(["storm"]);
    const longer = { ...storm, sourceUpdatedAt: new Date(now).toISOString(), magnitude: 55 };
    const merged = mergeNatural(list, longer, now);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ id: "storm", magnitude: 55 });
  });

  it("can switch quakes off with the chips", () => {
    const q = { ...fire, id: "q", category: "earthquakes", time: new Date(now - 60_000).toISOString(), magnitude: 3 };
    expect(filterEvents([q], { window: "1h", minMagnitude: 0, hidden: [] }, now)).toHaveLength(1);
    expect(filterEvents([q], { window: "1h", minMagnitude: 0, hidden: ["earthquakes"] }, now)).toHaveLength(0);
  });

  it("orders quakes and natural events together by latest activity", () => {
    const q = { ...fire, id: "q", category: "earthquakes", time: new Date(now - 2 * day).toISOString() };
    expect(activityTime(storm)).toBe(Date.parse(storm.sourceUpdatedAt));
    expect(activityTime(q)).toBe(Date.parse(q.time));
    expect(combineEvents([q], [fire, storm, ice]).map((e) => e.id)).toEqual(["storm", "fire", "q", "ice"]);
    expect(countByCategory([q, fire, stale, storm])).toEqual({ earthquakes: 1, wildfires: 2, severeStorms: 1 });
  });

  it("formats sizes in each event's own unit", () => {
    expect(formatSize({ category: "earthquakes", magnitude: 4.31 })).toBe("M 4.3");
    expect(formatSize({ category: "severeStorms", magnitude: 50, magnitudeUnit: "kts" }, "en")).toBe("50 kts");
    expect(formatSize({ category: "wildfires", magnitude: 2166, magnitudeUnit: "acres" }, "en")).toBe("2,166 acres");
    expect(formatSize({ category: "volcanoes" })).toBe("");
  });

  it("gives every kind a colour and a label, with a fallback for new kinds", () => {
    expect(NATURAL_CATEGORIES).toContain("wildfires");
    expect(NATURAL_CATEGORIES).not.toContain("earthquakes");
    expect(eventColor(fire)).toBe("#ff6b35");
    expect(categoryStyle("somethingNew")).toMatchObject({ label: "somethingNew", color: "#94a3b8" });
  });
});
