# Data sources

Earth Pulse uses only **free, public data feeds with no API keys**. Every endpoint below was checked live from this machine on **2026-12-18**.

> Be a good neighbour: never poll faster than the cadence listed, cache anything requested on demand, and keep the attribution visible in the UI footer and README.

## Summary

| Source | What it gives us | Cadence | Key? | License / credit | Used in |
|---|---|---|---|---|---|
| USGS real-time feed | Earthquakes worldwide, updated every minute | poll 60 s | No | Public domain (credit USGS) | F2 |
| USGS FDSN event query | Historical earthquakes by place and time | on demand, cached 24 h | No | Public domain | F4, F9 |
| NASA EONET v3 | Wildfires, storms, volcanoes, floods, ice, dust… | poll 10 min | No | NASA open data (credit NASA EONET) | F5 |
| Open-Meteo forecast | Current weather | per place every 30 min; agent cache 15 min | No | CC BY 4.0, non-commercial free tier | F8, F9 |
| Open-Meteo air quality | US AQI, PM2.5 | per place every 30 min; agent cache 15 min | No | CC BY 4.0 | F8, F9 |
| Open-Meteo geocoding | Place name → coordinates | on demand, cached 24 h | No | CC BY 4.0 (uses GeoNames) | F6 |
| NASA Blue Marble textures | Globe imagery | static files | No | Public domain (NASA), shipped in the `three-globe` package | F3 |

**Excluded:** GDACS (Global Disaster Alert and Coordination System). Both its RSS and JSON API timed out from this machine on 2026-12-18.

---

## USGS real-time earthquake feed (F2)

- **URL:** `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_hour.geojson`
  - When a copy becomes leader, backfill once with `.../summary/all_week.geojson` (~1,950 quakes, 1.4 MB, checked 2026-12-19).
- **Format:** GeoJSON `FeatureCollection`. Useful fields:
  - `metadata.count` and `metadata.generated`
  - per feature: `id` (e.g. `aka2026yyxvvc`), `properties.mag`, `magType`, `place`, `time` (epoch ms), `updated` (epoch ms), `url`, `tsunami`, `felt`, `alert` (PAGER level), `sig`, `status` (`automatic`/`reviewed`)
  - `geometry.coordinates = [lon, lat, depthKm]`
- **Seen on 2026-12-18:** 8 quakes in the past hour, 39 of M2.5+ in the past day.
- **Normalization → GeoEvent:**
  - `id = "usgs:" + feature.id`, `category = "earthquakes"`, `title = properties.title`
  - `time` and `sourceUpdatedAt` from `time` / `updated`
  - `location = {lon, lat}`, with **depth moved to `details.depthKm`**. MongoDB's geo index needs plain `[lon, lat]`.
  - `magnitude = mag`, `magnitudeUnit = magType`, `severity` from magnitude ([severity table](API_CONTRACTS.md#44-severity-rules-shared-pure-functions-in-packagescommon))
  - `status = "open"`, `url = properties.url`
- **Revisions:** USGS often revises magnitude and location after first publishing (`updated` changes). The dedup key includes `updated`, so revisions flow through and are recorded in `revisions`.
- **Skipped:** features whose `properties.type` isn't `"earthquake"` (quarry blasts, explosions, ice quakes…) and malformed features. They're counted as `skipped` in the poll log. On 2026-12-18 the first day's backfill had 175 features: 171 earthquakes stored and 4 skipped.
- **Implemented in** [`services/ingest-service/src/usgs.ts`](../services/ingest-service/src/usgs.ts) (normalizer, tested against [a sample feed](../services/ingest-service/test/fixtures/usgs-feed.json)).
- **Credit:** "Earthquake data: U.S. Geological Survey".

## USGS FDSN event query (F4 replays, F9 agent history tool)

- **URL:** `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=…&endtime=…&latitude=…&longitude=…&maxradiuskm=…&minmagnitude=…&orderby=time-asc&limit=…`
- Same GeoJSON shape as the real-time feed.
- **Checked:** querying 2024-01-01 to 2024-01-03 within 200 km of 37.5°N 137.2°E returned the **2024 Noto Peninsula, Japan M7.5** earthquake.
- **Replay scenarios (F4):**
  - `noto-2024`: 37.5, 137.2, 200 km, 2024-01-01T07:00Z → 2024-01-03, M ≥ 3.5
  - `turkey-2023`: 37.2, 37.0, 300 km, 2023-02-06 → 2023-02-08, M ≥ 4.0
- **Agent tool (F9):** the agent asks for N years around a place. The response is **summarized** before it goes to the agent (counts by magnitude band, the 5 largest, per-decade counts), to keep it small, and cached 24 h.
- Keep queries narrow (region + time + minimum magnitude). Very large result sets are slow and unkind to the service.

## NASA EONET v3 (F5)

- **URL:** `https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30`
- **Categories** (from `/api/v3/categories`): `drought`, `dustHaze`, `earthquakes`, `floods`, `landslides`, `manmade`, `seaLakeIce`, `severeStorms`, `snow`, `tempExtremes`, `volcanoes`, `waterColor`, `wildfires`.
  - Earthquakes come from USGS instead, so EONET `earthquakes` are skipped to avoid duplicates.
- **Format:** `events[]`, each with `id` (e.g. `EONET_27088`), `title`, `closed` (null if open), `categories[]`, `sources[]` (with URLs), and `geometry[]`.
  - Each geometry has `date`, `type` (`Point` or `Polygon`), `coordinates`, and optionally `magnitudeValue` / `magnitudeUnit` (e.g. 50 kts).
- **Seen on 2026-12-18:** "Tropical Cyclone Yani" (severeStorms) with a growing list of Points and wind 35 → 50 kts.
- **Normalization → GeoEvent:**
  - `id = "eonet:" + id`, `category = categories[0].id`
  - The **latest geometry** gives `location`, `time` (first geometry date), `sourceUpdatedAt` (latest date) and `magnitude` / `magnitudeUnit`
  - A **series of Points** → `track` (oldest → newest)
  - A **Polygon** → `location` = polygon centroid, and the polygon is kept in `details.polygon`
  - `url` = first source URL, falling back to the EONET event link
  - Events missing from the open list on the next poll → published once with `status: "closed"`
- **Dedup key:** `dedup:eonet:{id}:{geometryCount}:{lastDate}`.
- **Credit:** "Natural events: NASA EONET".
- **As built (F5, 2026-12-19):**
  - `days=30` means "open events with an observation in the last 30 days". So an event can drop out of the list because NASA closed it **or** because it went quiet for 30 days; either way we publish it once as `closed`. If it comes back, it's published as open again.
  - If NASA ever returns an empty list, nothing is closed that time (more likely a hiccup than everything ending at once).
  - Seen on 2026-12-19: 37 open events: 20 wildfires (sizes in acres), 11 icebergs (`seaLakeIce`, in NM²), 4 volcanoes (no size), 2 storms (wind in kts, e.g. Tropical Cyclone Yani with 21 positions). All were Points; Polygon handling is covered by tests.

## Open-Meteo forecast, air quality and geocoding (F6, F8, F9)

- **Forecast:** `https://api.open-meteo.com/v1/forecast?latitude=…&longitude=…&current=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,weather_code`
  - `current` holds values for the latest 15-minute interval (`interval: 900`).
  - Example (Tokyo, 2026-12-18): 12.3 °C, wind 5.4 km/h, precipitation 0.00 mm.
- **Air quality:** `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=…&longitude=…&current=us_aqi,pm2_5`
  - Example (Tokyo, 2026-12-18): US AQI 164, PM2.5 46.2 µg/m³.
- **Geocoding:** `https://geocoding-api.open-meteo.com/v1/search?name=…&count=5`
  - Returns `name`, `latitude`, `longitude`, `country`, `country_code`, `admin1`, `population`, `timezone`.
- **Usage limits:** free for non-commercial use, about 10,000 calls a day. We stay far below that by:
  - rounding coordinates to 0.1° and de-duplicating places
  - polling every 30 min
  - caching agent lookups for 15 min and geocoding for 24 h
- **Credit (required):** "Weather data by Open-Meteo.com" (CC BY 4.0). Shown on My Places.
- **As built (F8, 2026-12-19):** we ask for `timezone=GMT`, so `current.time` is UTC without a "Z" (e.g. `2026-12-19T07:30`). Forecast `current` is a 15-minute value, air quality an hourly one. Places are grouped into 0.1° cells and each cell is fetched once (2 calls) per 30 minutes; if air quality fails, the reading just has no AQI. Seen on 2026-12-19 for Tokyo: 10.8 °C, gusts 10.4 km/h, US AQI 109.

## Globe textures (F3)

- Earth day (Blue Marble), night lights, topology/bump and night-sky images are the example textures shipped with the **`three-globe`** npm package (MIT; the NASA imagery is public domain).
- In F3 they're copied from `node_modules` into `apps/web/public/textures/` by `npm run textures -w @earth-pulse/web` ([script](../apps/web/scripts/copy-textures.mjs)). Files: `earth-blue-marble.jpg` (4096 px, desktops), `earth-day.jpg` (1600 px, phones / low-power), `earth-night.jpg`, `earth-topology.png` (relief), `night-sky.png` (stars). On low-power devices the night image is shrunk to 2048 px in the browser.
- If the installed package doesn't include them, stop and ask the user before downloading any image from elsewhere.

## Polling and failure behaviour

- Every poller records `lastPollAt`, `lastOkAt`, `lastError`, `lastCount` and `emittedTotal` in Redis `source:{name}`. These appear on the Stats page (F12) and at `GET /api/sources`.
- A source counts as **healthy** if `lastOkAt` is within 3× its cadence.
- On errors: exponential backoff (up to 5 min), log the error, keep the last good data, and never crash the service.
- Every fetch uses a timeout (15 s) and validates the response with zod before normalizing. A bad record is skipped and logged, not fatal.
