# Earth Pulse: Master Build Prompt

> **How to use this file:** this is the full specification of Earth Pulse. We build it **one feature at a time**, in the order below. To start a feature, say e.g. *"Build F2 from PROMPT.md."* Each feature follows the **Build → Test → Teach** loop (section 5). Progress is tracked in [ROADMAP.md](ROADMAP.md).

Related docs: [ARCHITECTURE](docs/ARCHITECTURE.md) · [API contracts](docs/API_CONTRACTS.md) · [Data sources](docs/DATA_SOURCES.md) · [UI guide](docs/UI_GUIDE.md) · [Glossary](docs/GLOSSARY.md) · [Lessons](docs/learn/README.md)

---

## 1. Product summary

**Earth Pulse** is a live, 3D view of what the planet is doing right now.

- It streams **real natural events** from free public feeds: earthquakes (USGS), wildfires, storms, volcanoes and floods (NASA EONET), and weather and air quality (Open-Meteo).
- Users save **places they care about** (home, family's city, a trip destination).
- When something happens near a saved place, they get a **live alert**. An **AI agent** (running on a free model on your own computer) then writes a plain-language **risk briefing**: what happened, how far away, how unusual it is for that area, how the weather affects it, and sensible next steps.
- Users can also **chat with the agent** ("Why so many quakes near Japan today?").

Everything updates **in real time** on a **spinning 3D Earth**, and the UI works on phones, tablets and desktops.

> Briefings are informational and **not official warnings**. The UI always points users to local authorities.

## 2. Core user journey

1. Sign up and log in.
2. **Live Earth:** a 3D globe shows quakes, fires, storms and more appearing live. Click anything to see details.
3. **My Places:** search "Pune" (or click the globe), set a radius (e.g. 200 km), a minimum quake size and the hazard types that matter.
4. Something happens nearby. A notification pops up, the place card turns to **Alert**, and an arc animates on the globe from the event to the place.
5. **Briefings:** the AI agent's report appears, with live progress while it works.
6. The agent may suggest an action (e.g. "Watch this new area too?"). The user **approves or denies** it.
7. **Ask Earth Pulse:** chat about any event or place. Places in answers are clickable and fly the globe there.
8. **Stats:** biggest quakes in the last 24 h, event counts, data-source health, and a timeline that replays the last 24 h.

Demo without waiting for a real disaster: `npm run replay -- --scenario noto-2024` replays the January 2024 M7.5 Japan earthquake sequence.

## 3. Tech stack

| Layer | Choice |
|---|---|
| Language | **TypeScript** everywhere |
| Monorepo | npm workspaces: `packages/*`, `services/*`, `apps/*`, `tools/*` |
| Backend (the "E" and "N" of MERN) | **Node.js 26 + Express**, one Express app per microservice |
| Database (the "M") | **MongoDB 7** via Mongoose. One database per service |
| Frontend (the "R") | **React** + Vite, React Router, TanStack Query, Tailwind CSS, Radix UI primitives, `motion` (animations), Recharts, sonner (toasts), react-markdown |
| 3D globe | **react-globe.gl** (three.js) with NASA Blue Marble textures |
| Messaging | **Apache Kafka** (KRaft, single node) via `kafkajs` |
| Cache / real-time helpers | **Redis 7** via `ioredis` |
| Live browser updates | **Socket.IO** (+ `@socket.io/redis-adapter`) |
| Validation / config | **zod** |
| Auth | JWT (`jsonwebtoken`) + `bcryptjs` |
| Logging | pino |
| AI agent | **LangGraph.js + LangChain.js** (our own agent loop) on a **free local model via Ollama** (`@langchain/ollama`). No paid AI |
| Embeddings / RAG | **Hugging Face** `Xenova/all-MiniLM-L6-v2` run locally with transformers.js (`@huggingface/transformers`) |
| Tests | **Vitest** |
| Local infra | **Docker Compose** (Mongo, Redis, Kafka, Kafka UI) |

Exact package and image versions are pinned in F0 and written to `package.json` / `docker-compose.yml`.

## 4. Architecture in one picture

```
Browser (React + 3D globe)
   │  HTTP /api/*  and  WebSocket (Socket.IO)
   ▼
gateway :4000 ──► auth-service :4001 · places-service :4003 · event-service :4004
                  alert-service :4005 · agent-service :4006 · ingest-service :4002

Kafka topics
  geo.events.raw   ingest → event-service, alert-service
  places.changes   places-service → alert-service, ingest-service   (compacted)
  weather.readings ingest → event-service
  alerts.created   alert-service → agent-service
  briefings.ready  agent-service → alert-service

Redis: rate limits · dedup · leader lock · GEO indexes · rankings · caches · debounce · pub/sub (live:*)
MongoDB: users · places · events · weather_readings · alerts · notifications · briefings · chats
```

Full details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). All request/response and event shapes: [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md).

**Ports:** gateway 4000 · auth 4001 · ingest 4002 · places 4003 · event 4004 · alert 4005 · agent 4006 · web 5180 · Kafka 9092 · Kafka UI 8080 · **Mongo 27018** · **Redis 6380**. Mongo and Redis use non-default ports because this machine already runs a local `mongod` on 27017 and `redis-server` on 6379. Leave those running.

## 5. Global rules (apply to every feature)

### 5.1 The Build → Test → Teach loop

Every feature goes through these steps, in order:

1. **Build** only that feature (plus any small shared code it needs). Don't start the next feature.
2. **Test:**
   - Write Vitest tests for its logic, then run `npm test`.
   - Run the type check.
   - Run the feature for real (the "How to test" steps), and show the result: command output, screenshots of the UI at phone and desktop widths.
3. **Teach:**
   - Explain the feature in chat for a complete beginner.
   - Save the lesson as `docs/learn/F<n>-<short-name>.md` using the template in [docs/learn/README.md](docs/learn/README.md).
   - Add new terms to [docs/GLOSSARY.md](docs/GLOSSARY.md).
4. **Update docs:** tick Built / Tested / Lesson in [ROADMAP.md](ROADMAP.md), and update the README quick start and the API/architecture docs if anything changed.

### 5.2 Code conventions

- **One responsibility per service.** Services talk through Kafka events or the documented internal REST endpoints. A service never reads another service's database.
- **Validation:**
  - Validate all input (HTTP bodies, query params, Kafka messages, external feed data) with zod.
  - Return errors as `{ "error": { "code", "message", "details?" } }`.
- **Config:**
  - All config comes from environment variables, validated at startup. The root `.env` is shared, and `.env.example` documents every variable.
  - Secrets are never committed.
- **Kafka messages:**
  - Every Kafka message uses the shared envelope `{ eventId, type, version, occurredAt, source, payload }`.
  - Consumers are **idempotent**: each `eventId` is processed once.
  - After 3 failed tries, a message goes to `<topic>.dlq`.
- **Health:** every service exposes `GET /health` and logs with pino (pretty output in dev).
- **Internal calls:** they carry the `x-internal-token` header. The gateway removes any client-sent `x-user-*` headers and sets `x-user-id` itself.
- **Code style:** small, readable modules, with comments only where the *why* isn't obvious. Pure functions for business rules (severity, matching, normalizing) so they're easy to test.

### 5.3 Git rules

- Commit or push **only when the user asks**.
- **Never add a `Co-Authored-By: Claude …` line** (or any Claude co-author trailer) to commit messages.
- Never commit `.env` files or other secrets.

### 5.4 UI rules (see [docs/UI_GUIDE.md](docs/UI_GUIDE.md))

- **Responsive:** works at **375 px (phone), 768 px (tablet) and desktop**, with **no horizontal scrolling**.
  - Phones get a bottom tab bar and bottom sheets.
  - Desktop gets a sidebar and side panels.
- **Interactive:**
  - Hover and focus feedback, click for details.
  - Live updates without refreshing.
  - Optimistic updates, and **undo** for destructive actions.
- **Every data view has loading (skeleton), empty and error (with retry) states.**
- **Accessible:**
  - Works with the keyboard alone, with visible focus.
  - ARIA labels on icon buttons, good contrast.
  - Never uses color alone to carry meaning (shapes and labels too).
- `prefers-reduced-motion`: no auto-rotate, no ripples, no animated arcs.
- Dark theme by default, with a light toggle.

### 5.5 Data and safety rules

- **No API keys and no paid services anywhere.** Every data feed is free, and the AI runs on free models on this computer (Ollama for the agent, Hugging Face for embeddings).
- **Show attributions** in the UI footer and README: USGS, NASA EONET, Open-Meteo (CC BY 4.0) and NASA Blue Marble.
- **Respect the feeds:** poll no faster than the cadences in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md), and cache anything that is requested on demand.
- **AI cost and safety:**
  - The AI is off unless `AGENT_ENABLED=true`. It only ever uses a free local model (Ollama); no paid AI provider is used anywhere.
  - Briefings are debounced and capped per day, and each agent run has a token budget.
  - Every briefing ends with the "not an official warning" note.

---

## 6. Features (build in this order)

Each feature lists: **Goal · Depends on · Scope · Acceptance criteria · How to test · What you'll learn**.

---

### F0: Foundation

**Goal:** an empty-but-working skeleton: the monorepo, the local infrastructure, and the shared code every service will reuse.

**Depends on:** nothing. Docker Desktop must be installed and running. At the last check the Docker CLI (v29) was installed but the engine wasn't running.

**Scope**
- Repo:
  - `git init`, `.gitignore`, `.env.example`, root `package.json` with workspaces and scripts (`infra:up`, `infra:down`, `infra:reset`, `infra:status`, `topics`, `dev`, `typecheck`, `test`), `tsconfig.base.json`. A `build` script arrives in F13; until then services run TypeScript directly with tsx.
  - Node 26 is installed with npm 8.10. If npm 8 misbehaves with workspaces on Node 26, propose updating npm, and ask before changing anything global.
- `docker-compose.yml`:
  - `mongo` (host 27018), `redis` (host 6380, append-only on), `kafka` (KRaft single node; listeners 9092 for the host and 29092 for containers), `kafka-ui` (8080).
  - A `kafka-init` job creates every topic with 3 partitions: `geo.events.raw`, `places.changes` (**`cleanup.policy=compact`**), `weather.readings`, `alerts.created`, `briefings.ready`, the learning-only `demo.events`, plus a `.dlq` topic for each.
- `packages/common`:
  - `config` (zod env loader; loads root `.env` via `process.loadEnvFile`), `logger` (pino).
  - `kafka` (producer helper supporting `null` tombstones; consumer runner with Redis idempotency `idem:{groupId}:{eventId}`, 3 retries with backoff, then DLQ).
  - `redis` (ioredis factory), `mongo` (mongoose connect with `dbName`).
  - `events` (topic names, envelope schema, payload schemas from API_CONTRACTS), `http` (Express 5 app factory with JSON, `/health`, 404 and error handler, `requireInternal`, `requireUser`, server start and clean shutdown; Express 5 forwards async errors on its own), `geo` (haversine distance, bearing → compass point, circle polygon).
- A tiny `services/_template` (port 4099) showing how a service is wired, copied for each new service. It has a demo: `POST /demo/publish` and `GET /demo/received` on the `demo.events` topic.

**Acceptance criteria**
- [ ] `npm run infra:up` starts Mongo, Redis, Kafka and Kafka UI. All containers are healthy.
- [ ] Kafka UI at http://localhost:8080 lists all topics. `places.changes` shows `cleanup.policy=compact`.
- [ ] `npm run typecheck` and `npm test` pass.
- [ ] The template service starts, connects to Mongo/Redis/Kafka and answers `GET /health` with `{status:"ok"}` and per-dependency checks.
- [ ] Kafka wrapper tests prove that a duplicate `eventId` is processed once and a failing handler ends in the DLQ.

**How to test**
- Automated: tests for envelope/schema validation, geo helpers and the Kafka consumer logic (with fakes).
- Try it yourself:
  1. `npm run infra:up`
  2. Open Kafka UI.
  3. `docker exec ep-redis redis-cli ping` and expect `PONG`.
  4. `docker exec ep-mongo mongosh --quiet --eval "db.adminCommand('ping')"` and expect `ok: 1`.
  5. `npm run dev`, then open `http://localhost:4099/health`. Publish a normal, a duplicate and a failing demo message.

**What you'll learn:** what a monorepo is · what Docker and containers are · what MongoDB, Redis and Kafka each do (first look) · what a Kafka topic, partition and compacted topic are · environment variables · health checks · why "process each message once" (idempotency) matters · what a dead-letter queue is.

---

### F1: Auth, API gateway and app shell

**Goal:** users can register and log in. Every browser request goes through one front door (the gateway). The web app has its responsive frame.

**Depends on:** F0.

**Scope**
- `auth-service` (:4001, DB `ep_auth`):
  - `users` collection with a unique email.
  - Register, login, refresh, logout, me.
  - bcrypt password hashing. Access JWT lasts 15 min (HS256, `JWT_ACCESS_SECRET`, includes a `jti`).
  - Opaque (random, meaningless) refresh token kept in Redis for 30 days, **rotated on every refresh**.
  - Logout deletes the refresh token and adds the access token's `jti` to `deny:jti:{jti}` until it expires. Logout is a public path, so it still works after the access token expired.
  - Only a SHA-256 hash of each refresh token is stored (`refresh:{hash}`).
- `gateway` (:4000):
  - Proxies `/api/*` to the services. Verifies the JWT, checks the denylist, strips client `x-user-*` headers, and sets `x-user-id` + `x-internal-token`.
  - Redis fixed-window **rate limits** `rl:{scope}:{id}:{window}`:
    - general: 300/min per IP
    - auth: 20/min per IP
    - geocode: 30/min per user
    - chat messages: 10/min per user
  - **Socket.IO** server (path `/socket.io`) with the Redis adapter:
    - Anonymous sockets join room `global`. Authenticated sockets also join `user:{id}`.
    - It subscribes to Redis `live:global` and `live:user:*`, and emits to local sockets with `io.local` (avoids duplicate emits across gateway instances).
  - `GET /api/health` aggregates every service's health.
- `apps/web`:
  - Vite + React + TS + Tailwind setup. The Vite dev server proxies `/api` and `/socket.io` to :4000.
  - Login and Register pages with validation and friendly errors.
  - Auth context: the access token is kept in memory and the refresh token in localStorage (reads wrapped in try/catch). The fetch client refreshes automatically on a 401.
  - App layout: **sidebar on desktop, icon rail on tablet, bottom tab bar on phones**. Top bar with the connection indicator (Live / Reconnecting / Offline), theme toggle, user menu, and a placeholder notification bell.
  - Protected routes for Places, Briefings and Ask. Live Earth and Stats are public.
  - Toasts (sonner).

**Acceptance criteria**
- [ ] Register, then log out, then log back in, all through the gateway. Wrong password gives a clear error, and duplicate email gives a clear error.
- [ ] An expired or denylisted token gets a 401. Refresh rotation works, and an old refresh token is rejected.
- [ ] The 21st login attempt in a minute gets a 429 with a friendly UI message.
- [ ] The socket connects. The indicator shows **Live**, and **Reconnecting** when the gateway stops.
- [ ] The layout works at 375 / 768 / 1280 px with no horizontal scroll. Keyboard navigation reaches every nav item.

**How to test**
- Automated: auth service (hashing, token issue/rotation/denylist) and gateway middleware (header stripping, rate-limit logic).
- Try it yourself: register in the browser, inspect the refresh token in Redis with `redis-cli -p 6380 --scan --pattern 'refresh:*'`, stop the gateway and watch the indicator, then resize the browser.

**What you'll learn:** client vs server · what an API and REST endpoint are · what an API gateway is and why it's the only door · passwords vs password hashes · what a JWT is (and why it expires) · access vs refresh tokens · rate limiting · WebSockets vs normal requests · React components, routes and state · responsive design basics.

---

### F2: Live earthquake pipeline

**Goal:** real earthquakes flow from USGS into Kafka, get stored in MongoDB, and become queryable and pushed live.

**Depends on:** F1.

**Scope**
- `ingest-service` (:4002):
  - **USGS poller** fetches `all_hour.geojson` every **60 s**, and `all_week.geojson` once when it becomes leader (backfill, so the globe's 7-day view has data).
  - **Leader lock** `lock:ingest:leader` (`SET NX PX 90000`, renewed every 30 s) so that only one instance polls.
  - Normalizes each feature to a **GeoEvent**: `id = "usgs:{id}"`, `location = [lon, lat]` only, **depth moved to `details.depthKm`**, severity from magnitude, `sourceUpdatedAt` from `properties.updated`. Non-earthquake types (quarry blasts, explosions) are skipped.
  - **Dedup** with `dedup:usgs:{id}:{updated}` (8 days, longer than the weekly backfill), so only new or revised quakes are published, to `geo.events.raw` with key `usgs:{id}`.
  - **Source health** hash `source:usgs` (lastPollAt, lastOkAt, lastError, lastCount, emittedTotal) and `GET /sources`.
- `event-service` (:4004, DB `ep_events`):
  - Consumer group `event-store` upserts into `events` (`_id` = GeoEvent id). If the magnitude or title changes, it pushes to `revisions` (keep the last 20). It sets `lastSeenAt`.
  - Indexes: `location` **2dsphere**, `{category:1, time:-1}`, TTL 90 days on `lastSeenAt`.
  - Redis:
    - `geo:events:active` (GEOADD for active events) + `until:events:active` (scored by "active until", used to trim it; was `time:events:active` before F5)
    - `rank:quakes:24h` (ZSET by magnitude) + `time:quakes:24h` (ZSET by time, used to trim entries older than 24 h)
    - `cache:events:{hash}` (15 s cache for list queries)
  - Publishes `{event:"event:upserted", data}` to Redis `live:global` after each store.
  - REST: `GET /events`, `GET /events/near` (uses `$geoNear` and returns `distanceKm`), `GET /events/:id`.
- Gateway routes `/api/events*` and `/api/sources`.

**Acceptance criteria**
- [ ] Within about 1 min of `npm run dev`, `events` in Mongo holds the last day's quakes. Kafka UI shows messages on `geo.events.raw`.
- [ ] Re-polling the same feed publishes **nothing new** (dedup). A USGS magnitude revision adds a `revisions` entry.
- [ ] `GET /api/events?window=24h` and `GET /api/events/near?lat=35.68&lon=139.69&radiusKm=500` return correct results. `explain()` shows the 2dsphere index in use.
- [ ] Running two ingest instances doesn't produce double polling (leader lock).
- [ ] `GET /api/sources` shows USGS healthy.

**How to test**
- Automated: USGS normalizer (fixtures, including the 3-coordinate depth case), severity mapping, dedup key logic.
- Try it yourself: watch messages arrive in Kafka UI, query `/api/events` in the browser, inspect Redis rankings with `ZREVRANGE rank:quakes:24h 0 4 WITHSCORES`.

**What you'll learn:** polling an external API · data normalization · Kafka producers, consumers and consumer groups · message keys and partitions · upserts · MongoDB documents, indexes and the 2dsphere index · GeoJSON and `[lon, lat]` order · Redis GEO sets and sorted sets · caching with a TTL · leader election with a lock.

---

### F3: 3D Live Earth (earthquakes)

**Goal:** the signature screen, a real-time 3D globe of earthquakes.

**Depends on:** F2.

**Scope (apps/web)**
- `Globe` component (react-globe.gl, lazy-loaded):
  - Blue Marble day texture, night-lights texture, bump map, starfield and atmosphere glow.
  - **Day/night shader**, driven by the real sun position (subsolar point computed in code, updated every minute).
  - Slow auto-rotate that pauses while the user interacts.
- Quake layer:
  - Points colored and raised by magnitude (see UI_GUIDE ramp). Points are merged into one mesh only above 4,000 points, because merged points can't be hovered or clicked (1,931 unmerged points ran at 53 fps).
  - **Ripple ring** on every *new* live quake, sized by magnitude.
- **Event list** next to the globe, sorted newest first. Hovering a row highlights the point on the globe. Clicking a row (or the point) **flies the camera** there and opens the details view.
- **Details view:**
  - Title, magnitude, severity badge, depth, local and relative time, coordinates, revision history and a USGS link.
  - A "Watch this area" button (wired up in F6).
  - **Side panel** on desktop, **swipe-up bottom sheet** on phones (peek / half / full).
- Controls:
  - Time window (1h / 24h / 7d), a magnitude filter, search (events in view) with fly-to.
  - **Live ticker** of the 5 latest arrivals.
- Live: the Socket.IO `event:upserted` event updates the TanStack Query cache in place, with no refetch.
- Low-power mode (narrow screen or ≤4 CPU cores): smaller textures, no bump map or atmosphere, lower point resolution.
- Reduced motion: no auto-rotate, no ripples.
- Footer attributions.

**Acceptance criteria**
- [ ] The globe loads with real quakes. A newly arriving quake appears with a ripple **without refreshing the page**.
- [ ] The day/night boundary matches the real current time (sanity-check against a sunrise map).
- [ ] List ↔ globe hover sync works both ways, and click flies to the event.
- [ ] At 375 px the details view is a bottom sheet that drags between snap points. The globe rotates with touch drag and zooms with pinch.
- [ ] 2,000+ points stay smooth (no visible stutter while rotating on a normal laptop).
- [ ] With `prefers-reduced-motion`, there is no auto-rotate and there are no ripples.

**How to test**
- Automated: sun-position math, magnitude → color/altitude mapping, cache-merge helper.
- Try it yourself: open http://localhost:5180, wait for a live quake (or replay one in F4), resize to phone width, try keyboard navigation of the list, turn on reduced motion in the OS.

**What you'll learn:** how a 3D scene works (camera, textures, layers) · latitude and longitude on a sphere · why the day/night line moves · React state vs server state (TanStack Query) · updating the UI from live socket messages · performance tricks (lazy loading, merged meshes) · bottom sheets and responsive panels · accessibility basics.

---

### F4: Replay tool

**Goal:** demo and test with historic disasters on demand, instead of waiting for a real one.

**Depends on:** F2 (F3 to see it).

**Scope (`tools/replayer`)**
- CLI: `npm run replay -- --scenario <name> [--speed 600] [--dry-run]`.
- Scenarios (a region + time window + minimum magnitude, fetched from **USGS FDSN** `fdsnws/event/1/query`):
  - `noto-2024`: around 37.5°N 137.2°E, 200 km, 2024-01-01T07:00Z to 2024-01-03, M ≥ 3.5.
  - `turkey-2023`: around 37.2°N 37.0°E, 300 km, 2023-02-06 to 2023-02-08, M ≥ 4.0.
- Each quake is re-published to `geo.events.raw` with **times shifted so the sequence happens "now"** (spacing divided by `--speed`).
  - The id becomes `replay:{scenario}:{usgsId}`, the title is prefixed `[Replay]`, and `replay: { scenario, originalTime }` is set.
- The UI shows a "Replay" badge on replayed events.

**Acceptance criteria**
- [ ] `npm run replay -- --scenario noto-2024 --speed 600` streams the sequence. The globe shows quakes rippling near Noto in time order.
- [ ] Replayed events are clearly labelled and don't overwrite real events.
- [ ] `--dry-run` prints what would be sent without publishing.

**How to test**
- Automated: time-shift math and scenario query building.
- Try it yourself: run a replay while watching the globe and Kafka UI.

**What you'll learn:** querying historical data · why demos need reproducible data · time shifting · CLIs in Node · how producers can come from anywhere (not just services).

**As built (2026-12-19):** the USGS normalizer is shared from `packages/common/src/sources/usgs.ts`. Replays get `expireAt` (+24 h, TTL index) and stay out of the Redis leaderboard and active set. `npm run replay -- --list` and `--clear` (via event-service `DELETE /internal/replays`, internal token only) were added. The UI shows a REPLAY tag and the original time.

---

### F5: NASA natural events (wildfires, storms, volcanoes, floods…)

**Goal:** the globe shows more than quakes: live NASA-tracked natural events.

**Depends on:** F2, F3.

**Scope**
- `ingest-service` **EONET poller**:
  - Fetches `eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30` every **10 min**.
  - Normalization:
    - The latest geometry gives `location`, the time and the magnitude (e.g. storm wind in kts).
    - A series of Points becomes `track` (a storm path).
    - A Polygon uses its **centroid** for `location` and keeps the polygon in `details.polygon`.
    - `category` comes from EONET's category id.
  - Severity: storms by wind (<34 kts minor, 34–63 moderate, 64–95 severe, ≥96 extreme). Wildfires, floods and landslides are moderate. Volcanoes are severe. Everything else is minor.
  - Dedup: `dedup:eonet:{id}:{geometryCount}:{lastDate}`.
  - Source health: `source:eonet`.
  - Events that disappear from the open list are published as `status: "closed"`.
- `event-service` stores `track` as a GeoJSON LineString. Closed events leave `geo:events:active`.
- Globe:
  - **Category markers** with an icon and color per category (shape + color, per UI_GUIDE).
  - **Storm tracks as paths**, with a marker at the latest position. The path extends live when EONET adds points.
- **Category filter chips** (multi-select, remembered per browser).

**Acceptance criteria**
- [ ] Open wildfires, storms and volcanoes appear on the globe with distinct icons. Storm paths render and extend after an update.
- [ ] Filter chips show and hide categories instantly, and the event list follows the filter.
- [ ] Closed events drop off the "open" view.

**How to test**
- Automated: EONET normalizer (Point series, Polygon centroid, closed events) and severity rules.
- Try it yourself: compare a storm on the globe with its EONET link, and toggle the chips.

**What you'll learn:** working with a second data source · mapping different shapes into one schema · GeoJSON Points vs LineStrings vs Polygons · centroids · event lifecycles (open → closed).

**As built (2026-12-19):** natural events show while open (updated in the last 30 days), not by the quake time window; the web loads them with `/api/events?window=30d&by=updated&status=open`. Ingest remembers open events in `eonet:open` to publish closings, and never closes anything on an empty answer. `time:events:active` became `until:events:active`.

---

### F6: My Places

**Goal:** users save the places they care about, with their own alert rules.

**Depends on:** F1, F3.

**Scope**
- `places-service` (:4003, DB `ep_places`):
  - Place fields: `{ userId, name, label: home|family|trip|other, location Point, radiusKm 10–1000, minMagnitude 2.5–8.0, categories[], deletedAt?, createdAt, updatedAt }`. Max 20 places per user.
  - Indexes: `{userId:1, deletedAt:1}`, `location` 2dsphere.
  - REST: list, create, update, **soft delete**, **restore** (supports undo).
  - `GET /geocode?q=` proxies Open-Meteo geocoding, cached `cache:geocode:{q}` for 24 h.
  - Internal: `GET /internal/places?userId=` and `POST /internal/places` (for the agent in F10).
  - Every create/update/restore publishes the place to **`places.changes`** (key = placeId). Delete publishes a **tombstone** (`null` value).
- UI, **My Places** page:
  - Place cards with a status badge (wired up in F7).
  - **Add place:**
    - Search with **autocomplete** (debounced, keyboard-navigable list).
    - Or **"Pick on globe"**: a mini globe where clicking drops a pin.
  - The **radius slider redraws the circle live** on the mini globe.
  - Min-magnitude slider and hazard toggle chips.
  - **Inline edit.**
  - **Delete with an Undo toast** (optimistic, calls restore).
  - The "Watch this area" button from F3 opens Add Place pre-filled.
- Places show on the Live Earth globe as pins with translucent radius circles.

**Acceptance criteria**
- [ ] Create, edit, delete and undo all work and feel instant (optimistic UI, rolled back on error).
- [ ] Kafka UI shows `places.changes` messages, including a tombstone after delete.
- [ ] Autocomplete works with the keyboard (arrows / Enter / Esc). Picking on the globe sets the coordinates.
- [ ] The page is usable at 375 px: one column, collapsible globe preview, large touch targets.

**How to test**
- Automated: place validation, geodesic circle polygon, tombstone publishing.
- Try it yourself: add "Tokyo" with a 300 km radius and watch the circle on the globe. Delete it, undo it, and check the topic in Kafka UI.

**What you'll learn:** CRUD · soft delete vs hard delete · optimistic UI and undo · geocoding · **compacted topics and tombstones** (Kafka remembering "the latest version of each thing") · debouncing user input · forms and accessibility.

**As built (2026-12-19):** geocode results carry a ready-made `label`; edits only change the fields sent (the edit schema has no defaults); restore re-checks the 20-place limit; the place list on screen is updated optimistically and rolled back on error; place pins and circles also show on Live Earth for logged-in users.

---

### F7: Alerts and notifications

**Goal:** when an event happens near a saved place, the right user is told instantly.

**Depends on:** F2, F6 (use F4 to test).

**Scope**
- `alert-service` (:4005, DB `ep_alerts`):
  - **Read model rebuild:**
    - On start, reset consumer group `alert-places` to the earliest offset and replay the compacted `places.changes` topic into Redis: `places:geo` (GEO set) and `place:{placeId}` (rules + userId). A tombstone removes both.
    - A newly seen place triggers **"already nearby" alerts** for open events within its radius in the last 7 days, using event-service `GET /events/near`.
  - **Matcher** (group `alert-matcher` on `geo.events.raw`):
    1. `GEOSEARCH places:geo FROMLONLAT lon lat BYRADIUS 1000 km ASC WITHDIST`.
    2. For each place, check: inside its `radiusKm`; category enabled; quakes at or above `minMagnitude`; weather/AQ events only for their own place; event open; event time within the last 24 h (replays count as "now").
  - **Dedup** with `alert:dedup:{placeId}:{eventId}` (7 days) plus a **unique Mongo index** `{placeId, eventId}`.
  - Alert fields: `{ userId, placeId, placeName, eventId, event snapshot, distanceKm, bearing (e.g. "NE"), reason: match|nearby-on-add, briefingId?, read, createdAt }`.
  - Produces **`alerts.created`** (key userId). Stores a **notification**. Publishes `alert:created` and `notification:new` to `live:user:{userId}`.
  - REST: alerts list and mark read, notifications list, unread count, mark read / read all.
- UI:
  - **Notification bell** with a live unread count and a popover list.
  - **Toast** on each alert ("M5.2 quake 120 km NE of Pune"), with a "View" action.
  - **Alert arc** animating on the globe from the event to the place.
  - **Place status badges:** All quiet / N alerts in 24 h.
  - An alerts list on each place card.

**Acceptance criteria**
- [ ] With a place near Wajima (150 km, M4.5+), `npm run replay -- --scenario noto-2024` produces live alerts, toasts and arcs, with **no duplicates** even if events are re-sent.
- [ ] Clearing the Redis keys `places:geo` and `place:*` and restarting alert-service rebuilds the index from the compacted topic, and matching still works.
- [ ] Adding a place next to an active wildfire immediately creates an "already nearby" alert.
- [ ] The bell count updates live and "mark all read" clears it.

**How to test**
- Automated: matching rules (a pure function), bearing/distance, dedup logic.
- Try it yourself: run the Noto replay with the place saved, then do the rebuild test above.

**What you'll learn:** event-driven fan-out (two consumer groups reading the same topic) · read models / CQRS in plain words · rebuilding state by replaying a log · Redis GEOSEARCH · deduplication at two levels · pub/sub to push live notifications.

**As built (2026-12-19):** the rewind is done by the consumer itself on joining (works right after a restart); "already nearby" checks wait until the replay has caught up, so deleted places never alert; natural events count by their latest update; `GET /api/alerts/summary` feeds the place badges.

---

### F8: Weather and air quality

**Goal:** add live weather and air-quality context for each saved place, and alert on extremes.

**Depends on:** F6, F7.

**Scope**
- `ingest-service` **weather poller**:
  - Keeps its own place list by consuming `places.changes` (group `ingest-weather-places`, rebuilt from the earliest offset on start) into `ingest:places`.
  - Every **30 min**, for each place (coordinates rounded to 0.1° and de-duplicated), fetches Open-Meteo:
    - forecast `current=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,weather_code`
    - air quality `current=us_aqi,pm2_5`
  - Publishes a **WeatherReading** to **`weather.readings`** (key placeId).
  - **Extremes** become GeoEvents (`source: open-meteo`, category `weather` or `airQuality`, `details.placeId`) and go to `geo.events.raw`, so they flow into alerts automatically:
    - gusts ≥ 75 km/h (≥ 100 is extreme)
    - temperature ≥ 40 °C or ≤ −20 °C
    - precipitation ≥ 7.5 mm per 15 min
    - US AQI ≥ 151 (151–200 moderate, 201–300 severe, ≥ 301 extreme)
  - Source health: `source:open-meteo`.
- `event-service`:
  - Consumer group `weather-store` writes to **`weather_readings`**, a **time-series collection** (`timeField: time`, `metaField: placeId`, expires after 30 days).
  - `GET /weather/:placeId?hours=48` (requires an owned place).
- UI: small temperature, wind and AQI sparklines (Recharts, with tooltips) on each place card, and a current-conditions chip.

**Acceptance criteria**
- [ ] Readings appear for each place within one poll cycle. Charts show the last 48 h.
- [ ] A forced extreme (with a test override of the thresholds) produces a normal alert for that place only.
- [ ] Deleting a place stops its weather polling (tombstone handled).

**How to test**
- Automated: threshold rules, coordinate rounding and dedup, reading schema.
- Try it yourself: add a place, wait for (or trigger) a poll, open the place card charts.

**What you'll learn:** time-series data and why MongoDB has a special collection for it · one service consuming another's compacted topic · reusing a pipeline (extremes become normal events) · charts in React.

**As built (2026-12-19):** weather events are private to the place's owner (kept out of public lists, map views and the live broadcast); one extreme event per place, kind and day; a 1-minute due check gives new places weather within a minute; `WEATHER_THRESHOLDS` and `POST /internal/weather/poll` exist for testing.

---

### F9: AI risk briefings (LangGraph agent on a free local model)

**Goal:** an AI agent investigates each meaningful alert and writes a clear, sourced risk briefing.

**Depends on:** F7 (F8 is useful). Needs **Ollama** installed on this computer with a small model pulled (free; the user installs it, or approves the install). No accounts, keys or paid services.

**Scope (`agent-service` :4006, DB `ep_agent`)**
- **Our own agent, built with LangGraph.js + LangChain.js.** agent-service runs the agent loop itself (no hosted agent service).
  - **The model:** a small open model running on this computer through **Ollama**, via LangChain's `ChatOllama` (`@langchain/ollama`). Free: no account, no key, no cost per use. Settings: `OLLAMA_URL` (default `http://localhost:11434`) and `OLLAMA_MODEL` (a small model that supports tool calling, around 3 billion parameters; chosen and tested at F9 start). One small factory (`src/agent/model.ts`) creates it, and tests swap in LangChain's fake chat model. **No paid AI provider is used.**
  - On this laptop (2-core i5-7200U, 16 GB RAM, 2 GB GPU) expect slow answers (a briefing may take minutes). Because small local models are weaker, prompts stay short and explicit, the tool-round cap applies, and the `check` step's rubric catches missing pieces.
  - Packages: `@langchain/langgraph`, `@langchain/core`, `@langchain/ollama`, `@langchain/langgraph-checkpoint-mongodb`. Pin exact versions when F9 starts.
  - Code lives in `services/agent-service/src/agent/*` (graph, nodes, tools, prompts), so the rest of the service doesn't depend on LangGraph details.
- **Tools** (LangChain `tool()` with zod input schemas, run by agent-service):
  - `search_events(lat, lon, radius_km, since, categories)` and `get_event(id)` → event-service
  - `historical_quakes(lat, lon, radius_km, years, min_mag)` → USGS FDSN, summarized (counts by magnitude band, the 5 largest, per-decade counts), cached `cache:fdsn:{hash}` for 24 h
  - `get_weather(lat, lon)` and `get_air_quality(lat, lon)` → Open-Meteo, cached `cache:weather:*` / `cache:aq:*` for 15 min
  - `get_user_places()` → places-service
  - Tools are safe to repeat (read-only, cached), so a resumed run can call them again.
- **The briefing graph** (a LangGraph `StateGraph`). The state holds the alert(s), place, messages, tool results, draft, check result and progress:
  ```
  START → research ⇄ tools → write → check ──pass──► END
                                        └─fail (once)─► write
  ```
  - `research`: an "Earth analyst" system prompt; the model decides which tools to call (`bindTools`), and the `tools` node (`ToolNode`) runs them, looping until it has enough, with a hard cap of 8 tool rounds.
  - `write`: writes the markdown briefing from the gathered facts.
  - `check`: a grader step. The model scores the draft against the **rubric** and returns structured output (`withStructuredOutput`, zod) `{ pass, missing[] }`. If it fails, `write` runs once more with the missing items; after that it's accepted with a note. Rubric:
    - event facts with source links
    - distance and direction from the place
    - historical context with real numbers from the tool
    - weather/AQ effects
    - plain-language practical steps pointing to official agencies
    - no invented figures
    - the "not an official warning" note
- **Saving progress (checkpointer):** `MongoDBSaver` stores the graph state after every step in `ep_agent` (thread id = briefing id). On startup, agent-service finds briefings still `running` and resumes their threads, so a crash doesn't start the briefing over.
- **Briefing trigger** (group `agent-briefings` on `alerts.created`):
  - Only severity ≥ moderate.
  - **Debounce** `debounce:briefing:{placeId}` (30 min). Alerts that land inside the window attach to the current briefing, so a quake swarm gives one report.
  - **Daily cap** counter `agent:daily:{YYYY-MM-DD}`.
- **Load guards:** `AGENT_ENABLED=false` (the default) keeps everything else working with no AI at all. Each run has a token budget (`AGENT_RUN_MAX_TOKENS`, counted from the model's usage data) and a time limit; when either is reached, the run stops with status `failed` and a clear error. The model is free, so these protect the laptop's time and CPU, not money. Briefings run one at a time.
- **Briefing** fields: `{ userId, placeId, placeName, alertIds[], eventIds[], status: queued|running|done|failed|skipped, progress[{at,label}], report (markdown), threadId, usage {inputTokens, outputTokens}, read, createdAt, completedAt, error? }`.
  - Progress labels such as "Checking quake history…" come from the graph's stream (`streamMode: "updates"`: which node finished, which tool was called) and are published live as `briefing:progress`.
  - When done, it produces **`briefings.ready`**. alert-service links the briefing to its alerts and notifies the user.
- UI, **Briefings** page:
  - Cards with status and **live progress steps**.
  - Expandable markdown report with source links.
  - Filters (place, severity, unread) and mark read.
  - "Briefing" links from alerts and from the globe details panel.

**Acceptance criteria**
- [ ] A Noto replay with a watched place gives **exactly one** briefing (debounce), with live progress, a report that cites the historical-quake numbers and current weather, and the disclaimer.
- [ ] The `check` step really runs: a draft missing the disclaimer is sent back to `write` (shown in a test with a fake model).
- [ ] Killing agent-service mid-briefing and restarting it resumes from the last checkpoint instead of starting over (tools already run aren't repeated unless needed).
- [ ] With `AGENT_ENABLED=false`, alerts still work and no AI model is called.
- [ ] The briefing graph runs on the free local model (Ollama) and, in tests, on LangChain's fake model, with no code change between them.

**How to test**
- Automated (no AI model calls at all): run the graph with LangChain's fake chat model and an in-memory checkpointer (`MemorySaver`) to test the routing (research ⇄ tools, check pass/fail, the tool-round cap). Also test debounce/cap logic, tool input validation, the FDSN/weather summarizers, and node → progress-label mapping.
- Try it yourself: before running, confirm credentials and the expected cost. Then run the Noto replay and watch the Briefings page.

**What you'll learn:** what an AI agent is (a model that decides which tools to call) · LangChain (the building blocks: model, tools, prompts) vs LangGraph (the flowchart that runs them: state, nodes, edges) · tools and tool calls · checkpoints and resuming · a grader step that checks the agent's work against a rubric · streaming progress · debouncing and cost control · why AI output needs sources and disclaimers.

**As built (2026-12-20):** model Qwen 2.5 3B via Ollama; graph `research ⇄ tools → gather → write → check`; code writes the facts sections (what happened, how close) and the sources, the model writes the judgement sections; the check = fixed rules + a model fact-check against the facts (JSON, zod); a 60 s wait before starting so a swarm makes one briefing; one briefing at a time; tests use our `ScriptedChatModel`.

---

### F10: Human-in-the-loop approvals

**Goal:** the agent can *suggest* an action, but a human must approve it before it happens.

**Depends on:** F9, F6.

**Scope**
- New tool `add_watched_place(name, lat, lon, radius_km)`. It never runs straight away: the graph routes it to an **`approval` node** that calls LangGraph's **`interrupt()`** with a description of the action.
- When the graph is interrupted:
  - The checkpointer has already saved the state, so the run can wait for minutes or days, and survive restarts, without using any compute.
  - agent-service stores a pending approval on the briefing or chat (with the tool call id), sends `approval:requested` live and creates an `approval` notification.
- `POST /api/approvals/:toolCallId { decision: "allow" | "deny" }` resumes the graph with `new Command({ resume: { decision } })`:
  - on allow, the `approval` node runs the tool through places-service `POST /internal/places` (which publishes to `places.changes` as normal) and returns the result to the agent;
  - on deny, it returns "the user declined" to the agent, which carries on without it.
- UI: an **Approve / Deny card** inside the briefing (and in chat) with a clear description of what will happen, and loading and result states.

**Acceptance criteria**
- [ ] Nothing is added until the user clicks Approve. Deny leaves everything unchanged and the agent continues gracefully.
- [ ] After approval, the new place appears in My Places and on the globe within seconds.
- [ ] A pending approval survives an agent-service restart (still shown, still actionable), because it lives in the checkpoint.

**How to test**
- Automated: with a fake model that asks for `add_watched_place`, the graph stops at `interrupt()`; resuming with deny never calls places-service; resuming with allow calls it exactly once.
- Try it yourself: ask the agent (in a briefing or chat) to suggest watching a nearby area, then approve and deny in turn.

**What you'll learn:** why risky AI actions need human approval · LangGraph interrupts (pause, save, resume with the human's answer) · designing clear approval UI.

**As built (2026-12-20):** add_watched_place is bound to the model but runs only in the `approval` node (one `interrupt()` per visit, at most one question per briefing, zod-checked). A paused briefing has status `waiting` and frees the worker. The answer resumes with `Command({ resume })` + `interruptAfter: ["approval"]`, so the place appears in ~3 s and the writing continues later. Code decides when a suggestion is useful (M6+ quake, 100 km aftershock zone reaching 25 km+ past the place's circle, not already covered by another place); the model is told the exact call and `gather` makes it as a safety net (the 3B model ignored it in real runs). Idempotent create via `requestId` (partial unique index). Bell entry via alert-service `POST /internal/notifications`.

---

### F11: Ask Earth Pulse (chat)

**Goal:** chat with the Earth analyst about any place or event.

**Depends on:** F9.

**Scope**
- `agent-service`: `POST /chats` (new chat = new LangGraph thread), `GET /chats`, `GET /chats/:id`, `POST /chats/:id/messages { text }` (adds the message and runs the chat graph). Rate limited to 10/min per user at the gateway.
- **The chat graph:** a tool-calling (ReAct-style) LangGraph graph, `agent ⇄ tools → END`, with the F9 tools plus `add_watched_place` (F10 approval) and `search_knowledge`. The checkpointer is the chat's memory: each chat's thread keeps the whole conversation, so refreshes and restarts don't lose it.
- **Hugging Face embeddings + RAG** (searching by meaning):
  - agent-service runs the free **`Xenova/all-MiniLM-L6-v2`** model locally with **transformers.js** (`@huggingface/transformers`, through LangChain's `HuggingFaceTransformersEmbeddings`). No account or API key. The model (~23 MB) downloads from huggingface.co once and is cached; **ask the user before the first download**.
  - It embeds each finished briefing and each notable event (quakes M5+, plus F5 events) into a Mongo collection `ep_agent.embeddings` `{ kind, refId, text, vector[384], createdAt }`, from `briefings.ready` and `geo.events.raw` (idempotent, by `refId`).
  - `search_knowledge(query, k=5)` embeds the question and returns the closest items by **cosine similarity**, computed in agent-service (fine for thousands of items; MongoDB's `$vectorSearch` only exists on Atlas).
- Agent messages and progress go to the browser **as they arrive** (`chat:message` with streamed tokens, `chat:progress`), and messages are stored in `chats`.
- The system prompt asks the agent to link places and events as `geo://lat,lon`, `event://<id>` and `place://<id>`.
- UI, **Ask** page:
  - Chat thread with progressive messages and a typing/progress indicator.
  - **Suggested-question chips**, e.g. "What's happening near my places?" and "Biggest quakes today?".
  - The markdown renderer turns `geo://`, `event://` and `place://` links into buttons that open Live Earth and **fly the globe there**.
  - Conversation list; full-height layout on phones.

**Acceptance criteria**
- [ ] Asking "Why so many quakes near Japan today?" gives an answer grounded in tool results, with clickable links that fly the globe.
- [ ] Asking "Have we seen anything like this before?" uses `search_knowledge` and cites an earlier briefing or quake found by meaning, not just by matching words.
- [ ] Messages appear progressively. Refreshing the page keeps the conversation.
- [ ] Works well at 375 px (input stays above the keyboard; no horizontal scroll).

**How to test**
- Automated: link-scheme parser, chat message store, cosine-similarity ranking (with small hand-made vectors), and the chat graph's routing with a fake model.
- Try it yourself: chat about a live event and click the links; ask a "seen this before?" question after a replay and a briefing.

**What you'll learn:** multi-turn conversations with an agent (threads and memory) · streaming tokens to the UI · embeddings and vectors · RAG (look things up first, then answer) · running a Hugging Face model locally · custom link schemes · grounding answers in data.

**As built (2026-12-20):** our own `MiniLMEmbeddings` on LangChain's `Embeddings` base with `@huggingface/transformers` 4.3.2 (not `@langchain/community`, which requires paid-provider SDKs); model cached in `.cache/huggingface`. Graph `recall → agent ⇄ tools / approval`: `recall` always searches the knowledge base with the question (RAG even if the model skips the tool); last 4 questions of history; 5 tool rounds per message; approvals limited per message. Knowledge = quakes M5+, EONET events and the owner's briefings (never open-meteo; replays expire after 24 h); search score ≥ 0.3. Code adds an "On the map" line from this turn's tool results; app links also include `briefing://`. `DELETE /api/chats/:id` added. The briefing worker starts no new briefing while a chat answers.

---

### F12: Stats and timeline

**Goal:** see the big picture: trends, rankings, source health, and a replayable last 24 h.

**Depends on:** F2, F3 (F5 for categories).

**Scope**
- `event-service` `GET /stats`:
  - Top 10 quakes in 24 h (from `rank:quakes:24h`).
  - Counts by category for 24 h and 7 d, and quakes per hour for 24 h (Mongo aggregation, cached 60 s).
- `GET /api/sources` with health for every source.
- UI, **Stats** page:
  - Stat cards.
  - Bar chart by category (**clicking a bar opens Live Earth filtered to that category**).
  - Quakes-per-hour chart.
  - Top-quakes table (click to fly to it).
  - Source health cards that auto-refresh every 30 s.
- Live Earth **timeline scrubber**: play/pause and a slider over the last 24 h. During playback the globe shows events up to the slider time, and ripples fire as each event "happens" (about 20 s for the full day). Keyboard accessible.

**Acceptance criteria**
- [ ] The charts match the data (spot-check against Mongo). Bar click → filtered globe.
- [ ] Timeline playback animates the day smoothly, and pause/drag work with mouse, touch and keyboard.
- [ ] A source going unhealthy (e.g. network off) shows on the Stats page within a minute.

**How to test**
- Automated: aggregation pipelines (with test data) and timeline filtering.
- Try it yourself: play the timeline, click chart bars, unplug the network and watch the source health.

**What you'll learn:** aggregation pipelines · Redis sorted sets as leaderboards · data visualization basics · building a time-based animation.

**As built (2026-12-20):** `/api/stats` also returns `totals` (quakes 24 h/7 d, open natural events, biggest, busiest hour); natural events count by their latest update (so Stats' "4 wildfires in 7 days" differs from the globe's "20 open"); hourly chart = current hour + 23 before. Source health gained `status` (a failed latest poll = `failing` at once). Category bars are HTML buttons (keyboard-friendly), not a chart library. The timeline renders ~12×/s with the playhead in a ref; the globe, list and ticker are memoised and the globe's accessors defined once (playback went from 9 to ~30 fps median on this laptop, dev build).

---

### F13: Production polish

**Goal:** run the whole system in containers, harden it, and finish the docs.

**Depends on:** F0–F12.

**Scope**
- One multi-stage `Dockerfile` (`ARG SERVICE`):
  - install workspace deps → bundle the service (tsup, with `@earth-pulse/common` inlined) → slim Node runtime image.
- The web app is built by Vite and served by nginx, with `/api` and `/socket.io` proxied to the gateway.
- `docker compose --profile app up --build` runs everything with container hostnames (`mongo:27017`, `redis:6379`, `kafka:29092`).
- Coverage pass across features; DLQ inspection script; graceful shutdown (close consumers, sockets and DB connections) for every service.
- Accessibility and responsive audit of every page (375 / 768 / 1280, keyboard only, reduced motion), with the issues fixed.
- README completed: screenshots, architecture diagram, run instructions and attributions.

**Acceptance criteria**
- [ ] A fresh clone runs end to end in Docker with only `.env` filled in.
- [ ] The audit checklist passes on every page.
- [ ] `npm test` is green, and coverage of business-rule modules is ≥ 80%.

**How to test**
- `docker compose --profile app up --build`, then the full user journey (section 2), then stopping a service and confirming the others survive and it recovers.

**What you'll learn:** building Docker images · multi-stage builds · container networking · graceful shutdown · what "production-ready" means in practice.

**As built (2026-12-20):** base images `node:26.14.0-bookworm-slim` (glibc, for onnxruntime) and `nginx:1.28.1-alpine`; the website is on **http://localhost:8090** in Docker; `kafka-init` joined the `app` profile; `TRUST_PROXY` (gateway) and `HF_CACHE_DIR` (agent) settings added; nginx stops with SIGTERM. Coverage gate = the business-rule modules listed in `vitest.config.ts` (lines/statements/functions ≥ 80%, branches ≥ 75%). DLQ tool = `tools/dlq` (`npm run dlq`). Accessibility audit = axe-core 4.14.1 in each page at 375/768/1280 + no sideways scroll + 24 px minimum targets.

---

## 7. Out of scope (for now)

Street-level maps; native mobile apps; email/SMS/push delivery outside the app; multi-region deployment; Kubernetes; payments; GDACS disaster feed (unreachable from this machine when checked on 2026-12-18); agent web search for news (needs open networking; possible opt-in later).
