# F2: The live earthquake pipeline 🌋

> **In one sentence:** every minute Earth Pulse fetches the world's latest earthquakes from the USGS, passes them through Kafka, files them in MongoDB with fast copies in Redis, and serves them through `/api/events`, pushing each new quake to browsers the moment it's stored.
> **Time to read:** ~20 min · **New words:** polling, backfill, normalization, dedup, at-least-once, leader election, Lua script, partition key, consumer lag, upsert, revision, stale update, GeoJSON, 2dsphere index, aggregation pipeline, query plan, GEO set, sorted set (all in the [glossary](../GLOSSARY.md))

---

## 1. What we built and why

Earth Pulse now has **real data**. Two new services were added:

- **ingest-service** (port 4002), *the shopper*: goes to the USGS every minute and brings back new or changed earthquakes.
- **event-service** (port 4004), *the librarian*: files every quake, remembers how it changed over time, keeps quick-lookup copies, and answers questions like "what happened near Tokyo this week?".

Between them sits **Kafka**, the conveyor belt `geo.events.raw`. Neither service calls the other: the shopper puts quakes on the belt, and the librarian picks them up. That's what lets us add more readers later, like the alert-service in F7, without changing the shopper at all.

When we first started it, ~25 seconds later the database held **171 real earthquakes** from the last 24 hours. The biggest was an actual **M7.1 east of Hokkaido, Japan**, with its depth (80 km), tsunami flag and USGS "yellow" alert level.

---

## 2. The ideas behind it

### 🛒 Polling, backfill and backoff

- 🧠 **Analogy:** checking your mailbox. Every minute you walk to the box (*polling*). On your first day back from holiday you collect the whole pile, not just today's letters (*backfill*). If the box is jammed, you don't hammer on it; you wait a bit longer before each try (*backoff*).
- ⚙️ **The real thing** ([`index.ts`](../../services/ingest-service/src/index.ts)):
  - ingest asks USGS for `all_hour.geojson` every 60 s.
  - When it starts, it fetches `all_day.geojson` once.
  - If USGS fails, it waits 2 min, then 4, then at most 5 before trying again.
  - Each request gives up after 15 s.

### 🔤 Normalization: one language for every source

- 🧠 **Analogy:** a translator who turns letters in many languages into one standard form, so the office only needs to read one language.
- ⚙️ **The real thing:** [`usgs.ts`](../../services/ingest-service/src/usgs.ts) turns each USGS "feature" into our **GeoEvent** (the same shape NASA data will use in F5). Along the way it:
  - checks every field with zod, and skips broken entries instead of crashing;
  - skips things that aren't earthquakes, like *quarry blasts* (4 skipped on day one);
  - **moves depth out of the location**. USGS writes `[lon, lat, depth]`, but MongoDB's map index wants just `[lon, lat]`, so depth goes to `details.depthKm`;
  - works out the **severity** from the magnitude ([`severity.ts`](../../packages/common/src/events/severity.ts)): M7.1 → "extreme".

### 🧾 Dedup by version, and "at least once"

- 🧠 **Analogy:** a sticky note on the fridge saying "already posted: quake X, version 10:05".
- ⚙️ **The real thing:**
  - For each quake, ingest builds a key like `dedup:usgs:us7000u727:1797581182818` (quake id + the time USGS last updated it). If the key is already in Redis, the quake is unchanged and is skipped.
  - When USGS *revises* a quake (say M4.1 → M4.3), its update time changes, so it gets a new key and is published again.
  - **Order matters:** we publish **first**, then write the sticky note ([`poller.ts`](../../services/ingest-service/src/poller.ts)). If we crash in between, the worst case is a duplicate, which downstream handles fine. The reverse order could *lose* a quake. This is called **at-least-once** delivery.

### 👑 Leader election: only one shopper

- 🧠 **Analogy:** one van key hangs on a hook. Whoever holds the key does the shopping. They must touch base every 30 s, or the key goes back on the hook automatically after 90 s.
- ⚙️ **The real thing** ([`leader.ts`](../../services/ingest-service/src/leader.ts)):
  - Redis key `lock:ingest:leader`, taken with `SET … NX PX 90000` ("only if nobody has it, expiring in 90 s").
  - The leader renews it every 30 s using a tiny **Lua script** that runs inside Redis in one step: "if I still own it, extend it".
  - Run two copies and only one polls; the other logs **"standing by"**.
- 🌍 **Seen for real:** after an abrupt restart, the new copy waited until the old lock expired, then took over and caught up:

  ```
  8:31:39  standing by: another instance is the leader
  8:33:09  became the leader: polling feeds          ← exactly 90 s later
  8:33:10  usgs poll done {"feed":"all_day","published":2,"unchanged":168}
  ```

### 📮 Kafka for real: keys, partitions, offsets and lag

- ⚙️ Each quake is sent to `geo.events.raw` with **key = its id** (`usgs:us7000u727`). Kafka always puts the same key in the same partition (lane), so all versions of one quake stay **in order**.
- 🌍 Our 171 quakes were spread over the 3 partitions as **50 / 55 / 66**.
- event-service reads them as consumer group **`event-store`**. Its bookmark (offset) per partition reached the end, so its **lag was 0**: nothing waiting.
- In F7, alert-service will read the *same* messages as its own group, without disturbing this one.

### 📚 Upsert, revisions and stale updates

- 🧠 **Analogy:** a library catalogue card. A new book gets a new card; a revised edition updates the card and adds a line to its history; a *late letter* describing an older edition is filed in the bin.
- ⚙️ **The real thing** ([`logic.ts`](../../services/event-service/src/logic.ts) → `planUpsert`, [`store.ts`](../../services/event-service/src/store.ts)):

  | Incoming version is… | Plan | What happens |
  |---|---|---|
  | New | **create** | Insert it, with its first history entry |
  | Newer, and the magnitude or title changed | **update + revision** | Save it and add a history entry (keeps the last 20) |
  | Newer, but nothing visible changed | **update** | Save it, no history entry |
  | The same version again | **touch** | Just note we saw it (`lastSeenAt`) |
  | Older than what we have | **stale** | Ignore it |

- 🌍 **Seen for real:** a test quake sent as M4.1 then M4.4 was stored with history **M4.1 → M4.4**. Re-sending the old M4.1 afterwards was ignored.

### 🗺️ MongoDB: GeoJSON, the 2dsphere index and `explain()`

- ⚙️ Each quake's location is stored as GeoJSON `{"type": "Point", "coordinates": [lon, lat]}`, with a **2dsphere index**: an index that understands the Earth is round ([`model.ts`](../../services/event-service/src/model.ts)).
- "What happened near here?" is an **aggregation pipeline** whose first step is `$geoNear`. It finds matching events and adds each one's distance.
- 🌍 **Seen for real:** MongoDB's query plan (`explain()`) showed it used `location_2dsphere` and read **1 document out of 171** to answer. Without the index it would read all of them.
- **Self-cleaning:** another index deletes events nobody has seen for 90 days (TTL).

### ⚡ Redis views next to MongoDB

[`views.ts`](../../services/event-service/src/views.ts) keeps quick-lookup copies:

- `geo:events:active`: a **GEO set** of open events from the last 7 days (alert matching uses the same trick in F7).
- `rank:quakes:24h`: a **sorted set** scored by magnitude, i.e. a live *leaderboard* of the biggest quakes today.
- `cache:events:…`: list answers cached for 15 s, so 100 open browsers don't mean 100 database queries.

### 📣 Live push, the F1 pipe in use

After filing a new or changed quake, event-service publishes `{"event": "event:upserted", "data": {…}}` on Redis `live:global`. The gateway (F1) forwards it to every open browser. **F3's globe will draw quakes from exactly this.**

---

## 3. How the data flows

```
 USGS (all_hour.geojson, every 60 s)
   │
   ▼
 ingest-service  ── leader only (lock:ingest:leader) ──
   1. normalize → GeoEvent        2. version already sent? (dedup:usgs:…) → skip
   3. publish to Kafka (key = id) 4. remember the version (48 h)
   │
   ▼
 Kafka topic geo.events.raw (3 partitions)
   │  consumer group "event-store"
   ▼
 event-service
   5. planUpsert → MongoDB ep_events.events (2dsphere index, revisions, TTL)
   6. Redis views: geo:events:active · rank:quakes:24h
   7. publish live:global {event:"event:upserted"} ──► gateway ──► browsers
   │
   ▼
 GET /api/events · /api/events/near · /api/events/:id   (through the gateway, cached 15 s)
```

---

## 4. The files we touched

| File | What it does |
|---|---|
| [`ingest-service/src/usgs.ts`](../../services/ingest-service/src/usgs.ts) | USGS → GeoEvent normalizer + dedup key. **Start here** |
| [`ingest-service/src/poller.ts`](../../services/ingest-service/src/poller.ts) | One poll: fetch, normalize, dedup, publish, record health |
| [`ingest-service/src/leader.ts`](../../services/ingest-service/src/leader.ts) | Leader election with a Redis lock |
| [`ingest-service/src/health.ts`](../../services/ingest-service/src/health.ts) | Source health (`source:usgs`) and "healthy?" |
| [`ingest-service/src/index.ts`](../../services/ingest-service/src/index.ts) | Wiring: the polling loop, backoff, `GET /sources` |
| [`event-service/src/logic.ts`](../../services/event-service/src/logic.ts) | Decisions: upsert plan, API shape, query parameters |
| [`event-service/src/model.ts`](../../services/event-service/src/model.ts) | The MongoDB document and its indexes |
| [`event-service/src/store.ts`](../../services/event-service/src/store.ts) | Applies the upsert plan to MongoDB |
| [`event-service/src/views.ts`](../../services/event-service/src/views.ts) | Redis GEO set and leaderboard |
| [`event-service/src/index.ts`](../../services/event-service/src/index.ts) | Wiring: the Kafka consumer, live push, the API |
| [`gateway/src/policy.ts`](../../services/gateway/src/policy.ts) | New routes `/api/events*` and `/api/sources` (public to read) |
| [`common/src/events/severity.ts`](../../packages/common/src/events/severity.ts) | Magnitude → severity |
| Tests | [`usgs.test.ts`](../../services/ingest-service/test/usgs.test.ts) (with a [sample feed](../../services/ingest-service/test/fixtures/usgs-feed.json)), [`poller.test.ts`](../../services/ingest-service/test/poller.test.ts), [`logic.test.ts`](../../services/event-service/test/logic.test.ts), [`severity.test.ts`](../../packages/common/test/severity.test.ts) |

The heart of the poller, line by line:

```ts
const normalized = normalizeUsgsFeature(feature);     // USGS shape → our GeoEvent (or a reason to skip)
if (!normalized.ok) { result.skipped++; continue; }    // quarry blast, broken entry…
const key = usgsDedupKey(normalized.event);           // "dedup:usgs:<id>:<updated time>"
if (await deps.dedup.seen(key)) { result.unchanged++; continue; } // sent this exact version already
await deps.publish(normalized.event);                 // 1. onto the Kafka belt
await deps.dedup.remember(key, DEDUP_TTL_SECONDS);    // 2. THEN write the sticky note (48 h)
```

---

## 5. What we saw when we ran it

| Check | Result |
|---|---|
| First start | 175 USGS events fetched in ~3 s → **171 quakes published**, 4 skipped; Kafka partitions 50 / 55 / 66; `event-store` lag **0** |
| Next poll, a minute later | 5 fetched, **0 published**, 5 unchanged (dedup works) |
| `GET /api/events?window=24h` | 171 events, newest first; 145 info, 12 minor, 13 moderate, 1 extreme |
| `GET /api/events/near?lat=43&lon=146.5&radiusKm=300` | The M7.1 Hokkaido quake, **145.1 km** away |
| Bad input / unknown id / POST without login | 400 with a clear reason / 404 / 401 |
| `explain()` of the nearby search | `GEO_NEAR_2DSPHERE` on `location_2dsphere`, **1 of 171** documents read |
| Revision test | M4.1 → M4.4 stored as history and pushed live; a late old version was ignored |
| Two ingest copies | One leads, one stands by; takeover 90 s after the leader died |

---

## 6. Try it yourself

PowerShell, in `C:\Users\hp\Desktop\earth-pulse`, with Docker Desktop open.

1. Start the infrastructure, then everything else (leave this window open). In the output, look for the `[ingest]` line **"became the leader"**, then **"usgs poll done"**:

   ```powershell
   npm run infra:up
   ```

   ```powershell
   npm run dev
   ```

2. In a second window, check the data source is healthy:

   ```powershell
   Invoke-RestMethod http://localhost:5180/api/sources | ConvertTo-Json -Depth 4
   ```

3. Count today's quakes and list the five biggest from the Redis leaderboard:

   ```powershell
   (Invoke-RestMethod "http://localhost:5180/api/events?window=24h").events.Count
   ```

   ```powershell
   docker exec ep-redis redis-cli ZREVRANGE rank:quakes:24h 0 4 WITHSCORES
   ```

4. Search near a place. Pick coordinates from any event in step 3, or try Hokkaido:

   ```powershell
   (Invoke-RestMethod "http://localhost:5180/api/events/near?lat=43&lon=146.5&radiusKm=300").events | Select-Object distanceKm, title
   ```

5. Open **Kafka UI** at http://localhost:8080 → Topics → `geo.events.raw` → **Messages**. Click one to see the envelope with the GeoEvent inside. Under **Consumers**, find `event-store` and its lag.
6. Look at the same data in MongoDB:

   ```powershell
   docker exec ep-mongo mongosh ep_events --quiet --eval "db.events.countDocuments()"
   ```

7. Start a second shopper, then watch it stand by. Press **Ctrl+C** to stop it when you're done:

   ```powershell
   $env:INGEST_PORT = "4012"; npm run start -w @earth-pulse/ingest-service
   ```

   Then, in that same window, clear the setting again:

   ```powershell
   Remove-Item Env:INGEST_PORT
   ```

8. Run the tests:

   ```powershell
   npm test
   ```

---

## 7. What can go wrong (and how you'd notice)

| Symptom | Cause | Fix |
|---|---|---|
| `/api/sources` shows `healthy: false` and a `lastError` | USGS unreachable (no internet, or USGS down) | Nothing to do: ingest backs off and retries; it recovers by itself |
| `/api/events` is empty a minute after starting | No ingest copy became leader, e.g. an old copy's lock is still in Redis | Wait up to 90 s. Look for "became the leader" in the `[ingest]` lines |
| An `[ingest]` line says "standing by" and nothing happens | Another copy (maybe a forgotten window) is the leader | That's correct behaviour. Close the other copy, and this one takes over within 90 s |
| A quake near the North or South Pole is in MongoDB but not in `geo:events:active` | Redis GEO sets can't store points beyond ±85° latitude | Expected; MongoDB still has it |
| `TimeoutNegativeWarning` in the logs | A harmless quirk of the Kafka library on Node 26 | Ignore it |

---

## 8. Check yourself

1. Why does ingest **publish first and remember second**, and not the other way around?
2. USGS revises a quake from M4.1 to M4.3. How does that version get through the dedup check?
3. Why is each Kafka message's key set to the quake's id?
4. You run two copies of ingest-service. Why doesn't USGS get asked twice a minute?
5. How did MongoDB answer "what's within 300 km of Hokkaido?" while reading only one document?

<details>
<summary>Answers</summary>

1. If we crash between the two steps, "publish then remember" gives at worst a duplicate, which later steps handle. "Remember then publish" could mark a quake as sent when it never was, so it would be lost for good.
2. The dedup key includes USGS's `updated` time. A revision changes that time, so the key is new and the quake is published again; event-service then records it as a revision.
3. Kafka sends messages with the same key to the same partition, which keeps them in order. All versions of one quake arrive in the order they were sent.
4. Only the copy holding the Redis lock `lock:ingest:leader` polls. The other sees the lock is taken and stands by until it expires.
5. The 2dsphere index on `location` lets `$geoNear` jump straight to points near the target, so it never scans the whole collection.

</details>

---

## 9. Words to know

[Aggregation pipeline](../GLOSSARY.md#a) · [At-least-once delivery](../GLOSSARY.md#a) · [Backfill](../GLOSSARY.md#b) · [Consumer lag](../GLOSSARY.md#c) · [Dedup](../GLOSSARY.md#d) · [Fixture](../GLOSSARY.md#f) · [GeoJSON](../GLOSSARY.md#g) · [GEO set](../GLOSSARY.md#g) · [Leader lock](../GLOSSARY.md#l) · [Lua script](../GLOSSARY.md#l) · [Normalization](../GLOSSARY.md#n) · [Offset](../GLOSSARY.md#o) · [Partition](../GLOSSARY.md#p) · [Polling](../GLOSSARY.md#p) · [Query plan](../GLOSSARY.md#p) · [Sorted set](../GLOSSARY.md#s) · [Stale update](../GLOSSARY.md#s) · [TTL](../GLOSSARY.md#t) · [Upsert](../GLOSSARY.md#u) · [2dsphere index](../GLOSSARY.md#09)

**Next:** F3, the 3D Live Earth. These quakes finally appear on a spinning globe, live.
