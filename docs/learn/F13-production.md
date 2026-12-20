# F13: Production polish

> **In one sentence:** the whole of Earth Pulse now runs in containers with one command, every service shuts down cleanly, failed messages can be inspected, the business rules are ≥ 80% covered by tests, and every page passed an accessibility check.
> **Time to read:** ~15 min · **New words:** bundle, multi-stage build, nginx, graceful shutdown, coverage, accessibility audit (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

Until now you ran Earth Pulse with `npm run dev`: TypeScript run directly, hot reload, a developer's machine. Fine for building, not for running somewhere else. "Production-ready" means it can run **anywhere, the same way, safely**:

- **Docker images** for the 7 services and the website: `docker compose --profile app up -d --build --wait` starts everything; open http://localhost:8090.
- **Graceful shutdown**: stopping a container lets it finish and close its connections (we checked: exit code 0 for all 8).
- **`npm run dlq`**: see which Kafka messages failed 3 times, and why.
- **`npm run coverage`**: tests must run ≥ 80% of the business rules (we're at ~96%).
- **An accessibility and responsive audit** of every page at 3 widths, with the problems it found fixed.
- **A finished README** with screenshots, a diagram, and run instructions.

## 2. The ideas behind it (analogy first)

### Bundling

- 🧠 **Analogy:** instead of mailing a recipe as 40 loose pages that refer to each other, you print it as one booklet.
- ⚙️ **The real thing:** **tsup** follows a service's imports and writes **one** JavaScript file, `dist/index.js` (the gateway: 25 KB). Our shared package is copied in; big outside packages (express, mongoose…) stay as normal imports and are installed in the image.
- 🌍 [tsup.service.config.ts](../../tsup.service.config.ts) · `npm run build -w @earth-pulse/gateway`.

### Multi-stage Docker builds

- 🧠 **Analogy:** a restaurant. Ingredients are prepped in the kitchen (with knives, mixers, mess), but only the finished plate goes to the table.
- ⚙️ **The real thing:** the [Dockerfile](../../Dockerfile) has stages:
  - `manifests`: only the package.json files, so the slow install is cached until a dependency changes.
  - `deps`: install everything.
  - `build`: bundle one service.
  - `service`: a slim Node image + production packages + the bundle, running as the non-root user `node`, with a health check.
  - `web-build` → `web`: Vite builds the site; nginx serves it.
  Only the last stage ships.
- 🌍 Each service adds just **38 MB** of packages to a shared Node base layer (Docker stores that once for all seven). The agent is bigger (1.7 GB), because the local Hugging Face model needs the onnxruntime engine.

### Container networking

- 🧠 **Analogy:** an office phone system. Inside the office you dial "Accounts" by name; from outside you need the main number and an extension.
- ⚙️ **The real thing:** Compose puts all containers on a private network where they find each other **by name**: `mongo:27017`, `kafka:29092`, `gateway:4000`. Only the website is published to your computer (port 8090). Ollama runs on your computer, which containers call `host.docker.internal`.

### nginx as the front door

- 🧠 **Analogy:** a receptionist. Visitors asking for brochures get them at the desk; anyone with business upstairs is sent to the right office.
- ⚙️ **The real thing:** [default.conf](../../infra/nginx/default.conf) serves the built files, sends `/api/...` and `/socket.io/...` (upgraded to a WebSocket) to the gateway, and sends any unknown path like `/ask/123` to `index.html` so the React app can show it.
- 🌍 Two lessons learned:
  - nginx **forgets** server-level `add_header` lines inside any location with its own, so the security headers were missing until we repeated them.
  - Behind nginx, the gateway must trust nginx's `X-Forwarded-For`, or every visitor would share one rate limit (`TRUST_PROXY=uniquelocal`).

### Graceful shutdown

- 🧠 **Analogy:** closing a shop: finish serving the customers inside, lock the till, then turn off the lights. Not just cutting the power.
- ⚙️ **The real thing:** `docker stop` sends **SIGTERM**. Each service's `onShutdown` closes its HTTP server, Kafka consumers and producer, Redis and MongoDB, then exits with code 0. `init: true` makes sure the signal reaches Node.
- 🌍 Tested: all 7 services exited 0. nginx at first was force-killed (code 137) after 10 s: its default stop waits for open connections, and a browser's live WebSocket stays open. Now `stop_signal: SIGTERM` makes it exit 0 in 3 s.

### Coverage

- 🧠 **Analogy:** a checklist of rooms an inspector actually walked into. 96% doesn't prove the house is safe, but a room nobody entered is a risk.
- ⚙️ **The real thing:** `npm run coverage` (Vitest + V8) reports which lines and branches the tests ran. [vitest.config.ts](../../vitest.config.ts) lists the **business-rule** modules (where the decisions are made) and fails under 80%. To make that honest we split two files so pure rules and database code live apart (`rag/knowledge.ts` vs `rag/store.ts`, `rag/similarity.ts` vs `rag/embeddings.ts`).

### Accessibility audit

- 🧠 **Analogy:** a building inspector checking ramps, handrails and signs, so everyone can get in.
- ⚙️ **The real thing:** **axe-core** runs inside each page and checks the WCAG rules. We also checked every width for sideways scrolling, and every control for the 24 px minimum tap size.
- 🌍 Found and fixed:
  - the hidden quakes-per-hour chart could still take keyboard focus (serious),
  - place cards skipped a heading level,
  - the magnitude slider handle was 20 px,
  - the bottom-sheet handle was 20 px tall.
  After the fixes: **0 violations** on all pages at 375, 768 and 1280 px.

## 3. How the data flows (in Docker)

```
your browser ──http://localhost:8090──► web (nginx) ──/api, /socket.io──► gateway:4000
                                                                          │
         auth:4001 · places:4003 · event:4004 · alert:4005 · agent:4006 ◄─┤ (private network)
         ingest:4002 ──► kafka:29092 ──► … ──► mongo:27017 · redis:6379
                                         agent ──► host.docker.internal:11434 (Ollama on your computer)
```

## 4. The files we touched

| File | What it does |
|---|---|
| [Dockerfile](../../Dockerfile) | All images: services (multi-stage, bundled) and the website (nginx) |
| [docker-compose.yml](../../docker-compose.yml) | Profile `app`: the 7 services + web, container hostnames, health and restart settings |
| [infra/nginx/default.conf](../../infra/nginx/default.conf) | The website's front door |
| [tsup.service.config.ts](../../tsup.service.config.ts) | How a service is bundled |
| [.dockerignore](../../.dockerignore) | What never goes into an image (node_modules, `.env`, `.git`…) |
| [tools/dlq/](../../tools/dlq/src/index.ts) | `npm run dlq`, the dead-letter inspector |
| [vitest.config.ts](../../vitest.config.ts) | Coverage of the business rules, 80% minimum |

## 5. Try it yourself

1. Run the whole app in Docker (the first build takes 10–20 minutes):
   ```powershell
   docker compose --profile app up -d --build --wait
   ```
   Open http://localhost:8090 and check **● Live** in the top bar.
2. See every container and its health:
   ```powershell
   docker compose --profile app ps
   ```
3. Stop one service and watch the rest carry on (the health check says "degraded"), then start it again:
   ```powershell
   docker compose --profile app stop event
   ```
   ```powershell
   Invoke-RestMethod http://localhost:8090/api/health
   ```
   ```powershell
   docker compose --profile app start event
   ```
4. Look in the dead-letter topics:
   ```powershell
   npm run dlq
   ```
5. Run the tests with coverage, then open `coverage/index.html` in your browser:
   ```powershell
   npm run coverage
   ```
6. Stop everything:
   ```powershell
   docker compose --profile app down
   ```

## 6. What can go wrong (and how you'd notice)

- **`npm run dev` and the Docker app at the same time.** Both join the same Kafka groups and share the work. It still works, because handlers are idempotent, but logs get confusing. Run one or the other.
- **The AI doesn't answer in Docker.** Ollama must be running on your computer, and `AGENT_ENABLED=true` must be in `.env`. Containers reach it through `host.docker.internal`.
- **A build fails at `npm ci`** with "lock file out of sync": a package.json changed without `npm install` being run, so `package-lock.json` is stale. Run `npm install` and build again.
- **`npm run replay -- --clear` in Docker mode**: the replayer calls event-service on `localhost:4004`, which Docker mode doesn't publish. Replays still expire by themselves after 24 hours.

## 7. Check yourself

1. Why does the Dockerfile copy only the package.json files before running `npm ci`?
2. Inside Docker, why is MongoDB `mongo:27017` and not `localhost:27018`?
3. What does "graceful shutdown" protect against, and how did we prove it works?
4. Why measure coverage of the business rules only, not the whole codebase?
5. Name one accessibility problem the audit found and how it was fixed.

<details><summary>Answers</summary>

1. So Docker can reuse (cache) the slow install step: it only runs again when a package.json or the lockfile changes, not on every code edit.
2. Inside the private network, containers reach each other by name and on the container's own port. `localhost` inside a container means that container itself, and 27018 is only the port published to your computer.
3. Half-finished work: a message processed but not committed, or a connection cut mid-write. We stopped each container and checked it logged "shutting down" and exited with code 0.
4. Business rules are where decisions live and are pure, so tests fit them well. Servers and React screens are better checked by running them for real, which each feature's "How to test" did.
5. For example: the quakes-per-hour chart was hidden from screen readers but still focusable with the keyboard, so we turned off the chart's own keyboard layer (the screen-reader table stays). Or: the bottom sheet's handle was 20 px tall, and we made it 24 px.
</details>

## 8. Words to know

[Bundle](../GLOSSARY.md#b) · [Multi-stage build](../GLOSSARY.md#m) · [Docker image](../GLOSSARY.md#d) · [nginx](../GLOSSARY.md#n) · [Graceful shutdown](../GLOSSARY.md#g) · [Coverage](../GLOSSARY.md#c) · [Dead-letter queue](../GLOSSARY.md#d) · [Accessibility audit](../GLOSSARY.md#a)
