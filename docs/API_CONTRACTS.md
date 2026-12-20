# API contracts

Every shape the parts of Earth Pulse exchange: REST endpoints, live socket events and Kafka messages. Keep this file in sync with the code. The zod schemas in `packages/common/src/events` and in each service are the source of truth once they exist.

## 1. Conventions

- **Base URL (browser):** `http://localhost:5180/api/...` in dev (Vite proxies it to the gateway at `:4000`).
- **Auth:** `Authorization: Bearer <accessToken>`. The gateway verifies it and forwards `x-user-id` to the service.
- **Internal calls** (service → service, never through the gateway) send `x-internal-token: <INTERNAL_TOKEN>`. User-scoped internal calls also send `x-user-id`.
- **Errors:** always `{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": { … } } }`.
  - Common codes: `VALIDATION_FAILED` (400), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `RATE_LIMITED` (429), `UPSTREAM_FAILED` (502), `INTERNAL` (500).
- **Times** are ISO 8601 strings in UTC. **Distances** are kilometres. **Coordinates** are `lat` / `lon` in query strings and `[lon, lat]` in GeoJSON.
- **Auth column:** 🔓 public · 🔒 logged in · 🛠 internal only.

## 2. REST endpoints (through the gateway)

### Auth (auth-service, F1)

| Method | Path | Auth | Body → Response |
|---|---|---|---|
| POST | `/api/auth/register` | 🔓 | `{name (1–60), email, password (8–128)}` → `201 {user, accessToken, accessTokenExpiresAt, refreshToken}`; `409 CONFLICT` if the email exists (case-insensitive) |
| POST | `/api/auth/login` | 🔓 | `{email, password}` → `{user, accessToken, accessTokenExpiresAt, refreshToken}`; `401` "Email or password is incorrect" (same answer for unknown email and wrong password) |
| POST | `/api/auth/refresh` | 🔓 | `{refreshToken}` → `{accessToken, accessTokenExpiresAt, refreshToken}`. The old refresh token stops working (rotation); a reused or expired one gets `401` |
| POST | `/api/auth/logout` | 🔓 | `{refreshToken?}` + optional `Authorization: Bearer` → `204`. Revokes the refresh token and denylists the access token. Public so it works even after the access token expired |
| GET | `/api/auth/me` | 🔒 | → `{user}` |

`user = { id, name, email, createdAt }`. Access tokens last 15 min and refresh tokens 30 days. The password hash never leaves auth-service.

**Gateway errors** (any `/api/*` path):
- `401 UNAUTHORIZED`: missing token on a private path, or `details.reason` = `expired` | `invalid` | `revoked`.
- `429 RATE_LIMITED`: a `Retry-After` header plus `details: {scope, retryAfterSeconds}`.
- `502 UPSTREAM_FAILED`: the service behind the path isn't responding.

### Gateway (F1)

| Method | Path | Auth | Response |
|---|---|---|---|
| GET | `/api/health` | 🔓 | `200 {status: "ok", gateway: {redis: "ok"}, services: {auth: "ok", …}}`, or `503` with `status: "degraded"` and each service's `"ok"` \| `"degraded"` \| `"down"` |

### Events and sources (event-service, ingest-service: F2, F5, F8, F12)

| Method | Path | Auth | Query / Body → Response |
|---|---|---|---|
| GET | `/api/events` | 🔓 | `window=1h\|24h\|7d\|30d` (default 24h), `by=time\|updated` (default `time` = when it started; `updated` = latest update, for ongoing natural events, F5), `categories=a,b`, `minMagnitude`, `status=open\|all` (default all), `limit` 1–5000 (default 2000) → `{events: GeoEventDoc[], generatedAt}`, newest first, cached 15 s |
| GET | `/api/events/near` | 🔓 | `lat, lon, radiusKm` 1–2000 (default 300), `window` (default 7d), `categories`, `minMagnitude`, `limit` ≤1000 → `{events: (GeoEventDoc & {distanceKm})[], generatedAt}`, nearest first (MongoDB `$geoNear` on the 2dsphere index), cached 15 s |
| GET | `/api/events/:id` | 🔓 | → `{event: GeoEventDoc}` (with `revisions`); `404` if unknown. Private weather events (`source: open-meteo`, F8) answer only the owner of `details.placeId` (others get `404`); they never appear in `/api/events` or `/api/events/near`. Ids contain a colon, e.g. `/api/events/usgs:us7000u727` |
| GET | `/api/stats` | 🔓 | → `{topQuakes24h: [{id, title, magnitude, time, lat, lon, url}] (≤ 10, from rank:quakes:24h), countsByCategory: {"24h": {category: n}, "7d": {…}}, quakesPerHour24h: [{hour, count, maxMagnitude}] (24 buckets: the current hour + 23 before), totals: {quakes24h, quakes7d, openNatural, biggest24h, busiestHour}, generatedAt}` (F12; cached 60 s in `cache:stats`; no replays, no private weather; quakes count by `time`, natural events by `sourceUpdatedAt`) |
| GET | `/api/weather/:placeId` | 🔒 | `hours` 1–168 (default 48) → `{readings: WeatherReading[]}`, oldest first (owned places only, else `404`; F8) |
| GET | `/api/sources` | 🔓 | → `{sources: [{name, lastPollAt, lastOkAt, lastError, lastCount, emittedTotal, status, healthy, cadenceSeconds}], leader}`. `status`: `ok` (good poll within 3× the cadence), `failing` (the latest poll failed; cleared by the next good one), `stale`, `waiting`; `healthy` = `status === "ok"` (F12); `leader` = whether the answering ingest copy is the one polling |
| DELETE | `/internal/replays` (event-service only, no gateway route) | 🛠 | → `{deleted: number}`. Removes every replayed quake (`replay` field set) and clears the `cache:events:*` keys. Used by `npm run replay -- --clear` (F4) |

### Places (places-service, F6)

| Method | Path | Auth | Body → Response |
|---|---|---|---|
| GET | `/api/places` | 🔒 | → `{places: Place[]}` |
| POST | `/api/places` | 🔒 | `PlaceInput` → `{place}` (max 20 per user → `409`) |
| PATCH | `/api/places/:id` | 🔒 | partial `PlaceInput` (at least one field; `lat` and `lon` together; unknown fields refused) → `{place}`. Fields you don't send are left as they are |
| DELETE | `/api/places/:id` | 🔒 | → `{place}` (soft delete; publishes a tombstone) |
| POST | `/api/places/:id/restore` | 🔒 | → `{place}` (undo; republishes the place; `409` if you're already at 20) |
| GET | `/api/geocode` | 🔒 | `q` (2–100 chars) → `{results: [{name, label, country, countryCode, lat, lon, population}], cached}` (up to 6; `label` like "Tokyo, Japan"; cached 24 h; rate limit 30/min per user) |
| GET | `/internal/places` | 🛠 | `userId` → `{places}` |
| POST | `/internal/places` | 🛠 | `{userId, requestId?, ...PlaceInput}` → `201 {place}` (used by the agent after approval, F10). `requestId` = idempotency key: if a place with that `requestId` exists, → `200 {place, alreadyExisted: true}` |

`PlaceInput = { name (1–60), label: "home"|"family"|"trip"|"other", lat, lon, radiusKm (10–1000), minMagnitude (2.5–8.0), categories: string[] (≥1) }`

### Alerts and notifications (alert-service, F7)

| Method | Path | Auth | Query / Body → Response |
|---|---|---|---|
| GET | `/api/alerts` | 🔒 | `placeId?, eventId?, limit≤100, before?` → `{alerts: Alert[]}` (`eventId` added in F9 for "Read the briefing" on Live Earth) |
| GET | `/api/alerts/summary` | 🔒 | → `{places: {[placeId]: {last24h, latestAt}}}` (for the place-card badges) |
| POST | `/api/alerts/:id/read` | 🔒 | → `{alert}` |
| GET | `/api/notifications` | 🔒 | `limit≤100, before?` → `{notifications: Notification[]}` |
| GET | `/api/notifications/unread-count` | 🔒 | → `{count}` |
| POST | `/api/notifications/:id/read` | 🔒 | → `{notification}` |
| POST | `/api/notifications/read-all` | 🔒 | → `{updated}` |
| POST | `/internal/notifications` | 🛠 | `{userId, kind: "approval"\|"briefing", title, body?, link?}` → `201 {notification}`; also pushes `notification:new` (used by agent-service, F10) |

### Briefings, approvals and chat (agent-service, F9–F11)

| Method | Path | Auth | Body → Response |
|---|---|---|---|
| GET | `/api/briefings` | 🔒 | `placeId?, severity?, unread?, limit≤50, before?` → `{briefings: Briefing[], aiEnabled}` (newest first; `aiEnabled` false when `AGENT_ENABLED` is off) |
| GET | `/api/briefings/:id` | 🔒 | → `{briefing}` |
| POST | `/api/briefings/:id/read` | 🔒 | → `{briefing}` |
| POST | `/api/approvals/:toolCallId` | 🔒 | `{decision: "allow"\|"deny"}` → `{approval}` (F10; resumes the paused graph, the place is added before it answers). 404 unknown id (or not yours), 409 already answered, 503 `AI_OFF` when `AGENT_ENABLED` is off |
| POST | `/api/chats` | 🔒 | `{title?}` → `201 {chat}` (F11; a new chat = a new LangGraph thread `chat-<id>`) |
| GET | `/api/chats` | 🔒 | → `{chats: ChatSummary[], aiEnabled}` (latest first, ≤ 50) |
| GET | `/api/chats/:id` | 🔒 | → `{chat: Chat, aiEnabled}`; 404 if not yours |
| DELETE | `/api/chats/:id` | 🔒 | → `{deleted: true}` (also deletes its thread's checkpoints); 404 while it's answering |
| POST | `/api/chats/:id/messages` | 🔒 | `{text (1–2000)}` → `202 {accepted: true, message}`; the reply arrives over the socket. 409 while the last message is still being answered; 503 `AI_OFF`; rate limit 10/min per user (429) |

### Service health (every service)

`GET /health` (direct, not through the gateway) → `200 {status: "ok", service, checks: {mongo?: "ok", redis: "ok", kafka: "ok"}}`, or `503` with `status: "degraded"` and the failing check as `"error: <reason>"`. Each check has a 2 s limit.

### Template service (F0 learning example, port 4099, not behind the gateway)

| Method | Path | Auth | Body → Response |
|---|---|---|---|
| POST | `/demo/publish` | 🔓 | `{text (1–200), shouldFail?: boolean, eventId?: uuid}` → `202 {published: Envelope}` (reuse an `eventId` to demo duplicates) |
| GET | `/demo/received` | 🔓 | → `{received: [{eventId, text, partition, offset, at}]}` (last 20 processed) |
| GET | `/internal/ping` | 🛠 | → `{pong: true}` |

## 3. Live socket events (Socket.IO, server → browser)

Connect to `/socket.io` with `auth: { token: accessToken }`, or without a token for public events only. Every socket joins room `global`; logged-in sockets also join `user:{userId}`. Services publish to Redis channels as `{ event, data }`, and the gateway emits `data` under the name `event`.

| Event | Room | Data | Sent by | Feature |
|---|---|---|---|---|
| `notice` | global or user | `{message}` (shown as a toast, max 300 chars) | anyone publishing to `live:*`, e.g. `redis-cli` | F1 |
| `event:upserted` | global | `GeoEventDoc` | event-service | F2 |
| `alert:created` | user | `Alert` | alert-service | F7 |
| `notification:new` | user | `Notification` | alert-service (also for agent-service's approval requests, via `POST /internal/notifications`) | F7 |
| `briefing:progress` | user | `{briefingId, status, label, at}` | agent-service | F9 |
| `briefing:ready` | user | `{briefingId, placeId, status}` | alert-service (after `briefings.ready`) | F9 |
| `approval:requested` | user | `{approvalId, toolCallId, briefingId?, chatId?, name, input, description}` (exactly one of `briefingId` / `chatId`) | agent-service | F10, F11 |
| `approval:resolved` | user | `{toolCallId, briefingId? or chatId?, decision, result, placeId?}` | agent-service | F10, F11 |
| `chat:message` | user | `{chatId, messageId, role: "assistant", text, done, error?}`: `text` is the whole answer so far (sent about every 150 ms while streaming); `done: true` carries the saved final text. `messageId` = `<chatId>:<question number>` | agent-service | F11 |
| `chat:progress` | user | `{chatId, label}` | agent-service | F11 |

The browser sends nothing over the socket; all actions use REST. If the handshake token is invalid, expired or logged out, the connection is refused with `connect_error` message `UNAUTHORIZED`. The web app then refreshes its token and reconnects.

## 4. Kafka messages

### 4.1 Envelope (every message value, except tombstones)

```ts
type Envelope<T> = {
  eventId: string;      // UUID, used for idempotency
  type: string;         // e.g. "geo.event.upserted"
  version: 1;
  occurredAt: string;   // ISO time the message was created
  source: string;       // producing service, e.g. "ingest-service"
  payload: T;
};
```

### 4.2 Payloads

```ts
// geo.events.raw · type "geo.event.upserted"
type GeoEvent = {
  id: string;                 // "usgs:us7000abcd" | "eonet:EONET_27088" | "open-meteo:{placeId}:{kind}:{hour}" | "replay:{scenario}:{usgsId}"
  source: "usgs" | "eonet" | "open-meteo";
  externalId: string;
  category: string;           // "earthquakes" | EONET ids ("wildfires", "severeStorms", "volcanoes", "floods",
                              //  "landslides", "seaLakeIce", "snow", "drought", "dustHaze", "tempExtremes",
                              //  "manmade", "waterColor") | "weather" | "airQuality"
  title: string;
  time: string;               // when it happened / started
  sourceUpdatedAt: string;    // last update at the source
  status: "open" | "closed";
  severity: "info" | "minor" | "moderate" | "severe" | "extreme";
  magnitude?: number;         // quake magnitude, storm wind (kts), AQI, gust km/h…
  magnitudeUnit?: string;     // "Mw" | "ml" | "kts" | "acres" | "usAqi" | "km/h" …
  location: { lon: number; lat: number };
  track?: Array<[number, number]>;   // [lon, lat] points, oldest → newest (storms)
  url?: string;               // link to the source page
  details: Record<string, unknown>;  // usgs: depthKm, magType, place, tsunami, felt, alert, sig, status
                                     // eonet: categories, sources, geometryType, polygon?
                                     // open-meteo: placeId, kind, value, threshold
  replay?: { scenario: string; originalTime: string };
};

// GeoEventDoc (what the REST API and the `event:upserted` socket event return) = GeoEvent, except:
//   location: { type: "Point", coordinates: [lon, lat] }        (GeoJSON instead of {lon, lat})
//   track?:   { type: "LineString", coordinates: [[lon, lat], …] }
// plus: lastSeenAt, revisions: [{ at, magnitude?, title }]    (oldest → newest, max 20; length > 1 = revised)
// USGS quakes: details = { depthKm, place, magType, tsunami (bool), felt, alert (PAGER colour), sig, reviewStatus, network }

// places.changes · key = placeId · type "place.upserted" · value null = tombstone (deleted)
type Place = {
  id: string; userId: string; name: string; label: "home" | "family" | "trip" | "other";
  lat: number; lon: number; radiusKm: number; minMagnitude: number; categories: string[];
  createdAt: string; updatedAt: string;
};

// weather.readings · key = placeId · type "weather.reading.recorded"
type WeatherReading = {
  placeId: string; time: string; lat: number; lon: number;
  temperatureC: number; windKmh: number; gustKmh: number; precipitationMm: number; weatherCode: number;
  usAqi: number | null; pm25: number | null;
};

// alerts.created · key = userId · type "alert.created"
type Alert = {
  id: string; userId: string; placeId: string; placeName: string;
  eventId: string;
  event: Pick<GeoEvent, "title" | "category" | "severity" | "magnitude" | "magnitudeUnit" | "time" | "location" | "url">;
  distanceKm: number; bearing: "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";
  reason: "match" | "nearby-on-add";
  briefingId?: string; read: boolean; createdAt: string;
};

// briefings.ready · key = userId · type "briefing.ready"
type BriefingReady = {
  briefingId: string; userId: string; placeId: string; alertIds: string[];
  status: "done" | "failed" | "skipped"; summary?: string; // first lines of the report
};
```

### 4.3 Other shapes used above

```ts
type Notification = { id: string; userId: string; kind: "alert" | "briefing" | "approval";
  title: string; body: string; link: string; read: boolean; createdAt: string };

type Briefing = { id: string; userId: string; placeId: string; placeName: string;
  alertIds: string[]; eventIds: string[];
  alerts: Array<{ title; category; severity; magnitude?; magnitudeUnit?; distanceKm; bearing; time; url?; eventId }>; // short copies (≤ 25)
  severity: Severity;                     // the worst alert's severity (for filters)
  status: "queued" | "running" | "waiting" | "done" | "failed" | "skipped"; // waiting = paused for an approval (F10)
  progress: Array<{ at: string; label: string }>; report: string | null; // markdown, always ends with the disclaimer
  usage: { inputTokens: number; outputTokens: number }; model: string; // e.g. "ollama:qwen2.5:3b"
  approvals: Approval[]; // F10: questions the agent asked (pending first in the UI)
  read: boolean; createdAt: string; completedAt: string | null; error: string | null };
```

```ts
type Approval = { toolCallId: string; name: "add_watched_place";
  input: { name: string; lat: number; lon: number; radius_km: number };
  description: string;                    // exactly what Approve will do, in plain words
  status: "pending" | "allowed" | "denied"; result: string | null; placeId: string | null;
  createdAt: string; decidedAt: string | null };
```

```ts
type ChatSummary = { id: string; title: string; status: "idle" | "running" | "waiting";
  lastMessage: string; messageCount: number; createdAt: string; updatedAt: string };
type Chat = ChatSummary & {
  messages: Array<{ id: string; role: "user" | "assistant"; text: string; at: string; error?: true }>; // markdown; may contain app links
  approvals: Approval[] };
// App links in answers: event://<eventId> · geo://<lat>,<lon> · place://<placeId> · briefing://<briefingId>
```

### 4.4 Severity rules (shared, pure functions in `packages/common`)

| Kind | info | minor | moderate | severe | extreme |
|---|---|---|---|---|---|
| Earthquake (magnitude) | < 3.0 | 3.0–4.4 | 4.5–5.9 | 6.0–6.9 | ≥ 7.0 |
| Storm (wind, kts) | — | < 34 | 34–63 | 64–95 | ≥ 96 |
| Wildfire / flood / landslide | — | — | always | — | — |
| Volcano | — | — | — | always | — |
| Other EONET categories | — | always | — | — | — |
| Wind gusts (km/h) | — | — | — | 75–99 | ≥ 100 |
| Temperature | — | — | — | ≥ 40 °C or ≤ −20 °C | — |
| Precipitation (mm / 15 min) | — | — | — | ≥ 7.5 | — |
| US AQI | — | — | 151–200 | 201–300 | ≥ 301 |
