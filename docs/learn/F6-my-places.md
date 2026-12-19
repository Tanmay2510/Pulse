# F6: My Places

> **In one sentence:** you can now save the places you care about (home, family, a trip), each with its own circle, quake size and hazards, and every change feels instant.
> **Time to read:** ~12 min · **New words:** CRUD, soft delete, optimistic update, rollback, geocoding, debounce, compacted topic, tombstone, geodesic circle (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

Until now Earth Pulse showed the whole planet. But what you really want to know is "is anything happening **near the places I care about**?" F6 is the first half of that: a **My Places** page where you save places. F7 (Alerts) will be the second half: it watches those places and tells you when something happens.

For each place you choose:
- **where:** search "Tokyo", or click a spot on the globe
- **how far counts as near:** a radius from 10 to 1000 km, drawn live as a green circle
- **how big a quake must be:** e.g. M 4.5 and up
- **which kinds of events:** quakes, wildfires, storms, volcanoes, floods…

We also built a new microservice, **places-service**, that owns this data and announces every change on Kafka.

## 2. The ideas behind it (analogy first)

### CRUD and the address book

- 🧠 **Analogy:** an address book. You **C**reate an entry, **R**ead the list, **U**pdate an entry, **D**elete one. That's **CRUD**, the four things almost every app does with saved data.
- 🌍 **In Earth Pulse:** places-service has a route for each: `GET /places`, `POST /places`, `PATCH /places/:id`, `DELETE /places/:id` ([index.ts](../../services/places-service/src/index.ts)). Only the gateway can call it, and it only ever shows you **your own** places. Asking for someone else's gets "not found", so we don't even reveal that it exists.

### Soft delete and Undo

- 🧠 **Analogy:** moving a file to the Recycle Bin instead of erasing it, so you can restore it.
- ⚙️ **The real thing:** "delete" just sets `deletedAt` on the place. The list ignores places that have a `deletedAt`, and **restore** clears it. That's how the **Undo** button in the toast works.

### Optimistic updates (and rollback)

- 🧠 **Analogy:** a waiter writes your order down and says "coming right up!" before the kitchen confirms. If the kitchen is out of that dish, they come back and tell you.
- ⚙️ **The real thing:** when you save, delete or undo, we change the list on screen **immediately** and send the request in the background. If the server says no, we put the old list back (**rollback**) and show a message.
- 🌍 **In Earth Pulse:** [`places/api.ts`](../../apps/web/src/places/api.ts) uses TanStack Query's `onMutate` (change it now) and `onError` (put it back). The pure helpers that change the list are in [`places/list.ts`](../../apps/web/src/places/list.ts). We tested the rollback by making the server "fail" on purpose: the card went back from "Home" to "Trip" and said "Couldn't save your changes".

### Geocoding and debouncing

- **Geocoding** turns a name into coordinates: "Tokyo" → 35.69° N, 139.69° E. We ask Open-Meteo's free geocoder (no key needed) and keep each answer in Redis for 24 hours (`cache:geocode:tokyo`).
- 🧠 **Debounce analogy:** a lift waits a moment for more people instead of leaving with each one. The search box waits until you **stop typing for 250 ms** before asking, so typing "Tokyo" is one request, not five.
- ⌨️ The suggestions are a **combobox**: ↑ ↓ to move, Enter to pick, Esc to close. Screen readers hear which one is highlighted.

### Compacted topics and tombstones

- 🧠 **Analogy:** a whiteboard listing everyone's current phone number. When someone changes number, you rub out the old one. When someone leaves, you rub out their line (a **tombstone**: "this one is gone").
- ⚙️ **The real thing:** `places.changes` is a **compacted** Kafka topic. Kafka keeps only the **newest message for each key** (key = place id). Every create, edit or restore publishes the whole place. A delete publishes the key with an **empty (null) value**, a tombstone.
- 🌍 **Why it matters:** in F7, alert-service will read this topic **from the beginning** at startup and instantly know the latest version of every place, without asking places-service. That's how microservices share data without reading each other's database.

### A circle on a round Earth

A 300 km circle isn't a flat circle on a map. Near the poles, 300 km covers many more degrees of longitude. So we walk 300 km from the centre in 64 directions and join the dots: a **geodesic circle** ([`places/geo.ts`](../../apps/web/src/places/geo.ts)). We also keep longitudes continuous (181° rather than −179°), so a circle around Fiji doesn't break in two at the date line.

## 3. How the data flows

```
You (My Places page)
   │  type "Tokyo" ──(250 ms pause)──► GET /api/geocode ─► places-service ─► Open-Meteo (cached 24 h in Redis)
   │  save ──► list updates on screen at once (optimistic)
   ▼
gateway (checks your login, adds x-user-id) ──► places-service ──► MongoDB ep_places
                                                     │
                                                     └──► Kafka places.changes (compacted)
                                                            create/edit/restore → the place
                                                            delete              → tombstone (null)
                                                            │
                                                            └──► (F7) alert-service, (F8) weather
```

## 4. The files we touched

| File | What it does |
|---|---|
| [`services/places-service/src/index.ts`](../../services/places-service/src/index.ts) | The routes: CRUD, soft delete, restore, geocode, internal routes for the AI agent (F10) |
| [`services/places-service/src/logic.ts`](../../services/places-service/src/logic.ts) | Rules as pure functions: limits, the 20-place cap, cleaning geocode answers |
| [`services/places-service/src/events.ts`](../../services/places-service/src/events.ts) | Publishing to `places.changes`, including tombstones |
| [`services/places-service/src/model.ts`](../../services/places-service/src/model.ts) | The MongoDB shape and indexes |
| [`services/gateway/src/policy.ts`](../../services/gateway/src/policy.ts) | `/api/places` and `/api/geocode` → places-service |
| [`apps/web/src/pages/PlacesPage.tsx`](../../apps/web/src/pages/PlacesPage.tsx) | The page: list, add, inline edit, globe preview |
| [`apps/web/src/places/`](../../apps/web/src/places/) | `api.ts` (optimistic mutations), `PlaceForm`, `GeocodeSearch`, `PlaceCard`, `geo.ts`, `list.ts` |
| [`apps/web/src/earth/EarthGlobe.tsx`](../../apps/web/src/earth/EarthGlobe.tsx) | Place pins, circles, and "pick on globe" clicks |

The tombstone, in one line ([events.ts](../../services/places-service/src/events.ts)):

```ts
deleted: (placeId) => producer.publish(TOPICS.placesChanges, { key: placeId, value: null }),
```

"Same key as the place, but no value." In a compacted topic, that means "forget this place".

**A bug the tests caught:** we first built the "edit" rules from the "create" rules, *defaults included*. So sending just `{ radiusKm: 500 }` would quietly have reset the label, quake size and hazards to their defaults. A test failed, and we fixed it by keeping the fields and their defaults separate ([logic.ts](../../services/places-service/src/logic.ts)).

## 5. Try it yourself

With `npm run dev` running, log in and open http://localhost:5180/places.

1. Click **Add place**, type `Tokyo`, press ↓ then **Enter**. The globe flies there and draws a 300 km circle.
2. Drag the **Watch radius** slider and watch the circle grow and shrink live.
3. Click **Pick on globe**, then click anywhere on the globe: the coordinates change. Click **Add place**.
4. Click **Remove** on a card, then **Undo** in the message at the top (you have 6 seconds).
5. See the messages in Kafka: open Kafka UI at http://localhost:8080 → Topics → `places.changes` → Messages. You'll see each version of your place. After a delete, there's a message whose value is empty: the **tombstone**.
6. Or in PowerShell:
   ```powershell
   docker exec ep-kafka /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic places.changes --from-beginning --property print.key=true --timeout-ms 5000
   ```
7. Go back to **Live Earth**: your places show as green pins with their circles.
8. On Live Earth, open any event and click **Watch this area**: My Places opens with Add already filled in.

## 6. What can go wrong (and how you'd notice)

- **Saved in MongoDB but not announced on Kafka.** places-service saves first, then publishes. If Kafka were down at that moment, the request fails with an error, but the change is already saved, so F7 wouldn't hear about it until your next edit. Real systems fix this with an **outbox** (save the "to announce" note in the same database write). We note it as a known limitation.
- **Place search fails.** Open-Meteo might be slow or down. The search list shows a red message instead of results, and you can still **Pick on globe**.
- **Logged out after a restart.** Login sessions (refresh tokens) live in Redis, which started empty after the computer restarted during testing. You'd just log in again. Your places are safe in MongoDB.

## 7. Check yourself

1. What's the difference between soft delete and hard delete, and why does Undo need the soft kind?
2. What does "optimistic" mean in "optimistic update", and what happens if the server says no?
3. Why does the search box wait 250 ms before asking?
4. What is a tombstone, and why does `places.changes` need one?
5. Why isn't a 300 km "circle" near the North Pole a simple circle in latitude and longitude?

<details><summary>Answers</summary>

1. Soft delete just marks the place deleted (`deletedAt`), while hard delete erases it. Undo needs the data still to exist, so it can clear the mark (restore).
2. We assume the change will work and show it straight away. If the server refuses, the screen rolls back to how it was and a message explains why.
3. That's debouncing. Without it, typing "Tokyo" would send a request after every letter. With it, one request goes out when you pause.
4. A message with the place's key and an empty value, meaning "this place is gone". A compacted topic keeps only the latest message per key, so the tombstone is how other services learn a place was deleted.
5. Lines of longitude get closer together towards the poles, so the same 300 km covers more degrees of longitude up there. We draw a geodesic circle: points that are really 300 km away on the round Earth.
</details>

## 8. Words to know

[CRUD](../GLOSSARY.md#c) · [Soft delete](../GLOSSARY.md#s) · [Optimistic update](../GLOSSARY.md#o) · [Rollback](../GLOSSARY.md#r) · [Geocoding](../GLOSSARY.md#g) · [Debounce](../GLOSSARY.md#d) · [Combobox](../GLOSSARY.md#c) · [Compacted topic](../GLOSSARY.md#c) · [Tombstone](../GLOSSARY.md#t) · [Geodesic circle](../GLOSSARY.md#g)
