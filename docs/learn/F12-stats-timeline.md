# F12: Stats and the timeline

> **In one sentence:** a Stats page shows the planet's last day and week at a glance (counts, the biggest quakes, which data feeds are working), and Live Earth can now replay the last 24 hours in 20 seconds.
> **Time to read:** ~12 min · **New words:** aggregation pipeline, `$facet`, sorted set / leaderboard, source health, timeline scrubber, animation frame, memoisation (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

Live Earth shows *what's happening*. F12 answers *how much, how big, and is everything working?*:

- **Stats page** (`/stats`, public): four number cards, "Events by kind" bars (tap one and Live Earth shows only that kind), quakes per hour, the 10 biggest quakes of the day (tap to fly there), and **data source health** that refreshes every 30 s.
- **Timeline** on Live Earth: "Replay the last 24 h" plays the day in about 20 seconds. Quakes pop up and ripple as they "happen". Pause, drag the slider, or use the keyboard.

## 2. The ideas behind it (analogy first)

### Aggregation pipeline with `$facet`

- 🧠 **Analogy:** a sorting line at a post office. Letters go through steps: keep only this week's, stamp each with a date, then the line **splits into three belts** at once: one counts the week by type, one counts today by type, one sorts today's quakes into hourly boxes.
- ⚙️ **The real thing:** MongoDB runs a list of steps over the documents. `$match` filters, `$addFields` adds a computed field, `$facet` runs several sub-pipelines on the same documents, and `$group` counts. `$dateTrunc` rounds a time down to its hour (14:37 → 14:00).
- 🌍 **In Earth Pulse:** [stats.ts](../../services/event-service/src/stats.ts) builds it. One trip to the database gives every chart's numbers, and the answer is cached in Redis for 60 s, so 100 visitors don't mean 100 database queries.

### A leaderboard in Redis

- 🧠 **Analogy:** a high-score table that re-sorts itself every time a new score comes in.
- ⚙️ **The real thing:** a Redis **sorted set** keeps members ordered by a score. `rank:quakes:24h` uses the magnitude as the score (kept up to date since F2), so the top 10 is a single command: `ZREVRANGE rank:quakes:24h 0 9`.

### Source health: "failing" vs "stale"

- 🧠 **Analogy:** a smoke alarm. You want it to beep the moment there's smoke, not three minutes later.
- ⚙️ **The real thing:** before F12, "healthy" meant "a good poll in the last 3 intervals", so a network cut took 3 minutes to show. Now the latest poll's error is shown straight away as **Failing**, and **No recent data** means nothing good arrived for a while.

### The timeline: animation frames

- 🧠 **Analogy:** a flip book. Each page shows the world a few minutes later; flip fast and it moves.
- ⚙️ **The real thing:** `requestAnimationFrame` calls our code before every screen refresh (~60×/s). Each time, the playhead moves forward so that 24 hours take 20 seconds ([playback.ts](../../apps/web/src/earth/playback.ts), `advance`). A quake is shown once the playhead passes its time, and the ones it *just* passed get a ripple (`crossed`).

### Memoisation: don't redo work for nothing

- 🧠 **Analogy:** you don't re-read a whole book because one page number changed.
- ⚙️ **The real thing:** React redraws a component when its inputs change. A function written inline (`(d) => …`) is a **new** object on every render, so it counts as "changed" even when it does the same thing.
- 🌍 **What we found:** the first timeline ran at **9 fps** while the idle globe ran at 55 fps. The globe was given ~25 inline functions, so every frame it recalculated **every** point. Defining them once (plus `memo` on the globe, list and ticker, and redrawing the page ~12×/s instead of 60×/s) brought it to ~30 fps. Lesson: smoothness is mostly about *not* doing work.

## 3. How the data flows

```
Stats page ──GET /api/stats──► gateway ──► event-service
                                            ├─ Redis cache:stats (60 s)? → answer
                                            ├─ MongoDB aggregation: $match → $addFields → $facet (7d | 24h | perHour)
                                            ├─ Redis ZREVRANGE rank:quakes:24h 0 9 → the 10 ids → their details from MongoDB
                                            └─ fill empty hours with 0 → cache → answer
Stats page ──GET /api/sources (every 30 s)──► ingest-service ──► Redis source:usgs / source:eonet / source:open-meteo

Live Earth timeline: quakes of the last 24 h (already in the browser) → playhead → shown = quakes up to it → globe
```

## 4. The files we touched

| File | What it does |
|---|---|
| [event-service stats.ts](../../services/event-service/src/stats.ts) | The pipeline and the pure helpers (fill hours, order the top 10, totals) |
| [event-service index.ts](../../services/event-service/src/index.ts) | `GET /stats`, with the cache |
| [ingest-service health.ts](../../services/ingest-service/src/health.ts) | Source `status`: ok / failing / stale / waiting |
| [StatsPage.tsx](../../apps/web/src/pages/StatsPage.tsx) | The Stats page |
| [Timeline.tsx](../../apps/web/src/earth/Timeline.tsx) + [playback.ts](../../apps/web/src/earth/playback.ts) | The timeline control, and its tested maths |
| [LiveEarthPage.tsx](../../apps/web/src/pages/LiveEarthPage.tsx) | Playback loop, ripples, `?category=` from a bar click |
| [EarthGlobe.tsx](../../apps/web/src/earth/EarthGlobe.tsx) | Accessors defined once (the speed fix) |

One line from the pipeline, explained:

```ts
{ $group: { _id: { $dateTrunc: { date: "$time", unit: "hour" } }, n: { $sum: 1 }, maxMagnitude: { $max: "$magnitude" } } }
```

"Put each quake in the box for its hour; for each box count the quakes (`$sum: 1` adds 1 per quake) and keep the biggest magnitude."

## 5. Try it yourself

1. Start everything and open **Stats**:
   ```powershell
   npm run dev
   ```
2. Check a number yourself, e.g. quakes in the last 24 hours, and compare with the first card:
   ```powershell
   docker exec ep-mongo mongosh ep_events --quiet --eval "db.events.countDocuments({category: 'earthquakes', replay: null, time: {`$gte: new Date(Date.now() - 864e5)}})"
   ```
3. See the leaderboard Redis keeps (the same 10 as the table):
   ```powershell
   docker exec ep-redis redis-cli ZREVRANGE rank:quakes:24h 0 9 WITHSCORES
   ```
4. Switch "Events by kind" to **7 days** and tap a bar: Live Earth opens showing only that kind.
5. On Live Earth click **Replay the last 24 h**. Pause it, drag the slider, then focus the slider and use the arrow keys, Page Up/Down, Home and End.
6. Turn off your Wi-Fi for a minute and watch **Data sources**: USGS turns **Failing** at its next check (within about a minute), then **Healthy** again once you reconnect.

## 6. What can go wrong (and how you'd notice)

- **"The Stats page says 4 wildfires but the globe shows 20."** Both are right: Stats counts fires *updated* in the range; the globe shows every fire still open (updated within 30 days). The note under the chart says how it counts.
- **Numbers look a minute behind.** The stats are cached for 60 s on purpose. "Updated …" at the top says how old they are.
- **The timeline stutters on an older laptop.** Each new quake changes the globe's points. If you add things to the globe, keep its helper functions defined once and pass steady (`useCallback`) handlers, or every frame becomes expensive again. A hidden browser tab also slows animations down (browsers do that to save power).
- **Open-Meteo says "No recent data".** It only polls when someone watches a place, so with no places it has nothing to fetch. That's honest, not broken.

## 7. Check yourself

1. Why use one aggregation with `$facet` instead of three separate queries?
2. How does Redis give the top 10 quakes without sorting anything when you ask?
3. Why does a network cut now show within about a minute instead of three?
4. The timeline's playhead moves 60 times a second. Why doesn't the globe rebuild 60 times a second?
5. What made the first version of the timeline slow, and how did we find it?

<details><summary>Answers</summary>

1. One trip to the database: MongoDB reads the documents once and feeds all three branches. Faster, and all numbers come from the same moment.
2. A sorted set is always kept in order by its score (the magnitude), so `ZREVRANGE … 0 9` just reads the first 10.
3. The status now looks at the **latest** poll: if it failed, it's "Failing" at once. USGS is polled every 60 s and the page re-checks every 30 s.
4. The shown events only change when a quake "happens" (we count with a binary search), the page is redrawn about 12 times a second, and the globe is memoised, so it skips renders whose inputs didn't change.
5. Inline functions passed to the globe were new objects every render, so it recalculated every point each time. We measured frames per second while playing vs. idle (9 vs. 55), then removed causes one by one and measured again.
</details>

## 8. Words to know

[Aggregation pipeline](../GLOSSARY.md#a) · [Sorted set](../GLOSSARY.md#s) · [Source health](../GLOSSARY.md#s) · [Timeline scrubber](../GLOSSARY.md#t) · [Animation frame](../GLOSSARY.md#a) · [Memoisation](../GLOSSARY.md#m) · [Cache](../GLOSSARY.md#c)
