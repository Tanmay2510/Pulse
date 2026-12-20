# Architecture

> New to these words? Each one is explained in [GLOSSARY.md](GLOSSARY.md), and the big picture in plain language is in [learn/00-big-picture.md](learn/00-big-picture.md).

## 1. Overview

```
                       ┌──────────────────────────────────────────────┐
 Browser               │ React + Vite · 3D globe · TanStack Query      │
 (phone / desktop)     └───────────────┬───────────────▲──────────────┘
                         HTTP /api/*    │               │ WebSocket (Socket.IO)
                                        ▼               │
                       ┌──────────────────────────────────────────────┐
                       │ gateway :4000  JWT · rate limit · proxy · IO  │◄── Redis pub/sub live:*
                       └──┬──────┬──────┬──────┬──────┬──────┬────────┘
                          ▼      ▼      ▼      ▼      ▼      ▼
                       auth   places  event  alert  agent  ingest
                       :4001  :4003   :4004  :4005  :4006  :4002
                                                                ▲
                       USGS · NASA EONET · Open-Meteo ───────────┘ (polled)

 Kafka:
   ingest ─► geo.events.raw ─┬─► event-service   (group event-store)
                             └─► alert-service   (group alert-matcher)
   places ─► places.changes (compacted) ─┬─► alert-service  (group alert-places, replayed from start)
                                         └─► ingest-service (group ingest-weather-places, replayed from start)
   ingest ─► weather.readings ─► event-service (group weather-store)
   alert  ─► alerts.created   ─► agent-service (group agent-briefings)
   agent  ─► briefings.ready  ─► alert-service (group alert-briefings)

 agent-service = LangGraph graphs (our own agent loop) ──► Ollama (free local model on this computer) · fake model in tests
               └─ Hugging Face MiniLM embeddings, run locally (RAG for chat)
```

**Inside the gateway** (in order, `services/gateway/src/`):
1. Per-IP rate limits.
2. `authenticate`:
   - strips any `x-user-id` / `x-internal-token` sent by the browser;
   - verifies the Bearer JWT and checks the denylist;
   - returns 401 on private paths without a valid token;
   - sets the trusted headers.
3. Per-user rate limits.
4. `GET /api/health`.
5. Proxy to the service whose prefix matches (`/api/auth/*` → auth-service `/auth/*`). Bodies are passed through untouched.

The route table, the public paths and the limits live in [`policy.ts`](../services/gateway/src/policy.ts); each feature adds its lines there. Socket.IO is attached to the same server ([`live.ts`](../services/gateway/src/live.ts)).

**The earthquake pipeline (F2):**
1. ingest-service (the leader copy only) polls USGS `all_hour` every 60 s, after one `all_week` backfill when it becomes leader.
2. It normalizes each quake to a GeoEvent, skipping non-earthquakes (quarry blasts, explosions…).
3. It publishes only new or revised versions (Redis dedup key per version) to `geo.events.raw`, keyed by event id.
4. event-service (group `event-store`) upserts into MongoDB, keeping a revision history and ignoring stale versions.
5. It refreshes the Redis views and publishes `event:upserted` on `live:global`.

**Principles**
- Each service owns its data. No service reads another service's database.
- Services talk through **Kafka events** (things that happened) or **internal REST** (questions that need an answer now, protected by `x-internal-token`).
- The **gateway is the only public door**. It checks who you are, then forwards the request with `x-user-id`.
- **Redis** is the fast layer: matching, rankings, caches, locks, limits and live pushes. **MongoDB** is the durable record.

## 2. Services

| Service | Port | Owns (Mongo DB) | Responsibility | Built in |
|---|---|---|---|---|
| `gateway` | 4000 | — | Public entry, JWT check, denylist check, rate limits, proxy, Socket.IO hub | F1 |
| `auth-service` | 4001 | `ep_auth` | Users, password hashing, access/refresh tokens | F1 |
| `ingest-service` | 4002 | — | Polls USGS / EONET / Open-Meteo, normalizes to GeoEvents, publishes to Kafka, tracks source health | F2, F5, F8 |
| `places-service` | 4003 | `ep_places` | Watched places CRUD, geocoding, publishes `places.changes` | F6 |
| `event-service` | 4004 | `ep_events` | Stores events and weather readings, geo queries, stats, pushes `live:global` | F2, F8, F12 |
| `alert-service` | 4005 | `ep_alerts` | Matches events to places, alerts, notifications, pushes `live:user:*` | F7 |
| `agent-service` | 4006 | `ep_agent` | LangGraph agents: briefings, approvals, chat; embeddings for RAG | F9–F11 |
| `web` | 5180 | — | React app (Vite dev server proxies `/api` and `/socket.io` to 4000) | F1+ |
| `tools/replayer` | — | — | CLI that fetches a historic sequence from USGS FDSN, time-shifts it to "now" and publishes it to `geo.events.raw` (ids `replay:{scenario}:{usgsId}`); `--clear` calls event-service `DELETE /internal/replays` | F4 |
| `services/_template` | 4099 | `ep_template` | **Learning example only.** Shows how a service is wired, with a Kafka demo on `demo.events`. Copy it to start a new service | F0 |

Shared code lives in `packages/common` (config, logger, Kafka/Redis/Mongo helpers, event schemas, HTTP helpers, geo math). Services import it as `@earth-pulse/common`. npm workspaces link it, and it points straight at the TypeScript source (`src/index.ts`).

## 3. Kafka topics

All topics have **3 partitions** and replication factor 1 (single local broker). Every consumed topic has a matching `<topic>.dlq` dead-letter topic.

| Topic | Key | Value | Producer | Consumers (group) | Notes |
|---|---|---|---|---|---|
| `geo.events.raw` | `{source}:{externalId}` | envelope `geo.event.upserted` → GeoEvent | ingest-service, replayer | event-service (`event-store`), alert-service (`alert-matcher`) | Same key → same partition, so updates to one event stay in order |
| `places.changes` | `placeId` | envelope `place.upserted` → Place, or **`null` tombstone** | places-service | alert-service (`alert-places`), ingest-service (`ingest-weather-places`) | **`cleanup.policy=compact`**: keeps the latest value per place. Consumers reset to earliest on start to rebuild their read models |
| `weather.readings` | `placeId` | envelope `weather.reading.recorded` → WeatherReading | ingest-service | event-service (`weather-store`) | F8 |
| `alerts.created` | `userId` | envelope `alert.created` → Alert | alert-service | agent-service (`agent-briefings`) | F7 / F9 |
| `briefings.ready` | `userId` | envelope `briefing.ready` → BriefingReady | agent-service | alert-service (`alert-briefings`) | F9 |
| `demo.events` | `eventId` | envelope `demo.message` → `{text, shouldFail}` | template-service | template-service (`template-demo`) | **Learning only** (F0 demo of idempotency, retries and DLQ) |

**How consumers handle messages** (`packages/common/src/kafka/consumer-core.ts`):
1. A tombstone (`null` value) goes to `onTombstone`.
2. An invalid envelope goes straight to `.dlq`.
3. An already-seen `eventId` for this group is skipped.
4. Otherwise the handler runs, with up to 3 tries (backoff 0.2 s, 1 s); if it still fails, the message goes to `.dlq` with `{reason, error, attempts, groupId, failedAt, original}`.

Local listeners: `localhost:9092` from the host, `kafka:29092` from containers. Kafka UI: http://localhost:8080.

## 4. Redis keys

Redis runs on host port **6380**. TTL means the key deletes itself after that time.

| Key pattern | Type | TTL | Owner | Purpose |
|---|---|---|---|---|
| `idem:{groupId}:{eventId}` | string | 7 d | common Kafka wrapper | Process each message once per consumer group |
| `rl:{scope}:{id}:{window}` | string (counter) | 60 s | gateway | Rate limiting, fixed one-minute windows (`INCR` + `EXPIRE NX`). `id` = IP for `general`/`auth`, userId for `geocode`/`chat`; `window` = minutes since 1970 |
| `socket.io#*` | pub/sub channels | — | gateway | Socket.IO Redis adapter |
| `live:global` | pub/sub channel | — | event-service → gateway | Live events for every viewer |
| `live:user:{userId}` | pub/sub channel | — | alert-service, agent-service → gateway | Live alerts, notifications, briefing progress, chat for one user |
| `refresh:{sha256(token)}` | string → userId | 30 d | auth-service | Refresh tokens: only a SHA-256 hash is stored; read-and-deleted (`GETDEL`) on use, so each works once (rotation) |
| `deny:jti:{jti}` | string | ≤ 15 min | auth-service (gateway reads) | Logged-out access tokens |
| `lock:ingest:leader` | string | 90 s (renewed) | ingest-service | Only one poller instance at a time |
| `dedup:{source}:{externalId}:{version}` | string | 8 d (USGS), 45 d (EONET) | ingest-service | Publish only new or changed events. USGS version = `updated`; EONET version = `{observations}:{latestDate}` |
| `eonet:open` | hash eventId → GeoEvent JSON | — | ingest-service | EONET events last seen as open, so one that disappears from NASA's list is published once as `closed` (F5) |
| `source:{usgs\|eonet\|open-meteo}` | hash | — | ingest-service | Source health: lastPollAt, lastOkAt, lastError, lastCount, emittedTotal |
| `ingest:places` | hash placeId → {id, name, lat, lon} | — | ingest-service | Places to fetch weather for (built from `places.changes`, re-read on every start; a tombstone removes the place) |
| `ingest:weather:polled` | hash placeId → epoch ms | — | ingest-service | When each place's weather was last fetched; a place is due again after `WEATHER_POLL_MINUTES` |
| `dedup:weather:{placeId}:{time}` | string | 2 d | ingest-service | Publish each reading once |
| `cache:owned:{userId}` | set of placeIds | 60 s | event-service | Which places a user owns (asked from places-service), for `/weather/:placeId` and private events |
| `geo:events:active` | GEO set | — | event-service | Active events, for fast nearby lookups: open quakes from the last 7 days and open natural events updated in the last 30 days, never replays (points beyond ±85.05° latitude can't be stored and are skipped) |
| `until:events:active` | sorted set (score = "active until", epoch ms) | — | event-service | Trims `geo:events:active` once each entry expires. Replaced F2's `time:events:active` (migrated automatically on start, F5) |
| `rank:quakes:24h` | sorted set (score = magnitude) | — | event-service | Biggest quakes leaderboard |
| `time:quakes:24h` | sorted set (score = epoch ms) | — | event-service | Trims the leaderboard to 24 h |
| `cache:events:{hash}` | string (JSON) | 15 s | event-service | Cached list queries |
| `cache:stats` | string (JSON) | 60 s | event-service | Cached stats (F12) |
| `cache:geocode:{query}` | string (JSON) | 24 h | places-service | Geocoding results |
| `places:geo` | GEO set | — | alert-service | All watched places, for GEOSEARCH matching (rebuilt from `places.changes`) |
| `place:{placeId}` | string (JSON) | — | alert-service | Place rules + owner, for matching |
| `alert:dedup:{placeId}:{eventId}` | string | 7 d | alert-service | Fast duplicate-alert guard |
| `debounce:briefing:{placeId}` | string → briefingId | 30 min | agent-service | One briefing per place per 30 min |
| `agent:daily:{YYYY-MM-DD}` | string (counter) | 48 h | agent-service | Daily briefing cap (over it: the briefing is created as `skipped`) |
| `cache:weather:{lat}:{lon}` / `cache:aq:{lat}:{lon}` | string (JSON) | 15 min | agent-service | Agent tool cache |
| `cache:fdsn:{hash}` | string (JSON) | 24 h | agent-service | Historical-quake tool cache |

### Weather and private events (F8)

- ingest-service keeps its own copy of the places (group `ingest-weather-places`, re-read from the start each boot). Every minute, the leader polls the places that are due, **one fetch per 0.1° cell** (forecast + air quality), publishes a `WeatherReading` per place to `weather.readings`, and turns extremes into GeoEvents (`source: open-meteo`, category `weather`/`airQuality`, `details.placeId`, id `open-meteo:{placeId}:{kind}:{day}`).
- event-service stores readings in the **time-series** collection `weather_readings` (group `weather-store`).
- Extremes flow to alert-service like any event; `matchEvent` only lets weather/AQ events alert their own place.
- **Privacy:** these events reveal where a user's place is, so event-service keeps `source: open-meteo` out of `GET /events`, `/events/near`, the Redis map views and `live:global`. `GET /events/:id` and `GET /weather/:placeId` answer only the place's owner (checked by asking places-service `GET /internal/places`, cached 60 s).
- Testing: `WEATHER_THRESHOLDS` lowers the thresholds; `POST /internal/weather/poll` (internal token, leader only) polls every place now.

### How alert-service rebuilds its places list (F7)

- Group `alert-places` jumps back to the start of `places.changes` **every time it starts** (it seeks to each partition's first offset as soon as it joins the group, so it works even right after a restart), and skips the "already processed" check for this topic: rebuilding is safe to repeat.
- Until it reaches where the topic ended at startup ("catching up"), messages are history: a place may be created early in the log and deleted later. So "already nearby" checks are collected and run only after catching up, for places that still exist.
- Dedup happens twice: a Redis note `alert:dedup:{placeId}:{eventId}` (fast) and MongoDB's unique index `{placeId, eventId}` (permanent).

## 5. MongoDB

MongoDB runs on host port **27018**, with one database per service.

| DB | Collection | Key fields | Indexes |
|---|---|---|---|
| `ep_auth` | `users` | name, email, passwordHash, createdAt | `email` unique |
| `ep_places` | `places` | userId, name, label, location (Point), radiusKm, minMagnitude, categories[], deletedAt?, requestId? (F10), timestamps | `{userId, deletedAt}`, `location` 2dsphere, `{userId, requestId}` unique **partial** (only where `requestId` is a string) |
| `ep_events` | `events` | `_id` = `{source}:{externalId}`, source, category, title, time, sourceUpdatedAt, lastSeenAt, status, severity, magnitude, magnitudeUnit, location (Point), track (LineString?), url, details{}, revisions[≤20], replay? | `location` 2dsphere, `{category, time:-1}`, TTL 90 d on `lastSeenAt` |
| `ep_events` | `weather_readings` | **time-series**: time, placeId (meta), temperatureC, windKmh, gustKmh, precipitationMm, weatherCode, usAqi, pm25 | time-series collection, expires after 30 d |
| `ep_alerts` | `alerts` | userId, placeId, placeName, eventId, event snapshot, distanceKm, bearing, reason, briefingId?, read, createdAt | `{placeId, eventId}` unique, `{userId, createdAt:-1}` |
| `ep_alerts` | `notifications` | userId, kind (alert/briefing/approval), title, body, link, read, createdAt | `{userId, read, createdAt:-1}` |
| `ep_agent` | `briefings` | userId, placeId, placeName, alertIds[], eventIds[], status (queued/running/waiting/done/failed/skipped), progress[], report, threadId, usage, approvals[{toolCallId, name, input, description, status, result, placeId, createdAt, decidedAt, resolvedAt}], read, createdAt, completedAt, error? | `{userId, createdAt:-1}`, `{status, runAfter}`, `{approvals.toolCallId}` |
| `ep_agent` | `chats` | userId, threadId (`chat-<id>`), title, messages[{id, role, text, at, error?}], approvals[], status (idle/running/waiting), usage, createdAt, updatedAt | `{userId, updatedAt:-1}`, `{approvals.toolCallId}` |
| `ep_agent` | `embeddings` | kind (`briefing`\|`event`), refId, userId (briefings only; events null), title, text, at, lat?, lon?, vector[384], expireAt (replays: +24 h), createdAt | `{refId}` unique, `{userId}`, `{expireAt}` TTL (F11) |
| `ep_agent` | `checkpoints`, `checkpoint_writes` | LangGraph checkpointer state (managed by `MongoDBSaver`) | created by the library |

**GeoJSON rule:** coordinates are always `[longitude, latitude]`, with two numbers only. USGS sends a third number (depth), which is moved to `details.depthKm`.

**Stats (F12, as built):** event-service `GET /stats` runs one aggregation (`statsPipeline` in `services/event-service/src/stats.ts`: `$match` last 7 days, no replays, no `open-meteo` → `$addFields at` (quakes: `time`, natural events: `sourceUpdatedAt`) → `$facet` 7d / 24h counts by category + quakes per hour with `$dateTrunc`), reads the top 10 from the Redis sorted set `rank:quakes:24h` (after `trimViews`), counts open EONET events (updated within 30 days, as on the globe), fills empty hours with 0, and caches the answer 60 s in `cache:stats`. Gateway: `GET /api/stats` is public. ingest-service's source health gained `status` (`ok`/`failing`/`stale`/`waiting`): a failed latest poll is `failing` at once.

**Running in Docker (F13):** one multi-stage `Dockerfile`: `manifests` (only package.json files, so `npm ci` is cached) → `deps` (all deps) → `build` (`tsup` bundles one service with `@earth-pulse/common` inlined, config in `tsup.service.config.ts`) → `service` (`node:26.14.0-bookworm-slim` + `npm ci --omit=dev --workspace <service>` + `dist/`, runs as `node`, HEALTHCHECK on `/health`); `web-build` → `web` (`nginx:1.28.1-alpine`, `infra/nginx/default.conf`: SPA fallback, `/api` and `/socket.io` (WebSocket upgrade) → `gateway:4000`, security headers, 1-year cache for hashed assets). `docker-compose.yml` profile `app` adds the 7 services (shared `x-service` anchor: `init: true`, `restart: unless-stopped`, `env_file: .env` + container hostnames, waits for mongo/redis healthy and `kafka-init` done) and `web` on **http://localhost:8090**; Ollama is reached at `host.docker.internal:11434`; the agent keeps the HF model in volume `hf-cache`. Images: ~400 MB per service, most of it the shared Node base layer (each service adds ~38 MB of packages); the agent is 1.7 GB (onnxruntime and sharp for the embeddings); web 104 MB.

## 6. The AI agent (F9–F11)

- **We run the agent loop ourselves** with **LangGraph.js**, using **LangChain.js** building blocks: `ChatOllama` (a free local model through Ollama; a fake model in tests), tools defined with zod (`search_events`, `get_event`, `historical_quakes`, `get_weather`, `get_air_quality`, `get_user_places`, `search_knowledge`, and in F10 `add_watched_place`, which needs approval).
- **Briefing graph (as built in F9):** `research ⇄ tools → gather → write → check`. `gather` is a safety net for small models: it fetches the essential facts (quake history, weather, air quality) the model forgot to ask for. `check` = fixed rules (`ruleCheck`: disclaimer, link, distance, place, agencies, history numbers, weather) **plus** the model's own JSON review (`parseGraderReply`, zod); one rewrite at most; the disclaimer is always guaranteed by `finalizeReport`. **Chat graph (F11):** `agent ⇄ tools`. Code in `services/agent-service/src/agent/*`.
- **Code vs model:** `factsSections()` writes "What happened" and "How close it is" from the alerts (biggest first, real alert count) and `sourcesFor()` writes the Sources list; the model writes only "How unusual", "Weather and air" and "What you can do". The check's model half is a fact-check of the briefing against the facts.
- **Running:** the Kafka consumer (`agent-briefings` on `alerts.created`) only queues a briefing (status `queued`, `runAfter` = now + `BRIEFING_DELAY_SECONDS`, so a swarm lands in one briefing). A single **worker** (`runner.ts`) runs them one at a time, oldest first, interrupted (`running`) ones before new ones. It streams the graph (`streamMode: "updates"`) to turn steps into progress labels (`briefing:progress` on `live:user:{id}`), stops on the token budget or time limit, and publishes `briefings.ready`. alert-service (group `alert-briefings`) sets `briefingId` on the alerts and notifies the user.
- **One graph thread per briefing and per chat.** The `MongoDBSaver` checkpointer saves state after every step in `ep_agent`, so runs resume after a restart and chats remember earlier messages.
- **Approvals (F10, as built):** `add_watched_place` is bound to the model but is **not** in the `ToolNode`; `research` routes it to the `approval` node (read-only calls in the same turn run in `tools` first). `approval` validates the input with zod, then calls `interrupt()` (one question per visit, at most one per run; nothing before `interrupt()` has side effects, because the node re-runs on resume). The worker sees the interrupt, sets the briefing to `waiting`, stores `approvals[]`, pushes `approval:requested`, and asks alert-service (`POST /internal/notifications`) for a bell entry. `POST /api/approvals/:toolCallId` records the answer atomically (pending → allowed/denied), then resumes with `Command({ resume: { decision } })` and `interruptAfter: ["approval"]`, so only the approval step runs (~1 s, no model), and sets the briefing back to `queued` for the worker. On allow, places-service `POST /internal/places` gets the tool call id as `requestId` (idempotency key, partial unique index `{userId, requestId}`). Answers saved but not applied (crash) are applied by the worker after 30 s. **When to suggest is decided in code** (`suggestionFor`: biggest event an M6+ quake whose 100 km aftershock circle reaches at least 25 km outside the place's circle, and that none of the person's places already covers); the model is told the exact call, and `gather` makes it as a safety net if the model doesn't. The finished report gets a code-written "Suggested action" section.
- **RAG (F11, as built):** Hugging Face `Xenova/all-MiniLM-L6-v2` runs locally through `@huggingface/transformers` 4.3.2, wrapped in our own `MiniLMEmbeddings` (LangChain `Embeddings` base). We don't use `@langchain/community`'s class because that package requires OpenAI/IBM SDKs as peers. The model is cached in `<repo>/.cache/huggingface` (git-ignored, ~23 MB, ~74 s first download, then ~12 ms per text). Consumer group `agent-knowledge` (`fromBeginning`, only when AI is on) reads `geo.events.raw` (quakes M5+ and EONET; **never open-meteo**, which is private) and `briefings.ready` (done briefings, private to their owner) and upserts by `refId`, skipping re-embedding when the text is unchanged. `knowledgeStore.search` ranks the person's visible items (public events + own briefings) by cosine similarity in Node (score ≥ 0.3).
- **Chat (F11, as built):** graph `START → recall → agent ⇄ tools / approval → END`. `recall` runs a knowledge search with the question and puts the hits in the system prompt (so retrieval happens even if a small model forgets the tool); `agent` is the model with the six read tools + `search_knowledge` + `add_watched_place`; the history sent to the model is the last 4 questions (cut at a question, never between a tool call and its answer); after 5 tool rounds in a message the model must answer without tools; the shared `makeApprovalNode` limits questions per message (`turn`). Chat tool answers carry app links (`event://`, `place://`, `geo://`, `briefing://`) and code appends an "On the map" line built from this turn's tool results. `chat-runner.ts` streams with `streamMode: ["messages", "updates"]` (text so far as `chat:message`, throttled 150 ms; steps as `chat:progress`), stores messages in `chats`, resumes `running` chats after a restart (`recover()`), and handles chat approvals like briefings (`interruptAfter: ["approval"]`, then the agent continues). While a chat answer runs, the briefing worker starts no new briefing (one local model).
- Load guards: `AGENT_ENABLED` (off by default), a per-place debounce, a daily cap, one briefing at a time, and a token budget and time limit per run (`AGENT_RUN_MAX_TOKENS`). Everything is free (local models only); the guards protect the laptop's time and CPU. Tests use LangChain's fake chat model.

## 7. Environment variables (root `.env`)

| Variable | Example (local dev) | Used by |
|---|---|---|
| `NODE_ENV` | `development` | all |
| `LOG_LEVEL` | `info` | all |
| `MONGO_URL` | `mongodb://localhost:27018` | services with a DB |
| `REDIS_URL` | `redis://localhost:6380` | all services |
| `KAFKA_BROKERS` | `localhost:9092` | all services, replayer |
| `INTERNAL_TOKEN` | long random string | all services |
| `JWT_ACCESS_SECRET` | long random string (≥ 32 chars) | auth-service, gateway |
| `GATEWAY_PORT` / `AUTH_PORT` | `4000` / `4001` | gateway / auth-service |
| `ACCESS_TOKEN_TTL_SECONDS` / `REFRESH_TOKEN_TTL_DAYS` | `900` / `30` | auth-service |
| `AUTH_URL` … `AGENT_URL` | `http://localhost:4001` … `:4006` | gateway, services calling each other |
| `USGS_POLL_SECONDS` / `EONET_POLL_MINUTES` / `WEATHER_POLL_MINUTES` | `60` / `10` / `30` | ingest-service |
| `AGENT_ENABLED` | `false` | agent-service |
| `AGENT_RUN_MAX_TOKENS` / `AGENT_DAILY_BRIEFING_CAP` | `60000` / `20` | agent-service |
| `AGENT_CHAT_TIMEOUT_MINUTES` | `10` | agent-service (F11: one chat answer) |
| `TRUST_PROXY` | `loopback` (`uniquelocal` in Docker) | gateway (F13) |
| `HF_CACHE_DIR` | unset (`/data/hf` in Docker) | agent-service: where the Hugging Face model is kept (F13) |
| `OLLAMA_URL` / `OLLAMA_MODEL` | `http://localhost:11434` / a small tool-calling model (chosen at F9) | agent-service |
| `TEMPLATE_PORT` | `4099` | template-service (F0 learning example) |

[`.env.example`](../.env.example) is the source of truth and documents every variable. Variables are added to it as each feature lands. `loadConfig()` in `packages/common/src/config.ts` reads the repo-root `.env` (real environment variables win) and validates everything with zod at startup.

## 8. Folder layout (what exists now, then what's still to come)

```
earth-pulse/
  package.json · tsconfig.base.json · tsconfig.json · vitest.config.ts · docker-compose.yml · .env.example
  infra/kafka/create-topics.sh
  packages/common/src/       config · logger · redis · mongo · geo · events/ · kafka/ · http/ · auth/jwt · sources/{usgs,eonet,openmeteo} (F4/F5/F8)
  packages/common/test/      unit tests (Vitest)
  services/_template/        F0 learning example (port 4099)
  services/auth-service/     src/{index,app,users,token-store}.ts + test/
  services/gateway/          src/{index,app,policy,middleware,live}.ts + test/
  services/ingest-service/   src/{index,poller,eonet-poller,weather-poller,leader,health}.ts + test/ (USGS 60 s, EONET 10 min, weather per place 30 min)
  services/places-service/   src/{index,model,logic,events}.ts + test/ (F6)
  services/alert-service/   src/{index,model,rules,alerter,places-index}.ts + test/ (F7)
  services/agent-service/   src/{index,briefings,runner,deps}.ts + src/agent/{graph,tools,rubric,summaries,model,scripted-model}.ts + test/ (F9)
  services/event-service/    src/{index,model,logic,store,views,weather}.ts + test/ (replays: 24 h expireAt TTL, kept out of Redis views)
  tools/replayer/            src/{index,plan,scenarios}.ts + test/ (F4)
  apps/web/                  src/{main.tsx, auth/, live/, theme/, layout/, pages/, components/, lib/, earth/} + test/
                             earth/ = the Live Earth globe: EarthGlobe, dayNightMaterial, sun, style, categories, data, useQuakes, lists, sheet
                             places/ = My Places: api (optimistic mutations), list, geo (geodesic circle), GeocodeSearch, PlaceForm, PlaceCard
                             alerts/ = alert types, hooks and the live listener (toasts, bell count); bell in layout/TopBarControls
                             public/textures/ (copied by `npm run textures -w @earth-pulse/web`)
  docs/                      these docs + learn/ lessons
  --- still to come: F10–F11 extend agent-service; F12–F13 extend event-service and the web app ---

```
