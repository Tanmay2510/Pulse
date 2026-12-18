# F0: Foundation 🧱

> **In one sentence:** we set up the workshop: one project folder for all our code, MongoDB + Redis + Kafka running in Docker, shared tools every service will reuse, and a small example service that proves it all works together.
> **Time to read:** ~15 min · **New words:** monorepo, workspace, container, image, volume, port mapping, environment variable, topic, partition, offset, consumer lag, envelope, idempotency, retry/backoff, dead-letter topic, health check (all in the [glossary](../GLOSSARY.md))

---

## 1. What we built and why

Nothing you can see in a browser yet, and that's normal. Before cooking, a restaurant needs a kitchen: power, fridges, shelves, a ticket rail. F0 is that kitchen:

- **One project folder** that holds every piece of Earth Pulse (a *monorepo*).
- **The three big systems** (MongoDB, Redis and Kafka) running on your computer inside Docker, started with one command.
- **A shared toolbox** (`packages/common`) so every future service connects, logs, validates and handles errors the same way.
- **A template service**, a tiny working example (and a copy-me starting point for new services). It proves the toolbox and the three systems all work together.

Every feature from F1 onwards stands on this.

---

## 2. The ideas behind it

### 📁 Monorepo and npm workspaces

- 🧠 **Analogy:** one big binder with labelled tabs (shared notes, kitchen, front desk) instead of ten loose notebooks.
- ⚙️ **The real thing:** a *monorepo* is one code repository holding many projects. **npm workspaces** let the root [`package.json`](../../package.json) manage them together. One `npm install` installs everything, and the projects can use each other by name.
- 🌍 **In Earth Pulse:** `packages/` holds shared code, `services/` the backend services, and later `apps/` the website and `tools/` the replay tool. A service writes `import { createLogger } from "@earth-pulse/common"` and npm links it to [`packages/common`](../../packages/common).

### 📦 Docker: containers, images, volumes and ports

- 🧠 **Analogy:** an *image* is a recipe card plus all its ingredients, sealed in a box. A *container* is that box opened and running. A *volume* is a labelled freezer bag where the container keeps its food (data), so it's still there after the box is closed and reopened.
- ⚙️ **The real thing:** [`docker-compose.yml`](../../docker-compose.yml) lists 4 containers: `ep-mongo`, `ep-redis`, `ep-kafka`, `ep-kafka-ui`. Each one has:
  - an exact image version (`mongo:7.0.50`, `redis:7.4.12-alpine`, …)
  - a **health check**, a small command Docker runs to ask "are you OK?"
  - a **port mapping**, the door number on your computer that leads to the container's door.

  ```yaml
  ports:
    - "27018:27017"   # your computer's door 27018 → the container's door 27017
  ```

  Your computer already runs its own MongoDB on 27017 and Redis on 6379. Two programs can't use the same door, so ours use **27018** and **6380**.
- 🌍 **In Earth Pulse:** `npm run infra:up` starts all four containers and waits until they're healthy. Your data survives `npm run infra:down` because it lives in volumes. Only `npm run infra:reset` deletes it.

### 🔧 Environment variables and `.env`

- 🧠 **Analogy:** settings written on a sticky note next to the machine instead of being welded inside it. Change the note, not the machine.
- ⚙️ **The real thing:** programs read settings like `MONGO_URL` from *environment variables*. We keep them in a `.env` file:
  - [`.env.example`](../../.env.example) is the template, and it's committed to git.
  - `.env` is your copy with real secrets. **git ignores it.**
- 🌍 **In Earth Pulse:** [`config.ts`](../../packages/common/src/config.ts) reads `.env` and **checks every setting at startup** with zod. A typo stops the service with a clear message instead of failing mysteriously later. `INTERNAL_TOKEN` is the secret our services show each other, and F0 generated a random 64-character one for you.

### 📮 Kafka: topics, partitions, offsets and lag

- 🧠 **Analogy:** each **topic** is a labelled conveyor belt. Each belt has **3 lanes** (*partitions*) so work can be shared out. Every parcel on a lane gets a numbered position, its **offset**. Each department (*consumer group*) keeps a bookmark of the last offset it handled. **Lag** is how many parcels are waiting past the bookmark.
- ⚙️ **The real thing:** [`infra/kafka/create-topics.sh`](../../infra/kafka/create-topics.sh) creates 12 topics. There are 6 normal ones (`geo.events.raw`, `places.changes`, `weather.readings`, `alerts.created`, `briefings.ready`, and the learning-only `demo.events`), and each has a `.dlq` twin. Messages with the **same key always go to the same lane**, so they stay in order.
- **Compacted topic:** `places.changes` keeps **only the newest message per key**, like a contacts book that keeps only each friend's current address. In F7 a service will rebuild its whole list of places just by reading this belt from the start.

### ✉️ The envelope

- 🧠 **Analogy:** the label on a parcel: tracking number, what's inside, who sent it, when.
- ⚙️ **The real thing:** every Kafka message we send is wrapped like this ([`envelope.ts`](../../packages/common/src/events/envelope.ts)):

  ```json
  { "eventId": "fffeec3c-…", "type": "demo.message", "version": 1,
    "occurredAt": "2026-12-18T14:10:45.292Z", "source": "template-service",
    "payload": { "text": "Hello from F0" } }
  ```

  `eventId` is the tracking number, and it's what makes the next idea possible.

### 🔁 Idempotency, retries and the dead-letter topic

These three ideas live in one small file, [`consumer-core.ts`](../../packages/common/src/kafka/consumer-core.ts):

- **Idempotency** ("doing it twice = doing it once").
  - 🧠 A cashier who stamps each receipt "PAID", so a receipt handed over twice isn't charged twice.
  - ⚙️ Kafka may deliver a message more than once (after a crash, say). Before handling a message we check Redis for `idem:{group}:{eventId}`. If it's there, we skip the message. After handling it, we write that key, which expires after 7 days.
- **Retries with backoff.**
  - 🧠 If the shop is closed, you come back in a bit, waiting a little longer each time.
  - ⚙️ If handling fails, we try again: 3 tries, waiting 0.2 s, then 1 s.
- **Dead-letter topic (DLQ).**
  - 🧠 The post office's "undeliverable" shelf. A parcel that keeps failing goes there instead of blocking the whole belt.
  - ⚙️ After 3 failures the message is copied to `<topic>.dlq` with the reason and the error, and the consumer moves on. Someone can inspect it later.

### ❤️ Health checks

- 🧠 A nurse checking pulse, breathing and temperature, and saying which one is wrong.
- ⚙️ Every service answers `GET /health` ([`app.ts`](../../packages/common/src/http/app.ts)). It pings Mongo, Redis and Kafka (each with a 2-second limit) and replies **200 `ok`** or **503 `degraded`**, naming the failing piece.

---

## 3. How the data flows (the F0 demo)

```
 you (PowerShell / browser)
   │ POST /demo/publish {"text":"Hello"}
   ▼
 template-service ── wraps it in an envelope ──► Kafka topic demo.events (lane chosen by key)
                                                        │
               ┌────────────────────────────────────────┘
               ▼
 template-service's consumer (group "template-demo")
   1. valid envelope?          no ─► demo.events.dlq
   2. eventId seen in Redis?   yes ─► skip (duplicate)
   3. run the handler (up to 3 tries)
        ok ─► remember eventId in Redis, add to /demo/received
        still failing ─► demo.events.dlq
```

What we actually saw while testing:

| We sent | What happened |
|---|---|
| `{"text":"Hello from F0"}` | Processed once and listed in `/demo/received` |
| The same message again, same `eventId` | It reached Kafka (partition 0 now holds 2 messages) but was **skipped** as a duplicate |
| `{"text":"please break","shouldFail":true}` | 3 tries (0.2 s and 1 s apart), then moved to **`demo.events.dlq`** with `attempts: 3` |
| `{"text":""}` | Rejected at the door: **400 VALIDATION_FAILED**, "Too small: expected string to have >=1 characters" |
| Redis container stopped | `/health` → **503**, `"redis": "error: timed out after 2000 ms"`. It recovered to 200 when Redis came back |

---

## 4. The files we touched

| File | What it does |
|---|---|
| [`package.json`](../../package.json) | The root: workspaces and the scripts (`infra:up`, `dev`, `test`, `typecheck`…) |
| [`docker-compose.yml`](../../docker-compose.yml) | The 4 containers, their ports, volumes and health checks |
| [`infra/kafka/create-topics.sh`](../../infra/kafka/create-topics.sh) | Creates every topic (safe to re-run) |
| [`.env.example`](../../.env.example) | Every setting, explained. Your `.env` is a copy with real values |
| [`packages/common/src/config.ts`](../../packages/common/src/config.ts) | Loads `.env` and validates settings |
| [`packages/common/src/logger.ts`](../../packages/common/src/logger.ts) | Pretty logs in a terminal, JSON elsewhere |
| [`packages/common/src/kafka/consumer-core.ts`](../../packages/common/src/kafka/consumer-core.ts) | **The heart of F0:** tombstones, envelope check, once-only, retries, DLQ |
| [`packages/common/src/kafka/client.ts`](../../packages/common/src/kafka/client.ts) | Connects that logic to real Kafka (producer + `runConsumer`) |
| [`packages/common/src/events/`](../../packages/common/src/events) | Topic names, the envelope, and the shape of every message |
| [`packages/common/src/http/`](../../packages/common/src/http) | The Express app with `/health`, standard errors, internal-token checks |
| [`packages/common/src/geo.ts`](../../packages/common/src/geo.ts) | Distance, compass direction and circles on a round Earth (used from F6) |
| [`services/_template/src/index.ts`](../../services/_template/src/index.ts) | The example service. Read it top to bottom: it's numbered 1–5 |
| [`packages/common/test/`](../../packages/common/test) | 37 automated tests |

A tiny excerpt from `consumer-core.ts`, read line by line:

```ts
const key = idempotencyKey(groupId, envelope.eventId);   // "idem:template-demo:fffeec3c-…"
if (await store.seen(key)) return "duplicate";            // stamped "PAID" already? skip it
const error = await withRetries(() => options.onEvent(envelope, ctx)); // try up to 3 times
if (error !== undefined) { await deadLetter(...); ... }  // still failing → the dlq shelf
await store.remember(key, idempotencyTtlSeconds);         // stamp it "PAID" for 7 days
```

The real code keeps the message's `ctx` details and a couple of extra lines, but this is the logic.

---

## 5. Try it yourself

Use PowerShell in the project folder (`C:\Users\hp\Desktop\earth-pulse`). Docker Desktop must be open.

1. Check the containers are healthy:

   ```powershell
   npm run infra:status
   ```

2. Open **Kafka UI** at http://localhost:8080 → **Topics**. You'll see all 12. Click `places.changes` → **Settings** and find `cleanup.policy = compact`.
3. Start the template service (leave this window open):

   ```powershell
   npm run dev
   ```

4. In a **second** PowerShell window, ask for its health:

   ```powershell
   Invoke-RestMethod http://localhost:4099/health
   ```

5. Send a message, then look for it in Kafka UI → `demo.events` → **Messages**:

   ```powershell
   Invoke-RestMethod -Method Post -Uri http://localhost:4099/demo/publish -ContentType 'application/json' -Body '{"text":"my first message"}'
   ```

6. Send a message that fails, then find it in `demo.events.dlq`:

   ```powershell
   Invoke-RestMethod -Method Post -Uri http://localhost:4099/demo/publish -ContentType 'application/json' -Body '{"text":"break me","shouldFail":true}'
   ```

7. See what was processed, and the "PAID" stamps in Redis:

   ```powershell
   Invoke-RestMethod http://localhost:4099/demo/received
   ```

   ```powershell
   docker exec ep-redis redis-cli --scan --pattern "idem:*"
   ```

8. Run the automated tests:

   ```powershell
   npm test
   ```

9. When you're done: press **Ctrl+C** in the first window, then stop the containers (your data is kept):

   ```powershell
   npm run infra:down
   ```

**Bonus:** copy an `eventId` from step 5 and send it again with `-Body '{"text":"my first message","eventId":"<paste>"}'`. `/demo/received` won't show it twice.

---

## 6. What can go wrong (and how you'd notice)

| Symptom | Cause | Fix |
|---|---|---|
| `npm run infra:up` says it *cannot connect to the Docker daemon* | Docker Desktop isn't running | Open Docker Desktop, wait for "Engine running", try again |
| The service prints *"could not start. Is the infrastructure running?"* | You ran `npm run dev` before `npm run infra:up` | Start the infrastructure first |
| *Invalid configuration: INTERNAL_TOKEN …* | `.env` is missing or a setting is wrong | Copy `.env.example` to `.env` and fill it in. The message names the exact setting |
| *port is already allocated* | Another program is using that door (e.g. a second copy of the containers) | `npm run infra:status`, stop the other program, or change the port in `docker-compose.yml` |

---

## 7. Check yourself

1. Why does our MongoDB use port 27018 instead of the usual 27017?
2. You send the same `eventId` twice. Does it appear twice in Kafka? Is it processed twice?
3. What's the difference between `npm run infra:down` and `npm run infra:reset`?
4. A handler fails 3 times. What happens to the message, and does the consumer get stuck?
5. What makes `places.changes` different from the other topics?

<details>
<summary>Answers</summary>

1. Your computer already runs its own MongoDB on 27017, and two programs can't listen on the same port. Docker maps your 27018 to the container's 27017.
2. It **is** stored in Kafka twice (two offsets), but it's **processed once**. The second time, the consumer finds `idem:{group}:{eventId}` in Redis and skips it.
3. `infra:down` stops the containers but keeps the data in Docker volumes. `infra:reset` stops them **and deletes** the volumes, so all data is gone.
4. It's copied to `<topic>.dlq` with the reason, the error and the attempt count. The consumer moves on to the next message, so the belt keeps moving.
5. It's **compacted**: Kafka keeps only the newest message for each key (each place), so reading it from the start gives the current list of places.

</details>

---

## 8. Words to know

[Monorepo](../GLOSSARY.md#m) · [npm workspaces](../GLOSSARY.md#n) · [Container](../GLOSSARY.md#c) · [Docker image](../GLOSSARY.md#d) · [Docker volume](../GLOSSARY.md#d) · [Port](../GLOSSARY.md#p) · [Environment variable](../GLOSSARY.md#e) · [Topic](../GLOSSARY.md#t) · [Partition](../GLOSSARY.md#p) · [Offset](../GLOSSARY.md#o) · [Consumer lag](../GLOSSARY.md#c) · [Envelope](../GLOSSARY.md#e) · [Idempotency](../GLOSSARY.md#i) · [Backoff](../GLOSSARY.md#b) · [Dead-letter queue](../GLOSSARY.md#d) · [Compacted topic](../GLOSSARY.md#c) · [Health check](../GLOSSARY.md#h) · [Middleware](../GLOSSARY.md#m)

**Next:** F1, Auth, the API gateway and the app shell (the first thing you'll see in a browser).
