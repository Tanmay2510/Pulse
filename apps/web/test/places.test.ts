import { describe, expect, it } from "vitest";
import { distanceKm, formatLatLon, geodesicCircle } from "../src/places/geo";
import { addPlace, draftPlace, isDraftId, patchPlace, removePlace, replacePlace, restorePlace } from "../src/places/list";
import type { Place, PlaceInput } from "../src/places/types";
import { alertTitle } from "../src/alerts/api";
import { aqiLevel, describeRange, weatherLabel } from "../src/places/weather";
import { applyProgress, type Briefing } from "../src/briefings/api";

describe("geodesicCircle (a place's radius on the round Earth)", () => {
  it("puts every point the chosen distance from the centre, as a closed ring", () => {
    const tokyo = { lat: 35.68, lon: 139.69 };
    const ring = geodesicCircle(tokyo, 300, 64);
    expect(ring).toHaveLength(65);
    expect(ring[0]).toEqual(ring[64]);
    for (const [lon, lat] of ring) expect(distanceKm(tokyo, { lat, lon })).toBeCloseTo(300, 3);
  });

  it("is wider in degrees of longitude near the poles than at the equator", () => {
    const width = (ring: Array<[number, number]>) => Math.max(...ring.map((p) => p[0])) - Math.min(...ring.map((p) => p[0]));
    expect(width(geodesicCircle({ lat: 70, lon: 0 }, 500))).toBeGreaterThan(2.5 * width(geodesicCircle({ lat: 0, lon: 0 }, 500)));
  });

  it("stays one smooth shape across the date line (no jump from 180 to -180)", () => {
    const fiji = { lat: -17.7, lon: 179.5 };
    const ring = geodesicCircle(fiji, 400);
    for (let i = 1; i < ring.length; i++) expect(Math.abs(ring[i]![0] - ring[i - 1]![0])).toBeLessThan(5);
    expect(Math.max(...ring.map((p) => p[0]))).toBeGreaterThan(180);
  });

  it("formats coordinates for people", () => {
    expect(formatLatLon(35.6895, 139.6917)).toBe("35.69° N, 139.69° E");
    expect(formatLatLon(-33.87, -70.65)).toBe("33.87° S, 70.65° W");
  });
});

describe("optimistic list helpers", () => {
  const input: PlaceInput = { name: "Tokyo", label: "trip", lat: 35.68, lon: 139.69, radiusKm: 300, minMagnitude: 4.5, categories: ["earthquakes"] };
  const place = (id: string, createdAt: string, name = id): Place => ({ ...input, id, name, userId: "u1", createdAt, updatedAt: createdAt });
  const a = place("a", "2026-12-19T10:00:00.000Z");
  const b = place("b", "2026-12-19T11:00:00.000Z");
  const c = place("c", "2026-12-19T12:00:00.000Z");

  it("shows a stand-in at once, then swaps in the real place in the same spot", () => {
    const draft = draftPlace(input, "temp-1", "2026-12-19T13:00:00.000Z");
    expect(isDraftId(draft.id)).toBe(true);
    const withDraft = addPlace([a, b], draft);
    expect(withDraft.map((p) => p.id)).toEqual(["a", "b", "temp-1"]);
    const real = place("d", "2026-12-19T13:00:01.000Z", "Tokyo");
    expect(replacePlace(withDraft, "temp-1", real).map((p) => p.id)).toEqual(["a", "b", "d"]);
  });

  it("edits one place in place", () => {
    expect(patchPlace([a, b], "b", { radiusKm: 800 })[1]).toMatchObject({ id: "b", radiusKm: 800 });
    expect(patchPlace([a, b], "b", { radiusKm: 800 })[0]).toBe(a);
  });

  it("removes a place, and Undo puts it back where it was", () => {
    const without = removePlace([a, b, c], "b");
    expect(without.map((p) => p.id)).toEqual(["a", "c"]);
    expect(restorePlace(without, b).map((p) => p.id)).toEqual(["a", "b", "c"]);
  });
});

describe("alert wording on the website (F7)", () => {
  it("matches the server's wording", () => {
    const base = { distanceKm: 120.4, bearing: "NE", placeName: "Pune" };
    const event = { title: "x", category: "earthquakes", severity: "moderate", magnitude: 5.2, time: "", location: { lat: 0, lon: 0 } };
    expect(alertTitle({ ...base, event })).toBe("M5.2 quake 120 km NE of Pune");
    expect(alertTitle({ ...base, event: { ...event, category: "severeStorms" } })).toBe("Storm 120 km NE of Pune");
  });
});

describe("weather on place cards (F8)", () => {
  it("puts AQI into the EPA's bands", () => {
    expect([50, 51, 101, 151, 201, 301].map((a) => aqiLevel(a).label)).toEqual([
      "Good",
      "Moderate",
      "Unhealthy for sensitive groups",
      "Unhealthy",
      "Very unhealthy",
      "Hazardous",
    ]);
    expect(aqiLevel(null).label).toBe("No data");
  });

  it("turns weather codes into words", () => {
    expect([0, 2, 3, 45, 53, 63, 81, 73, 95].map(weatherLabel)).toEqual([
      "Clear",
      "Partly cloudy",
      "Cloudy",
      "Fog",
      "Drizzle",
      "Rain",
      "Rain",
      "Snow",
      "Thunderstorm",
    ]);
  });

  it("describes a chart in words for screen readers", () => {
    expect(describeRange([8, 14.5, 11], "°C")).toBe("from 8 to 14.5 °C, now 11 °C");
    expect(describeRange([], "AQI")).toBe("no data yet");
  });
});

describe("live briefing progress (F9)", () => {
  const base = { id: "b1", status: "queued", progress: [{ at: "t0", label: "Queued" }] } as unknown as Briefing;
  it("adds each new step once and updates the status", () => {
    const step = { briefingId: "b1", status: "running" as const, label: "Checking quake history…", at: "t1" };
    const once = applyProgress([base], step);
    expect(once[0]).toMatchObject({ status: "running", progress: [{ at: "t0", label: "Queued" }, { at: "t1", label: "Checking quake history…" }] });
    expect(applyProgress(once, step)[0]!.progress).toHaveLength(2); // the same message twice isn't doubled
    expect(applyProgress([base], { ...step, briefingId: "other" })[0]).toBe(base);
  });
});
