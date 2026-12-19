import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, createLogger, type GeoEvent, type WeatherReading } from "@earth-pulse/common";
import { createWeatherPoller, type WeatherPlace } from "../src/weather-poller";

const logger = createLogger("test", "silent", false);
const forecast = (gust = 10.4) => ({
  current: { time: "2026-12-19T07:30", temperature_2m: 10.8, precipitation: 0, wind_speed_10m: 2.6, wind_gusts_10m: gust, weather_code: 1 },
});
const airQuality = { current: { time: "2026-12-19T07:00", us_aqi: 109, pm2_5: 20.4 } };

const MIN = 60_000;

function setup(places: WeatherPlace[], options: { failCell?: string; gust?: number; thresholds?: typeof DEFAULT_THRESHOLDS } = {}) {
  let now = Date.parse("2026-12-19T08:00:00Z");
  const polled = new Map<string, number>();
  const fetches: string[] = [];
  const readings: WeatherReading[] = [];
  const events: GeoEvent[] = [];
  const keys = new Set<string>();
  const health: string[] = [];
  const poller = createWeatherPoller({
    places: {
      all: async () => places,
      lastPolled: async () => new Map(polled),
      markPolled: async (ids, at) => ids.forEach((id) => polled.set(id, at)),
    },
    fetchForecast: async (lat, lon) => {
      fetches.push(`${lat},${lon}`);
      if (`${lat},${lon}` === options.failCell) throw new Error("HTTP 503");
      return forecast(options.gust);
    },
    fetchAirQuality: async () => airQuality,
    publishReading: async (r) => void readings.push(r),
    publishEvent: async (e) => void events.push(e),
    dedup: { seen: async (k) => keys.has(k), remember: async (k) => void keys.add(k) },
    health: {
      pollStarted: async () => {},
      pollSucceeded: async () => void health.push("ok"),
      pollFailed: async (_s, _a, e) => void health.push(`failed: ${e}`),
    },
    logger,
    cadenceMs: 30 * MIN,
    thresholds: options.thresholds,
    now: () => now,
  });
  return { poller, polled, fetches, readings, events, health, advance: (ms: number) => (now += ms) };
}

const tokyoHome: WeatherPlace = { id: "home", name: "Home", lat: 35.68, lon: 139.69 };
const tokyoOffice: WeatherPlace = { id: "office", name: "Office", lat: 35.71, lon: 139.66 };
const osaka: WeatherPlace = { id: "osaka", name: "Osaka", lat: 34.69, lon: 135.5 };

describe("weather poller", () => {
  it("fetches each cell once, and publishes a reading for every place", async () => {
    const s = setup([tokyoHome, tokyoOffice, osaka]);
    expect(await s.poller.pollDue()).toEqual({ due: 3, cells: 2, readings: 3, extremes: 0, failedCells: 0 });
    expect(s.fetches).toEqual(["35.7,139.7", "34.7,135.5"]);
    expect(s.readings.map((r) => r.placeId)).toEqual(["home", "office", "osaka"]);
    expect(s.health).toEqual(["ok"]);
  });

  it("only polls places that are due (new, or not polled for 30 minutes)", async () => {
    const s = setup([tokyoHome]);
    await s.poller.pollDue();
    s.advance(10 * MIN);
    expect(await s.poller.pollDue()).toMatchObject({ due: 0, cells: 0 });
    s.advance(20 * MIN);
    expect(await s.poller.pollDue()).toMatchObject({ due: 1, cells: 1 });
  });

  it("never publishes the same reading twice (same place, same time)", async () => {
    const s = setup([tokyoHome]);
    await s.poller.pollDue();
    expect(await s.poller.pollDue({ force: true })).toMatchObject({ due: 1, readings: 0 });
    expect(s.readings).toHaveLength(1);
  });

  it("keeps a place due when its cell fails, so it's retried next minute", async () => {
    const s = setup([tokyoHome, osaka], { failCell: "35.7,139.7" });
    expect(await s.poller.pollDue()).toMatchObject({ cells: 2, failedCells: 1, readings: 1 });
    expect([...s.polled.keys()]).toEqual(["osaka"]);
    s.advance(MIN);
    expect(await s.poller.pollDue()).toMatchObject({ due: 1 });
  });

  it("records a failure when every cell fails", async () => {
    const s = setup([tokyoHome], { failCell: "35.7,139.7" });
    await s.poller.pollDue();
    expect(s.health).toEqual(["failed: HTTP 503"]);
  });

  it("turns extremes into events for that place (here forced with a low gust threshold)", async () => {
    const s = setup([tokyoHome, osaka], { thresholds: { ...DEFAULT_THRESHOLDS, gustKmh: 5 } });
    expect(await s.poller.pollDue()).toMatchObject({ extremes: 2 });
    expect(s.events.map((e) => [e.id, e.details.placeId])).toEqual([
      ["open-meteo:home:gust:2026-12-19", "home"],
      ["open-meteo:osaka:gust:2026-12-19", "osaka"],
    ]);
  });

  it("does nothing when there are no places", async () => {
    const s = setup([]);
    expect(await s.poller.pollDue()).toEqual({ due: 0, cells: 0, readings: 0, extremes: 0, failedCells: 0 });
    expect(s.health).toEqual([]);
  });
});
