# F8: Weather and air quality

> **In one sentence:** each of your places now shows its live weather and air quality with 48-hour charts, and you get an alert when the wind, heat, cold, rain or air turns extreme.
> **Time to read:** ~12 min · **New words:** time-series collection, sparkline, US AQI, threshold, private event, WMO weather code (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

Quakes and wildfires are rare. Bad weather and dirty air are not. F8 gives every place a live "weather station":

- **On the place card:** "10.4 °C · Partly cloudy · gusts 10 km/h · **AQI 109 Unhealthy for sensitive groups**", plus three tiny charts of the last 48 hours.
- **Alerts on extremes:** gusts of 75 km/h or more, 40 °C or more, −20 °C or less, heavy rain, or US AQI 151 or more.

The clever part: we didn't build a new alert system. **Extreme weather becomes a normal event**, and F7's pipeline does the rest.

## 2. The ideas behind it (analogy first)

### A service reading another service's topic

- 🧠 **Analogy:** the weather person doesn't phone head office for the address list. They subscribe to the same "address changes" newsletter as the lookout.
- ⚙️ **The real thing:** ingest-service keeps **its own copy** of the places (Redis `ingest:places`), built from the compacted `places.changes` topic with its own consumer group (`ingest-weather-places`). Add a place and it appears there within a second. Delete it and the tombstone removes it, so its weather polling stops.

### Polling politely: cells and "due" places

- Open-Meteo is free (no key), so we're polite. Places are rounded to **0.1° cells** (about 11 km), and each cell is fetched once: two places in the same city cost one fetch.
- Every minute, the leader asks "which places are **due**?", meaning never fetched, or not for 30 minutes. A new place gets weather within a minute, and no place is fetched more than every 30 minutes.

### Time-series collection

- 🧠 **Analogy:** a weather diary. One page per place per day, each page full of timed lines ("07:30 10.4 °C…"). Finding "Tokyo, last 48 hours" means flipping to Tokyo's last two pages.
- ⚙️ **The real thing:** MongoDB has a special **time-series collection** for exactly this. We tell it the time field (`time`) and what the readings are about (`placeId`), and it groups the readings into buckets. That makes them small on disk and quick to query. It also deletes readings older than 30 days by itself.
- 🌍 **In Earth Pulse:** [`services/event-service/src/weather.ts`](../../services/event-service/src/weather.ts). The consumer group `weather-store` writes every reading from the `weather.readings` topic.

### Extremes become normal events (reusing a pipeline)

- 🧠 **Analogy:** instead of hiring a second messenger, you write "strong wind!" on the usual form and drop it in the usual post box.
- ⚙️ **The real thing:** [`weatherExtremes`](../../packages/common/src/sources/openmeteo.ts) turns a bad reading into a GeoEvent (category `weather` or `airQuality`, with `details.placeId`) and puts it on `geo.events.raw`. event-service stores it, and alert-service alerts. The only new rule: a weather event only alerts **its own** place, never a neighbour's.
- One event per place, kind and day (`open-meteo:{placeId}:gust:2026-12-19`), so you get at most one gust alert a day, not one every 30 minutes.

### Private events

There's a catch. A weather event says *"strong wind at Tokyo (35.68, 139.69)"*. Shown publicly, it would reveal **where your place is**! So these events are **private**:
- They're kept out of the public event list, nearby search, the globe and the live broadcast.
- Only the place's owner can open one. event-service checks by asking places-service which places you own; it never reads places-service's database.

### Sparklines

- A **sparkline** is a tiny chart that just shows the shape: warming up, getting gusty, air improving. We use **Recharts** (a React chart library). Hover or tap to see the exact value and time.
- For people who can't see the chart, each one is also described in words: "Temperature over the last 48 hours: from 6 to 14 °C, now 10.4 °C".

## 3. How the data flows

```
places.changes ──► ingest-service (own copy: ingest:places)
                        │ every minute: which places are due? → group by 0.1° cell
                        ▼
                   Open-Meteo (forecast + air quality, once per cell)
                        │
       ┌────────────────┴───────────────────┐
       ▼                                    ▼ only if extreme
 weather.readings                     geo.events.raw (private weather event)
       │                                    │
 event-service (weather-store)        event-service (stored, not broadcast)
 → time-series weather_readings       alert-service → alert for THAT place only
       │
 GET /api/weather/:placeId (owner only) ──► place card: chip + sparklines
```

## 4. The files we touched

| File | What it does |
|---|---|
| [`packages/common/src/sources/openmeteo.ts`](../../packages/common/src/sources/openmeteo.ts) | Cells, building readings, extreme thresholds → events |
| [`services/ingest-service/src/weather-poller.ts`](../../services/ingest-service/src/weather-poller.ts) | Due places → one fetch per cell → readings + extremes |
| [`services/ingest-service/src/index.ts`](../../services/ingest-service/src/index.ts) | Its own places copy, the 1-minute loop, the test "poll now" route |
| [`services/event-service/src/weather.ts`](../../services/event-service/src/weather.ts) | The time-series collection |
| [`services/event-service/src/index.ts`](../../services/event-service/src/index.ts) | Storing readings, `/weather/:placeId`, keeping weather events private |
| [`apps/web/src/places/weather.ts`](../../apps/web/src/places/weather.ts), [`WeatherCharts.tsx`](../../apps/web/src/places/WeatherCharts.tsx) | AQI bands, weather words, the sparklines |
| [`apps/web/src/places/PlaceCard.tsx`](../../apps/web/src/places/PlaceCard.tsx) | Current conditions on each card |

The time-series part is just two options on the schema ([weather.ts](../../services/event-service/src/weather.ts)):

```ts
timeseries: { timeField: "time", metaField: "placeId", granularity: "minutes" },
expireAfterSeconds: 30 * DAYS,
```

"Readings are ordered by `time`, grouped by `placeId`, roughly minutes apart; throw away anything older than 30 days."

## 5. Try it yourself

With `npm run dev` running and logged in:

1. Add a place (say, your city) on **My Places**. Within about a minute, its card shows the temperature and an AQI chip. The charts fill in over the next hours.
2. Check the data source is healthy:
   ```powershell
   (Invoke-RestMethod http://localhost:5180/api/sources).sources | Format-Table name, healthy, lastCount
   ```
3. Look at the raw readings in MongoDB:
   ```powershell
   docker exec ep-mongo mongosh ep_events --quiet --eval "db.weather_readings.find().sort({time:-1}).limit(3)"
   ```
4. See the messages on Kafka: Kafka UI (http://localhost:8080) → Topics → `weather.readings` → Messages.
5. **Force an extreme (demo only):** add this line to your `.env`, restart `npm run dev`, wait for a poll, and a gust alert pops up. **Remove the line afterwards!**
   ```
   WEATHER_THRESHOLDS={"gustKmh":1}
   ```
6. Delete the place and check its weather stops:
   ```powershell
   docker exec ep-redis redis-cli hlen ingest:places
   ```

## 6. What can go wrong (and how you'd notice)

- **No weather on a card.** Open-Meteo might be down. `/api/sources` shows `open-meteo` with a `lastError`, the card says "Weather isn't available", and the place stays due, so it's retried every minute.
- **No AQI.** The air-quality service sometimes has no data for remote places. The reading is still saved, with AQI empty, and the chip and chart just leave it out.
- **Leaking where people live.** If weather events were treated like quakes, anyone could list them and learn users' place coordinates. That's why they're private, and there's a test that public filters always exclude them.

## 7. Check yourself

1. Two of your places are in the same city. How many weather fetches does that cost?
2. Why does MongoDB have a special collection type for readings like these?
3. How does a strong gust become an alert, without new alert code?
4. Why must weather events be private, unlike earthquakes?
5. You delete a place. What stops its weather from being fetched?

<details><summary>Answers</summary>

1. One (forecast plus air quality, so 2 calls): both places round to the same 0.1° cell.
2. Time-series collections group readings of the same thing by time. They're compact, "the last 48 h of place X" is fast, and old data expires automatically.
3. The poller turns the extreme reading into a normal GeoEvent on `geo.events.raw`. event-service stores it and alert-service matches it, with a rule that weather only alerts its own place.
4. A weather event is tied to one person's place and its exact coordinates. Showing it publicly would reveal where they live or travel.
5. places-service publishes a tombstone on `places.changes`. ingest-service's own consumer removes the place from `ingest:places`, so it's never "due" again.
</details>

## 8. Words to know

[Time-series collection](../GLOSSARY.md#t) · [Sparkline](../GLOSSARY.md#s) · [US AQI](../GLOSSARY.md#u) · [Threshold](../GLOSSARY.md#t) · [Private event](../GLOSSARY.md#p) · [WMO weather code](../GLOSSARY.md#w) · [Compacted topic](../GLOSSARY.md#c) · [Tombstone](../GLOSSARY.md#t)
