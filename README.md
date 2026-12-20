# 🌍 Earth Pulse

**A live 3D view of what the planet is doing right now, with an AI analyst that tells you what it means for the places you care about.**

Earth Pulse streams real earthquakes, wildfires, storms, volcanoes, floods, weather and air quality onto a spinning 3D globe in real time.

1. Save the places that matter to you: home, family, a trip.
2. When something happens near one of them, you get a live alert.
3. An AI agent (running on a free model on your own computer) then writes a plain-language risk briefing: what happened, how far away, how unusual it is there, what the weather means, and sensible next steps.

> ⚠️ Earth Pulse is an informational learning project, **not an official warning system**. Always follow your local authorities.

## Status

✅ **All 14 features (F0–F13) are built, tested and explained** in a beginner lesson each. See [ROADMAP.md](ROADMAP.md) for the evidence and the honest "not confirmed" notes.
- **F0 (Foundation):** the infrastructure, the shared code and a learning example service.
- **F1 (Auth, gateway and app shell):** accounts and login, the single front door, live connection, and the responsive website frame.
- **F2 (Live earthquake pipeline):** real earthquakes from USGS flow through Kafka into MongoDB and Redis, and are served at `/api/events`.
- **F3 (3D Live Earth):** a real-time 3D globe with day and night, a week of quakes, search, filters, and a phone-friendly bottom sheet.
- **F4 (Replay tool):** `npm run replay` replays famous past quake sequences (Japan 2024, Türkiye 2023) onto the live globe, fast-forwarded and labelled.
- **F5 (NASA natural events):** wildfires, storms (with their paths), volcanoes and icebergs from NASA EONET on the globe, with filter chips.
- **F6 (My Places):** save places to watch (search or pick on the globe), each with its own radius, quake size and hazards; edit, delete and undo feel instant.
- **F7 (Alerts):** when an event happens near one of your places, you get a live toast, a bell notification and an arc on the globe, with no duplicates.
- **F8 (Weather and air quality):** live weather and air quality for each place, 48-hour charts, and alerts on extreme wind, heat, cold, rain or bad air.
- **F9 (AI briefings):** our own LangGraph agent, running on a free model on your computer, looks up quake history, weather and nearby events and writes a short, sourced risk briefing for serious alerts (off by default).
- **F10 (Human approval):** the agent may *suggest* watching a new area, but it pauses (a LangGraph interrupt) until you click Approve or Deny.
- **F11 (Ask Earth Pulse):** chat with the analyst. Answers stream in, remember the conversation, find earlier events and briefings *by meaning* (local Hugging Face embeddings), and their links fly the globe.
- **F12 (Stats and timeline):** a Stats page (counts, the day's biggest quakes, data-source health) and a 20-second replay of the last 24 hours on the globe.
- **F13 (Production polish):** every service as a small Docker image, the whole app with one command, a dead-letter inspector, an 80% coverage gate on the business rules, and an accessibility pass.

## Screenshots

| Live Earth | Stats |
|---|---|
| ![Live Earth: the 3D globe with the day's earthquakes and natural events](docs/screenshots/live-earth.jpg) | ![Stats: number cards, events by kind, quakes per hour](docs/screenshots/stats.jpg) |
| **Ask Earth Pulse** | **On a phone (375 px)** |
| ![Ask: a chat answer with links that fly the globe](docs/screenshots/ask.jpg) | ![Live Earth on a phone with the bottom sheet](docs/screenshots/phone.jpg) |

👉 **[See every page with screenshots and what it does → docs/FEATURES.md](docs/FEATURES.md)**

## How it fits together

```
 USGS · NASA EONET · Open-Meteo (free, no keys)
        │ polls
        ▼
  ingest-service ──► Kafka geo.events.raw ──┬─► event-service ──► MongoDB + Redis (GEO, rankings) ──┐
        ▲                                   ├─► alert-service ──► alerts, notifications ───────────┤
        │ places.changes (compacted)        └─► agent-service (knowledge base, embeddings)          │ Redis pub/sub
  places-service ◄── My Places                   │ alerts.created → briefings (LangGraph + Ollama)   ▼
                                                 └─ chat (LangGraph, RAG)              gateway (auth, rate limits,
  auth-service ◄── accounts, tokens                                                    REST proxy, Socket.IO)
                                                                                              │
                                                       browser ◄── nginx (Docker) / Vite (dev) ┘
```

Every arrow between services is Kafka or a documented internal REST call; no service reads another's database. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What it's built with

| Part | Tech |
|---|---|
| Frontend | React + Vite + TypeScript, Tailwind, react-globe.gl (three.js), TanStack Query, Socket.IO client |
| Backend | Node.js 26 + Express microservices (TypeScript) |
| Database | MongoDB 7 (GeoJSON + 2dsphere indexes, time-series collections) |
| Messaging | Apache Kafka (KRaft), including a compacted topic |
| Speed layer | Redis 7: GEO search, rankings, caching, rate limits, pub/sub |
| AI agent | **LangGraph.js + LangChain.js** agent (our own loop) with tools, checkpoints and human approval, running on a **free local model (Ollama)**. No paid AI |
| Embeddings / RAG | **Hugging Face** `all-MiniLM-L6-v2` run locally with transformers.js |
| Infra | Docker Compose |

How the pieces fit together: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). New to all this? Start with [docs/learn/00-big-picture.md](docs/learn/00-big-picture.md).

## Prerequisites

- **Node.js 26** (`node -v`)
- **Docker Desktop**, installed and **running** (`docker info` should work)
- **Git**
- For the AI features only (F9+): **[Ollama](https://ollama.com/)** with a small model (free, runs on your computer). No accounts or API keys needed anywhere:

  ```powershell
  ollama pull qwen2.5:3b
  ```

  Then set `AGENT_ENABLED=true` in `.env`. The first chat search downloads the ~23 MB Hugging Face model once.

> This project's MongoDB and Redis run in Docker on ports **27018** and **6380**, so they don't clash with a MongoDB or Redis already installed on your machine (27017 / 6379).

## Run everything in Docker (one command)

The easiest way to see the finished app. Only Docker Desktop is needed (Node.js isn't).

1. Create your settings file and set `INTERNAL_TOKEN`, `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` to long random strings:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Build the images and start the infrastructure, the 7 services and the website (the first build takes 10–20 minutes):

   ```powershell
   docker compose --profile app up -d --build --wait
   ```

3. Open **http://localhost:8090**. Stop it all with:

   ```powershell
   docker compose --profile app down
   ```

In Docker, containers find each other by name (`mongo:27017`, `redis:6379`, `kafka:29092`, `gateway:4000`), nginx serves the website and forwards `/api` and `/socket.io` to the gateway, and the AI reaches Ollama on your computer through `host.docker.internal`.

## Quick start (for development)

Run these in PowerShell from the project folder, with Docker Desktop open.

1. Create your settings file (first time only). Then open `.env` and set `INTERNAL_TOKEN` to a long random string:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Install the libraries:

   ```powershell
   npm install
   ```

3. Start MongoDB, Redis, Kafka and Kafka UI, and create the Kafka topics:

   ```powershell
   npm run infra:up
   ```

4. Start the app: every service plus the website, all in one window:

   ```powershell
   npm run dev
   ```

5. Open **http://localhost:5180**, create an account, and look for **● Live** in the top bar. To check the backend from PowerShell:

   ```powershell
   Invoke-RestMethod http://localhost:5180/api/health
   ```

6. About a minute later, the last week's real earthquakes are on the globe at http://localhost:5180. For the raw data, open http://localhost:5180/api/events in the browser, or in PowerShell:

   ```powershell
   (Invoke-RestMethod "http://localhost:5180/api/events?window=24h").events | Select-Object -First 5 title, magnitude, time
   ```

Other useful commands:

| Command | What it does |
|---|---|
| `npm run dev:template` | Run the F0 learning example service on port 4099 |
| `npm test` | Run the automated tests |
| `npm run typecheck` | Check the TypeScript for mistakes |
| `npm run infra:status` | Show the containers and whether they're healthy |
| `npm run infra:down` | Stop the containers (data is kept) |
| `npm run infra:reset` | Stop the containers **and delete all their data** |
| `npm run topics` | Re-create any missing Kafka topics |
| `npm run replay -- --scenario noto-2024` | Replay a famous quake sequence onto the live globe (F4) |
| `npm run coverage` | Tests + coverage of the business rules (fails under 80%) |
| `npm run dlq` | How many messages each dead-letter topic holds; `-- --show alerts.created` shows why they failed |
| `npm run app:up` / `app:down` / `app:logs` | The whole app in Docker (see above) |

## Ports

| What | URL / port |
|---|---|
| Web app (dev) | http://localhost:5180 |
| Web app (Docker, `--profile app`) | http://localhost:8090 |
| API gateway | http://localhost:4000 |
| Kafka UI | http://localhost:8080 |
| Services | auth 4001 · ingest 4002 · places 4003 · event 4004 · alert 4005 · agent 4006 |
| MongoDB / Redis / Kafka | 27018 / 6380 / 9092 |

## Documentation

| Doc | What's inside |
|---|---|
| [PROMPT.md](PROMPT.md) | The full spec: every feature with acceptance criteria |
| [ROADMAP.md](ROADMAP.md) | Progress checklist and how each feature is built |
| [CLAUDE.md](CLAUDE.md) | Working rules for Claude Code in this repo |
| [docs/FEATURES.md](docs/FEATURES.md) | A page-by-page tour with screenshots: what each screen does |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Services, Kafka topics, Redis keys, Mongo collections |
| [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md) | REST endpoints, live socket events, Kafka message shapes |
| [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md) | The public data feeds and how we use them |
| [docs/UI_GUIDE.md](docs/UI_GUIDE.md) | Responsive layout, colors, globe layers, interactions |
| [docs/GLOSSARY.md](docs/GLOSSARY.md) | Every technical word, explained simply |
| [docs/learn/](docs/learn/README.md) | Beginner lessons, one per feature |

## Data and credits

- Earthquakes: **U.S. Geological Survey (USGS)** Earthquake Hazards Program (public domain)
- Natural events: **NASA EONET** (Earth Observatory Natural Event Tracker)
- Weather, air quality and geocoding: **[Open-Meteo.com](https://open-meteo.com/)** (CC BY 4.0)
- Globe imagery: **NASA Blue Marble** (public domain), via the three-globe example textures
- 3D globe: [react-globe.gl](https://github.com/vasturiano/react-globe.gl) by Vasco Asturiano
- AI model: **Qwen 2.5 3B** by the Qwen team (Alibaba Cloud), run locally with **[Ollama](https://ollama.com/)**; check the [Qwen licence](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct) before any commercial use
- Embeddings: **[sentence-transformers/all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2)** (Apache 2.0) in its [Xenova](https://huggingface.co/Xenova/all-MiniLM-L6-v2) ONNX version, run with transformers.js
- Agent framework: [LangGraph.js and LangChain.js](https://github.com/langchain-ai/langgraphjs) (MIT)
