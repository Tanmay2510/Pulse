import { describe, expect, it } from "vitest";
import {
  DEFAULT_THRESHOLDS,
  aqiSeverity,
  buildReading,
  geoEventSchema,
  groupByCell,
  gustSeverity,
  isPrivateEvent,
  utcTime,
  weatherCell,
  weatherExtremes,
  type WeatherReading,
} from "../src";

// Real answers from Open-Meteo for Tokyo (2026-12-19), trimmed.
const forecast = {
  current: { time: "2026-12-19T07:30", interval: 900, temperature_2m: 10.8, precipitation: 0, wind_speed_10m: 2.6, wind_gusts_10m: 10.4, weather_code: 1 },
};
const airQuality = { current: { time: "2026-12-19T07:00", interval: 3600, us_aqi: 109, pm2_5: 20.4 } };

const calm: WeatherReading = {
  placeId: "p1",
  time: "2026-12-19T07:30:00.000Z",
  lat: 35.68,
  lon: 139.69,
  temperatureC: 10.8,
  windKmh: 2.6,
  gustKmh: 10.4,
  precipitationMm: 0,
  weatherCode: 1,
  usAqi: 109,
  pm25: 20.4,
};

describe("weather cells (fetch once per ~11 km square)", () => {
  it("rounds coordinates to 0.1°", () => {
    expect(weatherCell(35.6895, 139.6917)).toEqual({ key: "35.7,139.7", lat: 35.7, lon: 139.7 });
    expect(weatherCell(-0.04, -0.04).key).toBe("0,0"); // no "-0"
    expect(weatherCell(-33.87, -70.66).key).toBe("-33.9,-70.7");
  });

  it("groups places that share a cell, so it's fetched once", () => {
    const groups = groupByCell([
      { id: "home", lat: 35.68, lon: 139.69 },
      { id: "office", lat: 35.71, lon: 139.66 },
      { id: "osaka", lat: 34.69, lon: 135.5 },
    ]);
    expect([...groups.keys()]).toEqual(["35.7,139.7", "34.7,135.5"]);
    expect(groups.get("35.7,139.7")!.places.map((p) => p.id)).toEqual(["home", "office"]);
  });
});

describe("readings", () => {
  it("builds a reading from the two answers, with UTC times", () => {
    expect(utcTime("2026-12-19T07:30")).toBe("2026-12-19T07:30:00.000Z");
    expect(buildReading({ id: "p1", lat: 35.68, lon: 139.69 }, forecast, airQuality)).toEqual(calm);
  });

  it("still makes a reading when air quality is missing", () => {
    const r = buildReading({ id: "p1", lat: 1, lon: 2 }, forecast, null);
    expect(r.usAqi).toBeNull();
    expect(r.pm25).toBeNull();
  });

  it("refuses a forecast that isn't the expected shape", () => {
    expect(() => buildReading({ id: "p1", lat: 1, lon: 2 }, { current: { time: "x" } }, null)).toThrow();
  });
});

describe("weatherExtremes", () => {
  it("finds nothing on a calm day", () => {
    expect(weatherExtremes(calm, "Tokyo")).toEqual([]);
  });

  it("turns each extreme into a private event for that place, one per kind per day", () => {
    const wild = { ...calm, gustKmh: 104, temperatureC: 41.2, precipitationMm: 8, usAqi: 320 };
    const events = weatherExtremes(wild, "Tokyo");
    expect(events.map((e) => [e.id, e.category, e.severity])).toEqual([
      ["open-meteo:p1:gust:2026-12-19", "weather", "extreme"],
      ["open-meteo:p1:heat:2026-12-19", "weather", "severe"],
      ["open-meteo:p1:rain:2026-12-19", "weather", "severe"],
      ["open-meteo:p1:aqi:2026-12-19", "airQuality", "extreme"],
    ]);
    expect(events[0]).toMatchObject({ title: "Wind gusts of 104 km/h at Tokyo", magnitude: 104, magnitudeUnit: "km/h", details: { placeId: "p1" } });
    for (const e of events) {
      expect(geoEventSchema.safeParse(e).success).toBe(true);
      expect(isPrivateEvent(e)).toBe(true);
    }
  });

  it("uses the limits from the contract (75 km/h, 40 °C, −20 °C, 7.5 mm, AQI 151)", () => {
    expect(DEFAULT_THRESHOLDS).toEqual({ gustKmh: 75, heatC: 40, coldC: -20, rainMmPer15Min: 7.5, usAqi: 151 });
    expect(weatherExtremes({ ...calm, gustKmh: 74.9 }, "x")).toHaveLength(0);
    expect(weatherExtremes({ ...calm, gustKmh: 75 }, "x")[0]!.severity).toBe("severe");
    expect(weatherExtremes({ ...calm, temperatureC: -20 }, "x")[0]!.id).toContain(":cold:");
    expect(weatherExtremes({ ...calm, usAqi: 150 }, "x")).toHaveLength(0);
    expect(weatherExtremes({ ...calm, usAqi: 151 }, "x")[0]!.severity).toBe("moderate");
  });

  it("can be forced with lower thresholds (for tests and demos)", () => {
    const forced = weatherExtremes(calm, "Tokyo", { ...DEFAULT_THRESHOLDS, gustKmh: 5 });
    expect(forced.map((e) => e.id)).toEqual(["open-meteo:p1:gust:2026-12-19"]);
  });

  it("grades severity like the contract table", () => {
    expect([gustSeverity(74), gustSeverity(75), gustSeverity(100)]).toEqual(["info", "severe", "extreme"]);
    expect([aqiSeverity(150), aqiSeverity(151), aqiSeverity(201), aqiSeverity(301)]).toEqual(["info", "moderate", "severe", "extreme"]);
  });
});
