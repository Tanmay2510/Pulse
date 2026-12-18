# F4: Replaying history

> **In one sentence:** one command replays a famous earthquake sequence (Japan 2024, Türkiye 2023) onto the live globe, fast-forwarded, so you can demo and test without waiting for a real disaster.
> **Time to read:** ~10 min · **New words:** CLI, FDSN, time shifting, TTL index, internal endpoint (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

Big earthquakes are rare (luckily). But the later features (alerts in F7, AI briefings in F9) only do something interesting **when a big quake happens near a place you watch**. Waiting weeks for one is no way to build or test software.

So we built a **replayer**: a small command-line program that asks the USGS archive for every quake in a real past sequence, then sends them into our system **as if they were happening right now**, sped up.

The M7.5 Noto earthquake of New Year's Day 2024 and its 74 aftershocks (38 hours of real time) play out on the globe in about 4 minutes.

The rest of the system didn't need to change much: event-service stores replays like any quake, and the globe shows them live. They're just clearly labelled, kept separate from real quakes, and they clean themselves up.

## 2. The ideas behind it (analogy first)

### Replaying a recorded match

- 🧠 **Analogy:** a TV channel showing highlights of an old football match. It plays the real recording, fast-forwarded, with a "REPLAY" sign in the corner so nobody thinks it's live.
- ⚙️ **The real thing:** we fetch real historical data and push it through the same pipeline as live data, marked as a replay.
- 🌍 **In Earth Pulse:** every replayed quake gets `replay: { scenario, originalTime }`, a `[Replay]` title, and a violet **REPLAY** tag in the list. Its details panel shows when it *originally* happened.

### Time shifting

- 🧠 **Analogy:** a flip-book. The drawings are the same; flipping faster just squeezes the time between them.
- ⚙️ **The real thing:** the first quake is sent right away. Every later quake keeps its real distance in time from the first one, **divided by the speed**. At `--speed 600`, 10 real minutes become 1 second, and 10 real hours become 1 minute. Each quake's own time is changed to "the moment we send it", so the globe treats it as brand new.
- 🌍 **In Earth Pulse:** [`planReplay`](../../tools/replayer/src/plan.ts) does this as a pure function (no network, no clock), which makes it easy to test.

```ts
const sendAt = options.startAt + Math.round((Date.parse(quake.time) - firstTime) / options.speed);
```

In words: *when to send = start + (how long after the first quake it really happened ÷ speed)*.

### A CLI (command-line interface)

- 🧠 **Analogy:** a TV remote with buttons instead of a whole TV menu.
- ⚙️ **The real thing:** a program you run in the terminal and steer with **flags** like `--scenario noto-2024 --speed 600`. Node has a built-in flag reader, `parseArgs`.
- 🌍 **In Earth Pulse:** [`tools/replayer/src/index.ts`](../../tools/replayer/src/index.ts), run with `npm run replay -- …`. The `--` tells npm "the rest belongs to the program, not to npm".

### A producer can be any program

- 🧠 **Analogy:** anyone can drop a letter in the post box, not only the post office's own staff.
- ⚙️ **The real thing:** Kafka doesn't care *who* writes to a topic. A tiny script is just as good a **producer** as a big service.
- 🌍 **In Earth Pulse:** the replayer writes to the same topic, `geo.events.raw`, as ingest-service, using the same envelope. Event-service can't tell the difference, and it doesn't need to.

### Keeping replays from making a mess

- **Their own ids:** a replayed quake is `replay:noto-2024:us6000m0xl`, never `usgs:…`. So it can **never overwrite** a real quake.
- **Not counted as real:** event-service leaves replays out of the "biggest quakes today" leaderboard and the "active quakes" map in Redis.
- **They delete themselves (TTL index):** each replay gets `expireAt` = 24 hours later. A MongoDB **TTL index** deletes documents automatically once that time has passed. It's like milk with a use-by date that throws itself away.
- **Or clear them now:** `npm run replay -- --clear` calls event-service's `DELETE /internal/replays`. It's an **internal endpoint**: it only works with the secret `x-internal-token`, and the gateway has no route to it, so nobody on the internet can call it.

## 3. How the data flows

```
USGS archive (FDSN query)
      │  "all M3.5+ quakes within 200 km of Noto, 1–3 Jan 2024"
      ▼
replayer CLI ── planReplay: sort, time-shift, relabel ──► waits, then sends each one
      │
      ▼
Kafka topic geo.events.raw            (same topic ingest-service uses)
      │
      ▼
event-service ── MongoDB (with expireAt) ── skips leaderboard/active-map views
      │
      ▼  event:upserted
gateway (Socket.IO) ──► browser: ripple on the globe, NEW + REPLAY tags
```

1. The replayer builds an archive question from the scenario (place, radius, time window, minimum size) with [`fdsnQueryUrl`](../../tools/replayer/src/plan.ts).
2. USGS answers with GeoJSON. Each quake goes through the **same normalizer ingest-service uses**. That's why we moved it to the shared package: [`packages/common/src/sources/usgs.ts`](../../packages/common/src/sources/usgs.ts).
3. `planReplay` sorts, time-shifts and relabels them.
4. The replayer sleeps until each quake's moment, then publishes it to Kafka.
5. From there, everything is F2 and F3 as before.

## 4. The files we touched

| File | What it does |
|---|---|
| [`tools/replayer/src/index.ts`](../../tools/replayer/src/index.ts) | The CLI: flags, `--list`, `--dry-run`, `--clear`, sending to Kafka, Ctrl+C to stop |
| [`tools/replayer/src/plan.ts`](../../tools/replayer/src/plan.ts) | Pure maths: archive URL, time shifting, replay ids, readable durations |
| [`tools/replayer/src/scenarios.ts`](../../tools/replayer/src/scenarios.ts) | The two famous sequences (Noto 2024, Türkiye 2023) |
| [`packages/common/src/sources/usgs.ts`](../../packages/common/src/sources/usgs.ts) | USGS → GeoEvent normalizer, now shared by ingest-service and the replayer |
| [`services/event-service/src/logic.ts`](../../services/event-service/src/logic.ts) | Replays: 24 h `expireAt`, kept off the leaderboard and active map |
| [`services/event-service/src/model.ts`](../../services/event-service/src/model.ts) | The TTL index on `expireAt` |
| [`services/event-service/src/index.ts`](../../services/event-service/src/index.ts) | `DELETE /internal/replays` |
| `apps/web/src/earth/EventList.tsx`, `EventDetails.tsx`, `EarthGlobe.tsx` | REPLAY tag, "Originally happened", "· replay" in the tooltip |
| [`tools/replayer/test/replay.test.ts`](../../tools/replayer/test/replay.test.ts) | Tests for the query, time shifting and labels |

The TTL index, in one line:

```ts
eventSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
```

"Delete each document 0 seconds after its `expireAt` time." Real quakes have no `expireAt`, so this rule never touches them. MongoDB checks about once a minute, so deletion isn't to-the-second.

## 5. Try it yourself

Have `npm run dev` running and the globe open at http://localhost:5180. Set the time filter to **1h** so the replay stands out.

1. See the scenarios:
   ```powershell
   npm run replay -- --list
   ```
2. Preview without sending anything:
   ```powershell
   npm run replay -- --scenario noto-2024 --dry-run
   ```
   You should see "75 quakes (biggest M7.5) spread over 38 h 26 min… takes 3 min 51 s".
3. Run it fast (about 46 seconds) and watch Japan on the globe:
   ```powershell
   npm run replay -- --scenario noto-2024 --speed 3000
   ```
   Quakes ripple near Noto, the list fills with **NEW** and **REPLAY** tags, and the ticker updates. Click the M7.5 to see "Originally happened: Jan 1, 2024".
4. Start the Türkiye replay and press **Ctrl+C** after a few seconds. It should print "Stopped after N of 277 quakes". (We couldn't test Ctrl+C from our automated shell on Windows, so tell us if it doesn't work.)
5. Open Kafka UI (http://localhost:8080) → topic `geo.events.raw` → Messages. Look for messages whose `source` is `replayer`.
6. Clean up, then reload the website:
   ```powershell
   npm run replay -- --clear
   ```

## 6. What can go wrong (and how you'd notice)

- **`npm run dev` isn't running.** The replayer still sends to Kafka (if Docker is up), but nothing shows until event-service starts and catches up. `--clear` says "Is `npm run dev` running?". Fix: start it.
- **USGS is slow or down.** You'll see "USGS answered HTTP 5xx" or a timeout after 30 s. Fix: try again later; the archive is usually back quickly.
- **"Where did my replay go?"** Replays delete themselves after 24 hours, and the default **24h** filter may hide older ones. That's on purpose; just run it again.

## 7. Check yourself

1. At `--speed 600`, how long does 1 real hour take?
2. Why do replays get ids like `replay:noto-2024:…` instead of their real USGS id?
3. Why didn't we have to change the globe's live-update code at all?
4. What deletes old replays if you never run `--clear`?
5. Why can't someone on the internet call `DELETE /internal/replays`?

<details><summary>Answers</summary>

1. 6 seconds (3,600 s ÷ 600).
2. So a replay can never overwrite or be confused with the real quake record. Different id = different document.
3. The replayer writes to the same Kafka topic with the same envelope, so event-service and the browser treat replays like any new quake. Only the labels are new.
4. MongoDB's TTL index on `expireAt`, set to 24 hours after the replay was stored.
5. The gateway (the only public door) has no route to `/internal/…`, and event-service also requires the secret `x-internal-token`.
</details>

## 8. Words to know

[CLI](../GLOSSARY.md) · [FDSN](../GLOSSARY.md) · [Time shifting](../GLOSSARY.md) · [TTL index](../GLOSSARY.md) · [Internal endpoint](../GLOSSARY.md) · [Producer](../GLOSSARY.md) · [Pure function](../GLOSSARY.md)
