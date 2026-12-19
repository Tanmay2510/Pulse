import { describe, expect, it } from "vitest";
import { alertSchema, createLogger, type Alert, type GeoEvent, type Place } from "@earth-pulse/common";
import { createAlerter, type AlertStore, type PlaceIndex } from "../src/alerter";
import { KEYS, alertTitle, buildAlert, fromApiEvent, matchEvent, needsNearbyCheck, notificationFor } from "../src/rules";

const now = Date.parse("2026-12-19T12:00:00.000Z");
const logger = createLogger("test", "silent", false);

// A place on the Noto peninsula, like the F7 acceptance test: Wajima, 150 km, quakes M4.5+.
const wajima: Place = {
  id: "p-wajima",
  userId: "u1",
  name: "Wajima",
  label: "trip",
  lat: 37.39,
  lon: 136.9,
  radiusKm: 150,
  minMagnitude: 4.5,
  categories: ["earthquakes", "wildfires"],
  createdAt: "2026-12-19T10:00:00.000Z",
  updatedAt: "2026-12-19T10:00:00.000Z",
};

function quake(over: Partial<GeoEvent> = {}): GeoEvent {
  return {
    id: "usgs:test1",
    source: "usgs",
    externalId: "test1",
    category: "earthquakes",
    title: "M 5.2 - Noto Peninsula, Japan",
    time: new Date(now - 10 * 60_000).toISOString(),
    sourceUpdatedAt: new Date(now - 9 * 60_000).toISOString(),
    status: "open",
    severity: "moderate",
    magnitude: 5.2,
    location: { lon: 137.27, lat: 37.49 }, // ~35 km east-north-east of Wajima
    details: {},
    ...over,
  };
}

describe("matchEvent (does this event deserve an alert for this place?)", () => {
  it("matches a big-enough recent quake inside the circle, with distance and direction", () => {
    const result = matchEvent(wajima, quake(), now);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.distanceKm).toBeGreaterThan(30);
      expect(result.distanceKm).toBeLessThan(40);
      expect(result.bearing).toBe("E");
    }
  });

  it("says why when it doesn't match", () => {
    expect(matchEvent(wajima, quake({ location: { lon: 139.69, lat: 35.68 } }), now)).toEqual({ ok: false, reason: "too-far" }); // Tokyo
    expect(matchEvent(wajima, quake({ magnitude: 4.4 }), now)).toEqual({ ok: false, reason: "too-small" });
    expect(matchEvent(wajima, quake({ magnitude: undefined }), now)).toEqual({ ok: false, reason: "too-small" });
    expect(matchEvent(wajima, quake({ category: "volcanoes" }), now)).toEqual({ ok: false, reason: "category-off" });
    expect(matchEvent(wajima, quake({ status: "closed" }), now)).toEqual({ ok: false, reason: "closed" });
    expect(matchEvent(wajima, quake({ time: "2026-12-17T12:00:00.000Z" }), now)).toEqual({ ok: false, reason: "too-old" });
  });

  it("applies the quake size only to quakes", () => {
    const fire = quake({ category: "wildfires", magnitude: 50, magnitudeUnit: "acres" });
    expect(matchEvent({ ...wajima, minMagnitude: 8 }, fire, now).ok).toBe(true);
  });

  it("judges ongoing natural events by their latest update, not their start", () => {
    const fire = quake({ category: "wildfires", time: "2026-11-25T00:00:00.000Z", sourceUpdatedAt: new Date(now - 3600_000).toISOString() });
    expect(matchEvent(wajima, fire, now).ok).toBe(true);
  });

  it("only alerts a weather/air-quality event for its own place", () => {
    const storm = quake({ category: "weather", details: { placeId: "someone-else" } });
    const watching = { ...wajima, categories: ["weather"] };
    expect(matchEvent(watching, storm, now)).toEqual({ ok: false, reason: "not-this-place" });
    expect(matchEvent(watching, { ...storm, details: { placeId: "p-wajima" } }, now).ok).toBe(true);
  });

  it("looks further back when a place is just added", () => {
    const old = quake({ time: new Date(now - 3 * 24 * 3600_000).toISOString() });
    expect(matchEvent(wajima, old, now, "live").ok).toBe(false);
    expect(matchEvent(wajima, old, now, "nearby-on-add").ok).toBe(true);
    expect(matchEvent(wajima, quake({ time: new Date(now - 8 * 24 * 3600_000).toISOString() }), now, "nearby-on-add").ok).toBe(false);
  });
});

describe("alert text and shapes", () => {
  it("writes alerts the way people say them", () => {
    const alert = buildAlert(wajima, quake(), { distanceKm: 120.4, bearing: "NE" }, "match", new Date(now));
    expect(alertTitle(alert)).toBe("M5.2 quake 120 km NE of Wajima");
    expect(alertTitle({ ...alert, event: { ...alert.event, category: "wildfires" } })).toBe("Wildfire 120 km NE of Wajima");
    expect(notificationFor(alert)).toEqual({
      userId: "u1",
      kind: "alert",
      title: "M5.2 quake 120 km NE of Wajima",
      body: "M 5.2 - Noto Peninsula, Japan",
      link: "/?event=usgs%3Atest1",
    });
  });

  it("uses a weather event's own title (it's measured AT the place)", () => {
    const gust = quake({ category: "weather", title: "Wind gusts of 82 km/h at Wajima", details: { placeId: "p-wajima" } });
    const alert = buildAlert({ ...wajima, categories: ["weather"] }, gust, { distanceKm: 0, bearing: "N" }, "match", new Date(now));
    expect(alertTitle(alert)).toBe("Wind gusts of 82 km/h at Wajima");
  });

  it("builds an alert that matches the shared contract", () => {
    const alert = buildAlert(wajima, quake(), { distanceKm: 35, bearing: "E" }, "nearby-on-add", new Date(now));
    expect(alertSchema.safeParse({ ...alert, id: "a1" }).success).toBe(true);
    expect(alert).toMatchObject({ userId: "u1", placeId: "p-wajima", eventId: "usgs:test1", read: false, reason: "nearby-on-add" });
  });

  it("knows when a changed place needs a fresh look around", () => {
    expect(needsNearbyCheck(null, wajima)).toBe(true);
    expect(needsNearbyCheck(wajima, { ...wajima, name: "Wajima city" })).toBe(false);
    expect(needsNearbyCheck(wajima, { ...wajima, radiusKm: 300 })).toBe(true);
    expect(needsNearbyCheck(wajima, { ...wajima, radiusKm: 100 })).toBe(false);
    expect(needsNearbyCheck(wajima, { ...wajima, lat: 37.5 })).toBe(true);
    expect(needsNearbyCheck(wajima, { ...wajima, categories: [...wajima.categories, "floods"] })).toBe(true);
  });

  it("turns event-service's API shape back into a GeoEvent", () => {
    const event = fromApiEvent({ ...quake(), location: { coordinates: [137.27, 37.49] } } as never);
    expect(event.location).toEqual({ lon: 137.27, lat: 37.49 });
  });
});

/** The whole pipeline, with in-memory stand-ins for Redis, MongoDB, Kafka and event-service. */
function setup(nearby: GeoEvent[] = []) {
  const placeMap = new Map<string, Place>();
  const dedupKeys = new Set<string>();
  const alerts: Alert[] = [];
  const published: Alert[] = [];
  const pushes: Array<{ userId: string; event: string }> = [];
  let fetches = 0;
  const places: PlaceIndex = {
    upsert: async (place) => {
      const before = placeMap.get(place.id) ?? null;
      placeMap.set(place.id, place);
      return before;
    },
    get: async (id) => placeMap.get(id) ?? null,
    remove: async (id) => void placeMap.delete(id),
    near: async () => [...placeMap.values()],
  };
  const store: AlertStore = {
    insertAlert: async (draft) => {
      if (alerts.some((a) => a.placeId === draft.placeId && a.eventId === draft.eventId)) return "duplicate";
      const alert = { ...draft, id: `a${alerts.length + 1}` };
      alerts.push(alert);
      return alert;
    },
    insertNotification: async (n) => ({ id: "n1", ...n }),
  };
  const alerter = createAlerter({
    places,
    store,
    dedup: { seen: async (k) => dedupKeys.has(k), remember: async (k) => void dedupKeys.add(k) },
    publishAlert: async (a) => void published.push(a),
    pushToUser: async (userId, event) => void pushes.push({ userId, event }),
    fetchNearby: async () => {
      fetches++;
      return nearby;
    },
    logger,
    now: () => new Date(now),
  });
  return { alerter, placeMap, dedupKeys, alerts, published, pushes, fetches: () => fetches };
}

describe("the alert pipeline", () => {
  it("creates an alert, a notification, a Kafka message and two live pushes", async () => {
    const s = setup();
    await s.alerter.onPlaceUpserted(wajima);
    expect(await s.alerter.onEvent(quake())).toEqual({ created: 1, duplicates: 0 });
    expect(s.alerts).toHaveLength(1);
    expect(s.published.map((a) => a.userId)).toEqual(["u1"]);
    expect(s.pushes).toEqual([
      { userId: "u1", event: "alert:created" },
      { userId: "u1", event: "notification:new" },
    ]);
  });

  it("never alerts twice for the same event, even when it's re-sent or revised", async () => {
    const s = setup();
    await s.alerter.onPlaceUpserted(wajima);
    await s.alerter.onEvent(quake());
    expect(await s.alerter.onEvent(quake())).toEqual({ created: 0, duplicates: 1 }); // re-sent
    expect(await s.alerter.onEvent(quake({ magnitude: 5.4 }))).toEqual({ created: 0, duplicates: 1 }); // revised
    expect(s.alerts).toHaveLength(1);
  });

  it("still refuses a duplicate if the Redis dedup notes were lost (MongoDB's unique index)", async () => {
    const s = setup();
    await s.alerter.onPlaceUpserted(wajima);
    await s.alerter.onEvent(quake());
    s.dedupKeys.clear();
    expect(await s.alerter.onEvent(quake())).toEqual({ created: 0, duplicates: 1 });
    expect(s.dedupKeys.has(KEYS.dedup("p-wajima", "usgs:test1"))).toBe(true); // and the note is back
    expect(s.pushes).toHaveLength(2); // nobody was told twice
  });

  it("finds events already nearby when a place is added, but not when it's only renamed", async () => {
    const fire = quake({ id: "eonet:fire1", category: "wildfires", magnitude: 900, magnitudeUnit: "acres" });
    const s = setup([fire, quake()]);
    expect(await s.alerter.onPlaceUpserted(wajima)).toEqual({ created: 2, needsLook: false });
    expect(s.alerts.map((a) => a.reason)).toEqual(["nearby-on-add", "nearby-on-add"]);
    expect(await s.alerter.onPlaceUpserted({ ...wajima, name: "Wajima city" })).toEqual({ created: 0, needsLook: false });
    expect(s.fetches()).toBe(1);
  });

  it("while replaying history, waits, and never alerts about a place deleted later in the log", async () => {
    const s = setup([quake()]);
    const tokyo = { ...wajima, id: "p-old" };
    // History: Wajima created; an old place created and then deleted (its tombstone comes later).
    expect(await s.alerter.onPlaceUpserted(wajima, { lookAround: false })).toEqual({ created: 0, needsLook: true });
    expect(await s.alerter.onPlaceUpserted(tokyo, { lookAround: false })).toEqual({ created: 0, needsLook: true });
    await s.alerter.onPlaceDeleted("p-old");
    expect(s.alerts).toHaveLength(0);
    // Caught up: only places that still exist are looked at.
    expect(await s.alerter.lookAroundLater(["p-wajima", "p-old"])).toBe(1);
    expect(s.alerts.map((a) => a.placeId)).toEqual(["p-wajima"]);
  });

  it("forgets a deleted place, and ignores closed events", async () => {
    const s = setup();
    await s.alerter.onPlaceUpserted(wajima);
    await s.alerter.onPlaceDeleted("p-wajima");
    expect(s.placeMap.size).toBe(0);
    expect(await s.alerter.onEvent(quake())).toEqual({ created: 0, duplicates: 0 });
    await s.alerter.onPlaceUpserted(wajima);
    expect(await s.alerter.onEvent(quake({ id: "usgs:closed", status: "closed" }))).toEqual({ created: 0, duplicates: 0 });
  });
});
