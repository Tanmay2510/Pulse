# F7: Alerts and notifications

> **In one sentence:** when something happens near one of your places, you're told instantly (a pop-up, a bell notification and an arc on the globe), and never twice for the same event.
> **Time to read:** ~13 min · **New words:** fan-out, read model, CQRS, catching up, GEOSEARCH, bearing, unique index, pub/sub (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

F6 let you save places. F7 makes them useful: a new microservice, **alert-service**, watches every event on the planet and asks *"is this near anyone's place?"* If it is, it:

1. saves an **alert** ("M5.4 quake 20 km SW of Wajima")
2. saves a **notification** for your bell
3. puts the alert on Kafka (`alerts.created`), so the AI agent can pick it up in F9
4. pushes it **live** to your browser: a pop-up with a **View** button, the bell count goes up, and a red arc flies from the event to your place

We tested it with the 2024 Noto replay: a place at Wajima (150 km, quakes M4.5+) got **39 alerts, exactly the 39 replayed quakes that qualify**. Sending all 75 quakes again created **zero** extra alerts.

## 2. The ideas behind it (analogy first)

### Fan-out: two readers, one topic

- 🧠 **Analogy:** one newspaper delivered to two houses. Each reads its own copy and does its own thing.
- ⚙️ **The real thing:** Kafka gives each **consumer group** its own copy of every message. event-service (group `event-store`) files each event; alert-service (group `alert-matcher`) checks it against places. Neither slows the other down, and neither knows the other exists.

### A read model (CQRS in plain words)

- 🧠 **Analogy:** the official address book lives at head office (places-service). The lookout on the watchtower keeps a **pocket copy**, shaped for one job: "who lives near this spot?"
- ⚙️ **The real thing:** alert-service never reads places-service's database. It builds its own copy in Redis from the `places.changes` topic:
  - `places:geo`: a GEO set of every place's centre
  - `place:{id}`: each place's rules and owner
- This split, "write in one place, read from copies shaped for the job", has a fancy name: **CQRS**. Here it simply means "alert-service keeps its own fast copy".

### Rebuilding by replaying the log

The pocket copy can be thrown away and rebuilt, because `places.changes` is **compacted**: it keeps the latest version of every place.

- On **every start**, alert-service jumps back to the beginning of the topic and re-reads it. Creates and edits fill the copy; tombstones remove places.
- **The bug we hit:** before Kafka tidies a compacted topic, old versions are still there, with the tombstone *later* in the log. So during the replay we briefly "saw" a place that had been deleted, and created 2 alerts for it!
- **The fix:** "catching up". While reading history, we only rebuild the copy and note which places need a look around. Once we reach where the topic ended at startup, we look around only for places that **still exist**. A test now guards this.
- A second real-world snag: a quick restart could skip the rewind, because Kafka still counted the old copy as a member for a few seconds. Now the consumer rewinds itself the moment it joins ([client.ts](../../packages/common/src/kafka/client.ts)).

### Matching: is this event near this place?

1. **GEOSEARCH** (Redis): "which place centres are within 1000 km of this event?" 1000 km is the biggest radius anyone can choose, so nothing is missed.
2. For each candidate, the rules in [`matchEvent`](../../services/alert-service/src/rules.ts):
   - inside the place's own circle
   - a kind of event the place watches
   - quakes at least the place's minimum magnitude
   - still open
   - recent: in the last 24 hours, judged by a quake's time or a natural event's **latest update**
3. Distance and **bearing** (compass direction) make the text human: "120 km **NE** of Pune" means the event is north-east of the place.

### Never twice: dedup at two levels

- 🧠 **Analogy:** a sticky note on the fridge ("already told Mum about the quake") for speed, plus the official logbook that physically can't contain the same entry twice.
- ⚙️ **The real thing:**
  1. a Redis note `alert:dedup:{placeId}:{eventId}` (7 days): a quick check, no database needed
  2. a MongoDB **unique index** on `{placeId, eventId}`: even if the notes are lost, the database refuses a second alert
- USGS often revises a quake (M5.2 → M5.4). It keeps the same id, so it's still the same alert. We tested that too.

### "Already nearby"

When you add a place (or move it, widen it, or watch new kinds of events), alert-service asks event-service "what's already happening inside this circle?" and alerts you straight away. A place we added 33 km from an active Arizona wildfire got its alert within seconds.

### Pushing it live (pub/sub)

alert-service publishes to the Redis channel `live:user:{yourId}`. The gateway listens and forwards it over Socket.IO to **only your** browser tabs. No polling: the bell updates by itself.

## 3. How the data flows

```
                       ┌─► event-service  (group event-store: store it)
geo.events.raw ────────┤
 (quakes, fires…)      └─► alert-service  (group alert-matcher)
                               │ GEOSEARCH places:geo (≤1000 km) → rules → dedup ×2
places.changes ──► alert-service (group alert-places: rebuild places:geo + place:{id})
 (compacted)                   │
                               ├─► MongoDB ep_alerts: alerts + notifications
                               ├─► Kafka alerts.created (for the AI agent, F9)
                               └─► Redis live:user:{id} ─► gateway ─► your browser
                                                        toast · bell +1 · arc on the globe
```

## 4. The files we touched

| File | What it does |
|---|---|
| [`services/alert-service/src/rules.ts`](../../services/alert-service/src/rules.ts) | Pure rules: matching, alert text, "needs a look around?" |
| [`services/alert-service/src/alerter.ts`](../../services/alert-service/src/alerter.ts) | The pipeline: match → dedup → save → publish → push live |
| [`services/alert-service/src/places-index.ts`](../../services/alert-service/src/places-index.ts) | The places read model in Redis (GEOADD / GEOSEARCH) |
| [`services/alert-service/src/index.ts`](../../services/alert-service/src/index.ts) | Two consumer groups, catching up, the REST routes |
| [`services/alert-service/src/model.ts`](../../services/alert-service/src/model.ts) | Alerts and notifications in MongoDB, with the unique index |
| [`packages/common/src/kafka/client.ts`](../../packages/common/src/kafka/client.ts) | New option: re-read a topic from the start on every boot |
| [`apps/web/src/alerts/api.ts`](../../apps/web/src/alerts/api.ts) | Bell count, notification list, live toasts |
| [`apps/web/src/layout/TopBarControls.tsx`](../../apps/web/src/layout/TopBarControls.tsx) | The bell and its popover |
| `apps/web/src/places/PlaceCard.tsx`, `pages/LiveEarthPage.tsx`, `earth/EarthGlobe.tsx` | Badges, recent alerts, alert arcs |

The second dedup layer is one line ([model.ts](../../services/alert-service/src/model.ts)):

```ts
alertSchema.index({ placeId: 1, eventId: 1 }, { unique: true });
```

"MongoDB, refuse any second alert with the same place and event." When that happens, MongoDB answers with error code `E11000`, and we treat it as "duplicate, skip".

## 5. Try it yourself

With `npm run dev` running and logged in:

1. On **My Places**, add **Wajima** (search "Wajima"), radius **150 km**, quakes from **M 4.5**.
2. Go to **Live Earth**, and in PowerShell run:
   ```powershell
   npm run replay -- --scenario noto-2024 --speed 3000
   ```
   Watch the pop-ups appear, the bell count climb, and the arcs near Japan. (Keep the page visible: browsers pause hidden pages.)
3. Run the same command again. The bell **doesn't** go up: no duplicates.
4. Open the bell, click an alert (it flies to the quake), then **Mark all read**.
5. Back on **My Places**, the card says "N alerts in 24 h". Open **Recent alerts**.
6. See the rebuild. Wipe alert-service's copy of the places, then restart the app (Ctrl+C, then `npm run dev`):
   ```powershell
   docker exec ep-redis redis-cli del places:geo
   ```
   After restart, check it's back:
   ```powershell
   docker exec ep-redis redis-cli zrange places:geo 0 -1
   ```
7. Clean up the replay afterwards:
   ```powershell
   npm run replay -- --clear
   ```

## 6. What can go wrong (and how you'd notice)

- **No pop-ups, but the bell count is right after a reload.** The page was hidden or asleep; browsers pause background pages. The alerts are still saved and the bell catches up when you come back.
- **Saved but not sent to Kafka.** alert-service saves the alert first, then publishes. If Kafka hiccupped in between, the bell and the live push would still work, but the AI agent (F9) wouldn't hear about that alert. The proper fix is an "outbox"; we've noted it.
- **An alert you expected didn't come.** Check the place's rules: inside the circle? Is that kind of event switched on? Is the quake at least your minimum magnitude? Is it recent (24 h)? [`matchEvent`](../../services/alert-service/src/rules.ts) returns the exact reason ("too-far", "too-small"…) and the tests show each one.

## 7. Check yourself

1. Two services read `geo.events.raw`. Why doesn't one "steal" messages from the other?
2. Why can alert-service throw away its Redis copy of the places and get it back?
3. Why do we have two layers of dedup instead of one?
4. During the rebuild we almost alerted about a deleted place. Why, and how did we fix it?
5. What does "45 km NE of Wajima" tell you about where the quake is?

<details><summary>Answers</summary>

1. They're in different consumer groups, and every group gets its own full copy of the topic (fan-out). Messages are only shared out *within* a group.
2. Because `places.changes` is a compacted topic holding the latest version of every place. Re-reading it from the start rebuilds the copy.
3. The Redis note is fast but can be lost (it expires, or someone deletes it). MongoDB's unique index is permanent and makes a duplicate impossible. Fast check first, guaranteed check last.
4. Before compaction tidies up, the topic still holds a place's old versions, with its tombstone later. Replaying, we saw the place before learning it was deleted. Now we wait until we've caught up, then look around only for places that still exist.
5. It's 45 km away from Wajima, in the north-east direction (the bearing from the place to the event).
</details>

## 8. Words to know

[Fan-out](../GLOSSARY.md#f) · [Consumer group](../GLOSSARY.md#c) · [Read model](../GLOSSARY.md#r) · [CQRS](../GLOSSARY.md#c) · [Catching up](../GLOSSARY.md#c) · [GEOSEARCH](../GLOSSARY.md#g) · [Bearing](../GLOSSARY.md#b) · [Unique index](../GLOSSARY.md#u) · [Pub/sub](../GLOSSARY.md#p) · [Compacted topic](../GLOSSARY.md#c) · [Tombstone](../GLOSSARY.md#t)
