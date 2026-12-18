# F5: NASA natural events

> **In one sentence:** the globe now shows more than earthquakes: live wildfires, storms (with their paths), volcanoes and icebergs tracked by NASA, which you can switch on and off with filter chips.
> **Time to read:** ~12 min · **New words:** EONET, GeoJSON shapes, centroid, track, event lifecycle, migration, stacking context, toggle button (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

Earthquakes are only one kind of danger. NASA runs a free service called **EONET** that lists natural events happening right now. When we built F5 that was 20 wildfires, 2 tropical cyclones, 4 erupting volcanoes and 11 giant icebergs.

Now ingest-service asks EONET every 10 minutes, and the globe shows each event as a **coloured icon**: a flame for fires, a tornado for storms, a mountain for volcanoes, a snowflake for ice. Storms also get their **path**, a line through every position NASA recorded, which grows as new positions arrive.

**Why it matters for later:** F6 (My Places) and F7 (Alerts) will warn you when *any* of these happens near a place you care about, not just quakes. F9's AI briefings will explain them.

## 2. The ideas behind it (analogy first)

### A second data source, one common shape

- 🧠 **Analogy:** two suppliers deliver to the same shop. One sends boxes, the other sends crates. At the back door, a worker unpacks both onto the **same kind of shelf**, so the shop floor doesn't care where things came from.
- ⚙️ **The real thing:** USGS and EONET describe events very differently. A **normalizer** turns each EONET event into our standard **GeoEvent**, the same shape as quakes.
- 🌍 **In Earth Pulse:** [`normalizeEonetEvent`](../../packages/common/src/sources/eonet.ts). Because the output is a GeoEvent, event-service, Redis, the API and the live updates all worked with **almost no changes**.

### Points, paths and areas (GeoJSON shapes)

EONET sends a list of **geometries** (shapes with a date) for each event:

| Shape | Looks like | What we do |
|---|---|---|
| **Point** | one spot `[lon, lat]` | the newest one becomes the event's location |
| a **series of Points** | a storm's position every 6 hours | they become a **track** (a GeoJSON **LineString**: a path) |
| **Polygon** | an area, e.g. a flooded region | its **centroid** (middle point) becomes the location, and the polygon is kept in `details.polygon` |

- 🧠 **Centroid analogy:** cut the shape out of cardboard; the centroid is where it would balance on your fingertip.
- ⚙️ We compute it with the "shoelace formula", in [`centroid()`](../../packages/common/src/sources/eonet.ts). Treating a small area as flat is fine for fires and floods.

### Open → closed (event lifecycle)

- 🧠 **Analogy:** a hospital whiteboard of current patients. When someone is discharged, their name is wiped off. If you only ever *add* names, you'd never know who left.
- ⚙️ **The real thing:** EONET only gives us the **open** list. To notice that something ended, ingest-service keeps a memory of what was open last time (Redis hash `eonet:open`). Anything that was there before but isn't now is published **once** with `status: "closed"`.
- 🌍 **In Earth Pulse:** [`eonet-poller.ts`](../../services/ingest-service/src/eonet-poller.ts). event-service then removes it from the "active" Redis set, and the browser drops it from the globe the moment the live update arrives.
- 🛡️ **Safety rule:** if NASA ever answers with an *empty* list, we close nothing. That's more likely a hiccup than every fire on Earth going out at once.

### Ongoing events don't fit a "last 24 hours" filter

A wildfire can start 3 weeks ago and still be burning today. If the "24h" button hid it, you'd miss the most important fires! So:

- Quakes are filtered by **when they happened** (1h / 24h / 7d).
- Natural events are shown **while open**, meaning updated in the last 30 days. The website asks for them with `GET /api/events?window=30d&by=updated&status=open`.
- In Redis, each active event now has an **"active until"** time: a quake 7 days after it happened, a natural event 30 days after its latest update. We renamed the Redis key to `until:events:active` and wrote a one-time **migration** that moved the old entries over when event-service started.

### Filter chips

- 🧠 **Analogy:** light switches, one per kind of event. Each stays on or off.
- ⚙️ **The real thing:** **toggle buttons** with `aria-pressed="true|false"`, so screen readers announce "pressed" too. Your choice is saved in the browser (`localStorage`), so it's remembered next time.
- 🌍 **In Earth Pulse:** `CategoryChips` in [`Controls.tsx`](../../apps/web/src/earth/Controls.tsx). Each chip shows a count, and a switched-off chip turns dashed and struck-through.

### Colour *and* shape

Every kind has a colour **and** an icon ([`categories.tsx`](../../apps/web/src/earth/categories.tsx)), so people who can't tell colours apart can still tell a flame from a snowflake.

## 3. How the data flows

```
NASA EONET (every 10 min)
      │  open events of the last 30 days
      ▼
ingest-service ── normalize → GeoEvent ── dedup (new observation?) ──► Kafka geo.events.raw
      │                                                                     │
      └── remembers open ids (eonet:open); missing ones → "closed" ─────────┘
                                                                            ▼
                         event-service ── MongoDB (track = LineString) + Redis active set
                                                                            │ event:upserted
                                                                            ▼
                     browser: icon marker + storm path; closed → removed; chips filter
```

1. ingest-service fetches the open list and normalizes each event.
2. **Dedup:** the key includes the number of observations and the latest date (`dedup:eonet:{id}:{count}:{date}`), so a storm is re-sent exactly when NASA adds a position.
3. Events missing from the list since last time are sent once as `closed`.
4. event-service stores them. A closing keeps the same date but a new status, so we taught `planUpsert` that "same version, different status" is a real change.
5. The browser merges each live update: the path grows, the marker moves, a closed event disappears.

## 4. The files we touched

| File | What it does |
|---|---|
| [`packages/common/src/sources/eonet.ts`](../../packages/common/src/sources/eonet.ts) | EONET → GeoEvent: tracks, centroids, sizes, dedup key |
| [`packages/common/src/events/severity.ts`](../../packages/common/src/events/severity.ts) | `naturalEventSeverity`: storms by wind (kts), fixed levels for others |
| [`services/ingest-service/src/eonet-poller.ts`](../../services/ingest-service/src/eonet-poller.ts) | One poll: publish new/changed, detect closings, the empty-list guard |
| [`services/ingest-service/src/index.ts`](../../services/ingest-service/src/index.ts) | The 10-minute loop (only on the leader) |
| [`services/event-service/src/logic.ts`](../../services/event-service/src/logic.ts) | `activeUntil`, status-change rule, the `by=updated` filter |
| [`services/event-service/src/views.ts`](../../services/event-service/src/views.ts) | `until:events:active` and the one-time migration |
| [`apps/web/src/earth/categories.tsx`](../../apps/web/src/earth/categories.tsx) | Colour + icon + label per kind, the row badge |
| [`apps/web/src/earth/EarthGlobe.tsx`](../../apps/web/src/earth/EarthGlobe.tsx) | Icon markers, storm paths, `isolation: isolate` |
| [`apps/web/src/earth/useQuakes.ts`](../../apps/web/src/earth/useQuakes.ts) | Loads quakes and natural events, merges live updates into the right list |
| `apps/web/src/earth/data.ts`, `Controls.tsx`, `EventDetails.tsx`, `EventList.tsx`, `Ticker.tsx` | Filtering, chips, natural-event details, list rows |
| [`packages/common/test/eonet.test.ts`](../../packages/common/test/eonet.test.ts), [`services/ingest-service/test/eonet-poller.test.ts`](../../services/ingest-service/test/eonet-poller.test.ts) | 31 new tests |

How a storm's positions become its path:

```ts
const points = geometries.filter((g) => g.type === "Point");
const track = points.length >= 2 ? points.map((g) => [g.coordinates[0], g.coordinates[1]]) : undefined;
```

"Take every Point (already sorted oldest → newest). If there are at least two, the list of `[lon, lat]` pairs *is* the path."

## 5. Try it yourself

With `npm run dev` running:

1. Is NASA's feed healthy?
   ```powershell
   (Invoke-RestMethod http://localhost:5180/api/sources).sources | Format-Table name, healthy, lastCount, lastOkAt
   ```
   You should see `eonet` with `healthy = True` and about 30–40 events.
2. Open http://localhost:5180. Find the flame, tornado, mountain and snowflake icons on the globe, and hover one to see its name.
3. Click a storm (in the list, it says "· Storms"). The details show wind in knots, when it started, its latest update and "Path: N positions", and the globe draws its path. Click **JTWC** (or whichever source it names) to compare with the official tracker.
4. Click the **Sea & lake ice** chip to switch icebergs off. They vanish from the globe and the list, and the count changes. Reload the page: it remembers. Click it again to switch them back on.
5. See the raw data NASA sends, for comparison:
   ```powershell
   (Invoke-RestMethod "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30").events | Select-Object -First 5 id, title
   ```
6. Peek at the "who's open" memory in Redis:
   ```powershell
   docker exec ep-redis redis-cli hkeys eonet:open
   ```

## 6. What can go wrong (and how you'd notice)

- **NASA is slow or down.** `/api/sources` shows `eonet` with a `lastError` and, after 30 minutes, `healthy: false`. The globe keeps showing the last known events. ingest-service retries after 1, 2, 4… minutes.
- **An event "closes" but NASA didn't close it.** EONET's list only includes events seen in the last 30 days, so one that goes quiet for 30 days also drops out, and we mark it closed. If it gets a new observation later, it comes back as open automatically.
- **Markers drawing over panels.** We hit this one: the marker library gives every marker its own `z-index`, and on tablets they covered the slide-over list. The globe is now its own **stacking context** (`isolation: isolate`). If you ever see icons on top of a panel, check that class first.

## 7. Check yourself

1. Why does a storm get published again even though its id hasn't changed?
2. EONET only lists *open* events. How do we find out that one has closed?
3. Why don't natural events follow the 1h / 24h / 7d buttons?
4. A flood arrives as a Polygon. Where do we put its marker?
5. Why did event-service need a change to accept a "closed" message that has the same date as the version it already stored?

<details><summary>Answers</summary>

1. The dedup key includes the number of observations and the latest date. A new position changes both, so it's a new version and gets published (with the longer track).
2. ingest-service remembers which events were open last time (`eonet:open`). If one is missing from the new list, it publishes it once with `status: "closed"`.
3. They're ongoing: a fire that started 3 weeks ago may still be burning now. So they show while open (updated in the last 30 days) instead of by start time.
4. At the polygon's centroid, its balance point. The polygon itself is kept in `details.polygon`.
5. `planUpsert` used to treat "same date" as "nothing new" (just a touch). We taught it that a different **status** with the same date is a real change, so the closing is saved and pushed to browsers.
</details>

## 8. Words to know

[EONET](../GLOSSARY.md#e) · [GeoJSON](../GLOSSARY.md#g) · [Centroid](../GLOSSARY.md#c) · [Track](../GLOSSARY.md#t) · [Event lifecycle](../GLOSSARY.md#e) · [Dedup](../GLOSSARY.md#d) · [Migration](../GLOSSARY.md#m) · [Stacking context](../GLOSSARY.md#s) · [Toggle button](../GLOSSARY.md#t)
