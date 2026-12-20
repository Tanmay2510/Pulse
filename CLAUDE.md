# CLAUDE.md: how to work on Earth Pulse

Earth Pulse is a learning project: a MERN + Kafka + Redis + AI-agent microservices app on live Earth data, with a 3D globe UI. The user is **new to this tech** and is learning while we build.

## Always start here

1. Read [PROMPT.md](PROMPT.md) (full spec) and [ROADMAP.md](ROADMAP.md) (what's done and what's next).
2. Build **only the feature the user asked for** (e.g. "Build F3"). Never start the next feature on your own. When it's done, stop and let the user decide.
3. Follow the loop for every feature: **Build → Test → Teach** (PROMPT.md §5.1), then update ROADMAP.md.

## Testing rules

- Write Vitest tests for the feature's logic. Run `npm run typecheck` and `npm test`.
- Run the feature for real using its "How to test" steps, and show the evidence (command output, Kafka UI / Redis / Mongo checks, UI screenshots at 375 px and desktop for UI work).
- Report honestly: if something fails or wasn't checked, say so plainly.

## Teaching rules (very important)

The user doesn't know the tech yet. After each feature passes its tests, teach it in chat **and** save it as `docs/learn/F<n>-<short-name>.md` using the template in [docs/learn/README.md](docs/learn/README.md).

- **Assume zero prior knowledge.** Explain every technical word the first time it appears, or link it to [docs/GLOSSARY.md](docs/GLOSSARY.md). Add new words to the glossary.
- **Analogy first, then the real thing.** Example: "Kafka is like a post office with conveyor belts…", then what Kafka actually does here.
- **Point at the real project.** Name the files that were just written (with links) and the screens or tools to look at (Kafka UI, browser, terminal).
- **Show the data flow** with a small diagram (text arrows are fine).
- **Keep it short and friendly.** Short sections, plain words, no walls of text. Explain the "why", not just the "what".
- **End with "Try it yourself"** (commands to run, things to click) and **3–5 "Check yourself" questions**, with answers hidden in a `<details>` block.
- Point out one or two **"what can go wrong"** cases and how you'd notice them.

## Git rules

- Commit or push **only when the user asks**.
- **Never add a `Co-Authored-By: Claude …` line** (or any Claude co-author trailer) to commits.
- Never commit `.env` files or secrets.

## Project facts

- Windows machine. Use PowerShell commands in instructions to the user.
- Ports: gateway 4000 · auth 4001 · ingest 4002 · places 4003 · event 4004 · alert 4005 · agent 4006 · web 5180 · Kafka 9092 (containers: `kafka:29092`) · Kafka UI 8080 · **Mongo 27018** · **Redis 6380** · web in Docker (`--profile app`) **8090**. Web is on **5180**, not Vite's default 5173, because other Vite projects on this machine use 5173.
- A local `mongod` (27017) and `redis-server` (6379) already run on this machine. **Don't stop them or use those ports.** The project's own Mongo and Redis run in Docker on 27018 and 6380.
- Docker Desktop must be running before `npm run infra:up`. It's installed per-user at `%LOCALAPPDATA%\Programs\DockerDesktop`. Containers are named `ep-mongo`, `ep-redis`, `ep-kafka`, `ep-kafka-ui`.
- In Git Bash, prefix `docker exec` commands that use container paths with `MSYS_NO_PATHCONV=1`, otherwise `/opt/kafka/...` gets rewritten to a Windows path.
- `npm run dev` starts every built service plus the website (via `concurrently`). Add each new service to that script. `npm run dev:template` runs the F0 example.
- F13: `docker compose --profile app up -d --build --wait` runs everything in containers (http://localhost:8090). A new service needs a block in `docker-compose.yml` (copy one that uses `<<: *service`) and `build`/`start:prod` scripts (`tsup --config ../../tsup.service.config.ts`). `npm run coverage` must stay ≥ 80% on the business-rule modules listed in `vitest.config.ts`.
- New gateway routes, public paths and rate limits go in `services/gateway/src/policy.ts`.
- kafkajs prints a harmless `TimeoutNegativeWarning` on Node 26; ignore it.
- When testing with made-up events, give them an obviously fake id (e.g. `usgs:ep-demo-…`) and delete them from Mongo and the Redis views afterwards.
- New services start as a copy of `services/_template` and use `@earth-pulse/common` (`createServiceApp`, `loadConfig`, `runConsumer`, …). The template's `demo.events` topic and port 4099 are for learning only.
- Node 26, npm 8.10. Ask before changing anything installed globally.
- Data feeds need **no API keys** (see [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md)). Respect their poll cadences.
- AI agent (F9+): **our own agent built with LangGraph.js + LangChain.js** (MongoDB checkpointer, `interrupt()` for approvals), plus **Hugging Face** embeddings (`Xenova/all-MiniLM-L6-v2`, run locally with transformers.js) for RAG in chat. Not Claude Managed Agents (user's decision, 2026-12-19).
  - **Free models only** (user's decision, 2026-12-20): the agent runs on a small local model through **Ollama** (`@langchain/ollama`). **Do not add any paid AI provider** (no Claude/Anthropic, OpenAI, etc.) or anything needing an API key or account. Tests use LangChain's fake chat model.
  - It's off unless `AGENT_ENABLED=true`.
  - **Ask before installing Ollama** (a program installed on the computer) **and before pulling a model** (a few GB), and before the first Hugging Face model download (~23 MB). The laptop is modest (2-core i5-7200U, 16 GB RAM, 2 GB GPU): prefer small models and expect slow local answers.

## Conventions (summary of PROMPT.md §5)

- **TypeScript everywhere**, npm workspaces (`packages/*`, `services/*`, `apps/*`, `tools/*`).
- Services never read another service's database. They talk via Kafka or documented internal REST (with `x-internal-token`).
- Validate all input with zod. Errors look like `{ "error": { "code", "message" } }`.
- Kafka messages use the shared envelope. Consumers are idempotent, and a message moves to `<topic>.dlq` after 3 failures.
- Business rules are pure functions with tests.
- UI must be **responsive** (375 / 768 / desktop, no horizontal scroll) and **interactive**, with loading, empty and error states, keyboard and ARIA support, and `prefers-reduced-motion` respected. See [docs/UI_GUIDE.md](docs/UI_GUIDE.md).
- Keep [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md) in sync with the code.
