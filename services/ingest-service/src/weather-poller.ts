import { DEFAULT_THRESHOLDS, buildReading, groupByCell, weatherExtremes } from "@earth-pulse/common";
import type { GeoEvent, Logger, WeatherReading, WeatherThresholds } from "@earth-pulse/common";
import type { DedupStore, HealthStore } from "./poller";

/** A place as ingest-service needs it for weather (its own copy, built from places.changes). */
export interface WeatherPlace {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

/** ingest-service's place list (Redis `ingest:places`) and when each was last polled (`ingest:weather:polled`). */
export interface WeatherPlaceStore {
  all(): Promise<WeatherPlace[]>;
  lastPolled(): Promise<Map<string, number>>;
  markPolled(placeIds: string[], at: number): Promise<void>;
}

export interface WeatherPollResult {
  due: number;
  cells: number;
  readings: number;
  extremes: number;
  failedCells: number;
}

/** Readings are only published once per place and time (a restart must not double them). */
export const READING_DEDUP_TTL_SECONDS = 2 * 24 * 60 * 60;

/**
 * Weather for every watched place:
 *   1. which places are due (never polled, or not for `cadenceMs`)
 *   2. group them into ~11 km cells, fetch forecast + air quality ONCE per cell
 *   3. publish a reading per place (weather.readings), plus any extremes as events (geo.events.raw)
 * Runs every minute on the leader, so a new place gets its first reading within a minute.
 */
export function createWeatherPoller(deps: {
  places: WeatherPlaceStore;
  fetchForecast(lat: number, lon: number): Promise<unknown>;
  fetchAirQuality(lat: number, lon: number): Promise<unknown>;
  publishReading(reading: WeatherReading): Promise<void>;
  publishEvent(event: GeoEvent): Promise<void>;
  dedup: DedupStore;
  health: HealthStore;
  logger: Logger;
  cadenceMs: number;
  thresholds?: WeatherThresholds;
  now?: () => number;
}) {
  const now = deps.now ?? (() => Date.now());
  const thresholds = deps.thresholds ?? DEFAULT_THRESHOLDS;

  async function pollDue(options: { force?: boolean } = {}): Promise<WeatherPollResult> {
    const at = now();
    const [places, polled] = await Promise.all([deps.places.all(), deps.places.lastPolled()]);
    const due = options.force ? places : places.filter((p) => at - (polled.get(p.id) ?? 0) >= deps.cadenceMs);
    const result: WeatherPollResult = { due: due.length, cells: 0, readings: 0, extremes: 0, failedCells: 0 };
    if (due.length === 0) return result;

    await deps.health.pollStarted("open-meteo", new Date(at));
    let lastError = "";
    for (const cell of groupByCell(due).values()) {
      result.cells++;
      let forecast: unknown;
      try {
        forecast = await deps.fetchForecast(cell.lat, cell.lon);
      } catch (error) {
        result.failedCells++;
        lastError = error instanceof Error ? error.message : String(error);
        deps.logger.warn({ cell, err: lastError }, "weather fetch failed");
        continue; // try this cell again next minute (it stays due)
      }
      // Air quality is a bonus: if it fails, the reading just has no AQI.
      const airQuality = await deps.fetchAirQuality(cell.lat, cell.lon).catch(() => null);

      for (const place of cell.places) {
        const reading = buildReading(place, forecast, airQuality);
        const key = `dedup:weather:${place.id}:${Date.parse(reading.time)}`;
        if (!(await deps.dedup.seen(key))) {
          await deps.publishReading(reading);
          await deps.dedup.remember(key, READING_DEDUP_TTL_SECONDS);
          result.readings++;
        }
        for (const event of weatherExtremes(reading, place.name, thresholds)) {
          await deps.publishEvent(event);
          result.extremes++;
        }
      }
      await deps.places.markPolled(
        cell.places.map((p) => p.id),
        at,
      );
    }

    if (result.failedCells === result.cells) await deps.health.pollFailed("open-meteo", new Date(at), lastError);
    else await deps.health.pollSucceeded("open-meteo", new Date(at), result.cells, result.readings + result.extremes);
    deps.logger.info(result, "weather poll done");
    return result;
  }

  return { pollDue };
}
