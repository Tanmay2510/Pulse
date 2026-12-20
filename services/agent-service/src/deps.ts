import { createHash } from "node:crypto";
import { AIR_QUALITY_URL, FORECAST_URL, airQualityQuery, airQualitySchema, forecastQuery, forecastSchema, type Redis } from "@earth-pulse/common";
import type { ToolDeps } from "./agent/tools";
import { eventsText, historyText, summarizeHistory, weatherText } from "./agent/summaries";

/**
 * The real outside world behind the agent's tools. Answers are cached in Redis, so a resumed
 * briefing (or the next briefing for the same place) doesn't fetch the same thing twice.
 */
export function realToolDeps(options: {
  redis: Redis;
  userId: string;
  eventUrl: string;
  placesUrl: string;
  internalToken: string;
  /** F11 (chat): write app links (event://, place://) in tool answers, for the model to copy. */
  appLinks?: boolean;
}): ToolDeps {
  const { redis } = options;
  const internal = { "x-internal-token": options.internalToken, "x-user-id": options.userId };

  async function cached(key: string, seconds: number, load: () => Promise<string>): Promise<string> {
    const hit = await redis.get(key);
    if (hit !== null) return hit;
    const value = await load();
    await redis.set(key, value, "EX", seconds);
    return value;
  }
  async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
    const res = await fetch(url, { headers: { "user-agent": "earth-pulse-learning-project", ...headers }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    return res.json();
  }
  const round = (n: number) => Math.round(n * 10) / 10;

  return {
    async searchEvents({ lat, lon, radiusKm, days, categories }) {
      const window = days <= 1 ? "24h" : days <= 7 ? "7d" : "30d";
      const q = new URLSearchParams({ lat: String(lat), lon: String(lon), radiusKm: String(radiusKm), window, limit: "20", ...(categories?.length ? { categories: categories.join(",") } : {}) });
      const body = (await getJson(`${options.eventUrl}/events/near?${q}`, internal)) as {
        events: Array<{ id: string; title: string; time: string; distanceKm: number; url?: string; severity: string }>;
      };
      return eventsText(body.events, 8, options.appLinks);
    },

    async getEvent(id) {
      const body = (await getJson(`${options.eventUrl}/events/${encodeURIComponent(id)}`, internal)) as {
        event: { id: string; title: string; time: string; severity: string; magnitude?: number; magnitudeUnit?: string; url?: string; details: Record<string, unknown>; location: { coordinates: [number, number] } };
      };
      const e = body.event;
      const extra = ["depthKm", "tsunami", "felt", "alert", "reviewStatus"]
        .filter((k) => e.details[k] !== undefined && e.details[k] !== null)
        .map((k) => `${k}: ${String(e.details[k])}`)
        .join(", ");
      const [lon, lat] = e.location.coordinates;
      const name = options.appLinks ? `[${e.title.replace(/[[\]]/g, "")}](event://${e.id})` : e.title;
      const where = options.appLinks ? `, map: geo://${lat.toFixed(2)},${lon.toFixed(2)}` : "";
      return `${name} at ${e.time} (${e.severity}${where})${e.url ? ` ${e.url}` : ""}${extra ? `\n${extra}` : ""}`;
    },

    async historicalQuakes({ lat, lon, radiusKm, years, minMagnitude }) {
      const query = { lat: round(lat), lon: round(lon), radiusKm, years, minMagnitude };
      const key = `cache:fdsn:${createHash("sha1").update(JSON.stringify(query)).digest("hex")}`;
      return cached(key, 24 * 60 * 60, async () => {
        const start = new Date(Date.now() - years * 365.25 * 24 * 3600_000).toISOString().slice(0, 10);
        const q = new URLSearchParams({
          format: "geojson",
          starttime: start,
          latitude: String(query.lat),
          longitude: String(query.lon),
          maxradiuskm: String(radiusKm),
          minmagnitude: String(minMagnitude),
          orderby: "magnitude",
          limit: "2000",
        });
        const body = await getJson(`https://earthquake.usgs.gov/fdsnws/event/1/query?${q}`);
        return historyText(summarizeHistory(body, { years, radiusKm, minMagnitude }));
      });
    },

    async getWeather({ lat, lon }) {
      return cached(`cache:weather:${round(lat)}:${round(lon)}`, 15 * 60, async () => {
        const c = forecastSchema.parse(await getJson(`${FORECAST_URL}?${forecastQuery(round(lat), round(lon))}`)).current;
        return weatherText({ temperatureC: c.temperature_2m, windKmh: c.wind_speed_10m, gustKmh: c.wind_gusts_10m, precipitationMm: c.precipitation });
      });
    },

    async getAirQuality({ lat, lon }) {
      return cached(`cache:aq:${round(lat)}:${round(lon)}`, 15 * 60, async () => {
        const c = airQualitySchema.parse(await getJson(`${AIR_QUALITY_URL}?${airQualityQuery(round(lat), round(lon))}`)).current;
        return weatherText({ usAqi: c.us_aqi, pm25: c.pm2_5 });
      });
    },

    async getUserPlaces() {
      const body = (await getJson(`${options.placesUrl}/internal/places?userId=${encodeURIComponent(options.userId)}`, internal)) as {
        places: Array<{ id: string; name: string; lat: number; lon: number; radiusKm: number }>;
      };
      const name = (p: { id: string; name: string }) => (options.appLinks ? `[${p.name.replace(/[[\]]/g, "")}](place://${p.id})` : p.name);
      return body.places.map((p) => `- ${name(p)} (${p.lat}, ${p.lon}), watching ${p.radiusKm} km`).join("\n") || "No places.";
    },

    // F10: only ever called after a human clicked Approve. places-service saves the place and
    // announces it on `places.changes` as usual (so alerts and weather pick it up within seconds).
    async addWatchedPlace(input, requestId) {
      const res = await fetch(`${options.placesUrl}/internal/places`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-token": options.internalToken },
        body: JSON.stringify({ userId: options.userId, requestId, name: input.name, label: "other", lat: input.lat, lon: input.lon, radiusKm: input.radius_km }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => ({}))) as { place?: { id: string; name: string }; error?: { message?: string } };
      if (!res.ok || !body.place) throw new Error(body.error?.message ?? `places-service answered HTTP ${res.status}`);
      return { id: body.place.id, name: body.place.name };
    },
  };
}
