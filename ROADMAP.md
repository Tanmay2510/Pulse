# Earth Pulse: Roadmap

We build **one feature at a time**. Each feature goes **Build → Test → Teach**, and it only counts as **done** when all three boxes are ticked. The full spec of each feature is in [PROMPT.md](PROMPT.md#6-features-build-in-this-order).

## Progress

| # | Feature | Depends on | Built | Tested | Lesson |
|---|---|---|:-:|:-:|:-:|
| F0 | Foundation: monorepo, Docker infra, shared code | — | ✅ | ✅ | ✅ [lesson](docs/learn/F0-foundation.md) |
| F1 | Auth, API gateway and app shell | F0 | ✅ | ✅ | ✅ [lesson](docs/learn/F1-auth-gateway-shell.md) |
| F2 | Live earthquake pipeline (USGS → Kafka → Mongo) | F1 | ✅ | ✅ | ✅ [lesson](docs/learn/F2-earthquake-pipeline.md) |
| F3 | 3D Live Earth (earthquakes) | F2 | ✅ | ✅ | ✅ [lesson](docs/learn/F3-live-earth.md) |
| F4 | Replay tool (historic quakes on demand) | F2 | ✅ | ✅ | ✅ [lesson](docs/learn/F4-replayer.md) |
| F5 | NASA natural events (fires, storms, volcanoes…) | F2, F3 | ✅ | ✅ | ✅ [lesson](docs/learn/F5-natural-events.md) |
| F6 | My Places | F1, F3 | ✅ | ✅ | ✅ [lesson](docs/learn/F6-my-places.md) |
| F7 | Alerts and notifications | F2, F6 | ✅ | ✅ | ✅ [lesson](docs/learn/F7-alerts.md) |
| F8 | Weather and air quality | F6, F7 | ✅ | ✅ | ✅ [lesson](docs/learn/F8-weather.md) |
| F9 | AI risk briefings (LangGraph + LangChain agent, free local model) | F7 | ✅ | ✅ | ✅ [lesson](docs/learn/F9-ai-briefings.md) |
| F10 | Human-in-the-loop approvals (LangGraph interrupts) | F9, F6 | ✅ | ✅ | ✅ [lesson](docs/learn/F10-approvals.md) |
| F11 | Ask Earth Pulse (chat + Hugging Face RAG) | F9 | ✅ | ✅ | ✅ [lesson](docs/learn/F11-chat-rag.md) |
| F12 | Stats and timeline | F2, F3 | ✅ | ✅ | ✅ [lesson](docs/learn/F12-stats-timeline.md) |
| F13 | Production polish (Docker images, audit, docs) | F0–F12 | ✅ | ✅ | ✅ [lesson](docs/learn/F13-production.md) |

Mark a box by replacing `☐` with `✅`. **Current status: F0–F13 done (2026-12-20). All features are built.**

## How each feature gets built

1. **Kick-off:** say *"Build F<n> from PROMPT.md."* Claude re-reads that feature's spec and the docs it touches, and says in a few lines what it is about to build.
2. **Build:** only that feature. Shared code changes are kept small and explained.
3. **Test:**
   - **Automated:** Vitest tests for the feature's logic, then `npm test` and `npm run typecheck`, all green.
   - **For real:** run the feature's "How to test" steps from PROMPT.md and show the evidence: command output, Kafka UI / Redis / Mongo checks, and UI screenshots at phone (375 px) and desktop widths for UI features.
   - Anything that failed or couldn't be checked is said plainly, never hidden.
4. **Teach:**
   - A beginner-friendly explanation in chat.
   - Saved as `docs/learn/F<n>-<short-name>.md`, following the template in [docs/learn/README.md](docs/learn/README.md).
   - New words added to [docs/GLOSSARY.md](docs/GLOSSARY.md).
5. **Wrap-up:**
   - Tick the boxes above and update the README / docs if anything changed.
   - Commit **only if you ask**, with **no** "Co-Authored-By: Claude" line.

## Definition of Done (per feature)

- [ ] Every acceptance criterion in PROMPT.md is met, or any gap is written down here under "Notes".
- [ ] `npm run typecheck` and `npm test` pass.
- [ ] The "How to test" steps were run and their results shown.
- [ ] UI features: checked at 375 px, 768 px and desktop. No horizontal scroll, keyboard-usable, reduced-motion respected.
- [ ] Lesson file written and linked from [docs/learn/README.md](docs/learn/README.md). Glossary updated.
- [ ] ARCHITECTURE / API_CONTRACTS / README updated if anything changed.

## Notes and decisions log

Add a dated line whenever something changes from the plan.

- 2026-12-18: Project folder created and docs written. Data feeds verified reachable without keys: USGS real-time and FDSN, NASA EONET v3, Open-Meteo forecast/air quality/geocoding. GDACS was unreachable, so it is out of scope.
- 2026-12-18: Mongo runs on host port **27018** and Redis on **6380**, because a local `mongod` (27017) and `redis-server` (6379) are already running on this machine.
- 2026-12-18: Environment: Node 26.14, npm 8.10, Docker CLI 29 + Compose v5. Docker Desktop is installed per-user at `%LOCALAPPDATA%\Programs\DockerDesktop` and must be open before `npm run infra:up`. No Claude credentials yet; they're only needed from F9.
- 2026-12-18 (**F0 built**):
  - Versions pinned: TypeScript 7.1.2, tsx 4.23.16, Vitest 5.1.2 (+ vite 8.4.4, which Vitest needs and npm 8 doesn't install automatically), zod 4.6.7, Express 5.3.0, Mongoose 9.13.6, ioredis 6.2.0, kafkajs 2.2.4, pino 10.4.0.
  - Images pinned: mongo:7.0.50, redis:7.4.12-alpine, apache/kafka:3.9.2 (kept on 3.x because kafkajs 2.2.4 targets Kafka 3), kafbat/kafka-ui:v1.5.1.
  - Changes from the plan:
    - Added a learning-only `demo.events` topic (+ `.dlq`) and template service port **4099**.
    - No `build` script until F13 (bundling for Docker). Services run TypeScript directly with tsx.
    - No `asyncHandler` helper: Express 5 forwards errors from async routes on its own.
  - Tested: 37 Vitest tests green and the type check clean. Infra up and healthy (12 topics, `places.changes` compacted). `/health` 200 and turns 503 when Redis is stopped. Demo verified: one message processed once, a duplicate `eventId` skipped, a failing message retried 3× and then sent to `demo.events.dlq`, consumer lag 0.
- 2026-12-18 (**F1 built**):
  - New packages: jsonwebtoken 9.0.3, bcryptjs 3.0.3, http-proxy-middleware 4.2.2, socket.io 4.8.4 (+ redis-adapter 8.3.0, client 4.8.4), React 19.3, react-router 8.5, TanStack Query 5.108, Tailwind 4.3, radix-ui 1.9, motion 15, sonner 2.0, lucide-react 1.94, concurrently 10.1.
  - Changes from the plan:
    - The website runs on **5180**, not Vite's default 5173, because another project on this machine (ipl-auction-dashboard) uses 5173.
    - Logout is a public path, so it works after the access token expired.
    - Refresh tokens are stored hashed.
    - Added a `notice` live event (toast) for demos.
  - Bugs found and fixed during live testing:
    - The logo's globe disappeared on phones (shared SVG gradient id inside the hidden sidebar).
    - The tablet rail lost its styles (Radix `asChild` can't merge NavLink's function className).
    - A page reload during a server restart showed the user as logged out (session restore now retries while the server is unreachable).
  - Tested:
    - 74 Vitest tests green, type check clean.
    - Through the website's address: register, duplicate, invalid input, wrong password, login, me, faked `x-user-id`, refresh rotation, reused refresh token, logout and denylist.
    - The 21st login in a minute got 429 + Retry-After.
    - Socket.IO: anonymous vs logged-in rooms, bad token refused.
    - UI at 375 / 768 / 1280: no horizontal scroll, bottom tabs / rail / sidebar.
    - Keyboard order, light/dark, Reconnecting → Live after a restart.
  - Not checked live: `prefers-reduced-motion` (the browser pane can't emulate it; the CSS and motion settings are in place).
- 2026-12-18 (**F2 built**):
  - New services: ingest-service (4002) and event-service (4004). No new packages.
  - `npm run dev` now starts auth, ingest, event, gateway and web.
  - Choices:
    - Non-earthquake USGS events (quarry blasts, explosions) are skipped.
    - Revisions store every version: `revisions.length > 1` means the quake was revised.
    - An older version arriving late is ignored ("stale").
    - Added `time:events:active` to trim the GEO set.
    - `/api/sources` also reports which ingest copy is the leader.
    - The ingest log now says "standing by" on its first check.
  - Tested:
    - 108 Vitest tests green, type check clean.
    - First start: 175 USGS events fetched in ~3 s; 171 quakes published across 3 partitions; 4 skipped; event-store lag 0.
    - The next poll published 0 (all unchanged).
    - API through the gateway: list, filters, nearby (Hokkaido M7.1 found at 145 km), single event, 400 / 404 / 401.
    - `explain()`: GEO_NEAR_2DSPHERE on `location_2dsphere`, 1 of 171 documents examined.
    - Test-quake revision M4.1 → M4.4 stored as history and pushed live; a late stale version was ignored; the test quake was deleted afterwards.
    - A second ingest copy stood by.
    - Takeover: after an abrupt restart the new copy waited for the 90 s lock to expire, then led and backfilled 2 new quakes.
  - Known noise: kafkajs prints a harmless `TimeoutNegativeWarning` on Node 26.
- 2026-12-19 (**F3 built**):
  - New: react-globe.gl 2.38.0 + three 0.187.0. Earth textures copied from the `three-globe` package by `npm run textures -w @earth-pulse/web` into `apps/web/public/textures/`.
  - Changes from the plan:
    - The ingest backfill now uses USGS `all_week` (~1,950 quakes, fetched once when a copy becomes leader), so the 7-day view has real data. Dedup notes are kept 8 days.
    - Quake points are merged into one mesh only above 4,000 points, because merged points can't be hovered or clicked.
    - The bump relief is done in our own day/night shader, because a custom material replaces the library's bump map.
    - The selected quake lives in the URL (`/?event=usgs:…`).
  - Bugs found and fixed in the browser:
    - Ticker chips wrapped "M 1.1" onto two lines.
    - The details panel cut off long values.
    - On phones the globe was wider than the screen (camera distance is now worked out from the screen shape).
    - The globe's marker drew on top of the bottom sheet.
    - Picking a quake on a phone hid the globe under a full-height sheet (it now opens at half height, and the globe shifts up).
  - Tested:
    - 129 Vitest tests green, type check clean.
    - Desktop: textures, day/night matching the computed subsolar point (19:12 UTC → Americas lit, Asia at night), tooltip, list ↔ globe hover, click → fly + details + URL, Esc, 7d filter (1,931 quakes), keyboard search ("japan" → M7.1 Hokkaido).
    - Tablet: rail + slide-over panel open/close.
    - Phone: full globe, bottom sheet drag and tap (peek → half → full), select → half sheet with the quake visible, no horizontal scroll.
    - Live: test quakes appeared at once (count +1, NEW tag, ticker) and were deleted afterwards.
    - Performance: 53 fps rotating with 1,931 quakes.
  - Not confirmed: the 2.5 s ripple animation wasn't caught on a screenshot (tool screenshots are too slow), though the arrival logic and ring colours were verified; `prefers-reduced-motion` can't be emulated in the browser pane; touch pinch-zoom was not tested (mouse drag was).
- 2026-12-19 (**F4 built**):
  - New: `tools/replayer` (`npm run replay -- --list | --scenario <name> [--speed 600] [--dry-run] | --clear`). Scenarios `noto-2024` (75 quakes, M7.5) and `turkey-2023` (277 quakes, M7.8).
  - Changes from the plan:
    - The USGS normalizer moved from ingest-service to `packages/common/src/sources/usgs.ts`, so the replayer reuses it.
    - Replays expire by themselves: event-service sets `expireAt` = stored + 24 h, with a TTL index. `--clear` calls the new internal `DELETE /internal/replays` (token-protected, no gateway route).
    - Replays are kept off the `rank:quakes:24h` leaderboard and the `geo:events:active` set, so they never count as real activity.
    - UI: violet REPLAY tag in the list, "· replay" in the tooltip, "Originally happened" in the details.
  - Tested:
    - 138 Vitest tests green, type check clean.
    - Noto at 3000×: 75/75 sent in 46 s, all stored; they appeared live on the globe near Japan with NEW + REPLAY tags; the M7.5 showed "Originally happened Jan 1, 2024"; 0 replays on the leaderboard or active map; real `usgs:` quakes untouched.
    - Türkiye at 3000×: 277/277 stored.
    - `--clear` removed 352 replays; a reload showed none. Unknown scenario and bad speed exit with code 1. `DELETE /internal/replays` without the token → 401; through the gateway (including `..` tricks) → 401.
  - Not confirmed: Ctrl+C stopping a replay. Git Bash on Windows can't send a real Ctrl+C to another program, so it's left for the user to try (lesson step 4).
- 2026-12-19 (**AI stack decision**): the AI features (F9–F11) will use **LangGraph.js + LangChain.js** (Claude `claude-opus-5-5` via `@langchain/anthropic`) and **Hugging Face** embeddings (`Xenova/all-MiniLM-L6-v2` via transformers.js, run locally) instead of Claude Managed Agents. Why: the user wants to learn (and show) how an agent works inside; we run the agent loop ourselves, with a MongoDB checkpointer for resume and LangGraph interrupts for approvals.
- 2026-12-19 (**F5 built**):
  - New: EONET poller in ingest-service (every 10 min, same leader lock as USGS); normalizer in `packages/common/src/sources/eonet.ts`; category markers, storm paths and filter chips on the globe.
  - Changes from the plan:
    - Natural events don't use the quake time window (a wildfire may have started weeks ago). The web loads them with a new query, `/api/events?window=30d&by=updated&status=open`, and shows them while open.
    - To detect closing, ingest keeps `eonet:open` (id → last event). Closing reuses the latest version's date, so event-service treats "same version, new status" as a real change (`planUpsert`). An empty EONET answer never closes anything.
    - Redis `time:events:active` became `until:events:active` (score = expiry time), because natural events stay active 30 days after their latest update. Migrated automatically on start; afterwards the set held 1,979 entries (the week's quakes plus 37 natural events) and the old key was gone.
  - Bugs found in the browser and fixed: storm paths too faint on the ocean; details buttons squashed in the narrow panel; markers behind the Earth could still be clicked; **globe markers drew over the tablet slide-over panel** (fixed with `isolation: isolate` on the globe).
  - Tested:
    - 169 Vitest tests green (31 new), type check clean.
    - Live feed: 37 open events stored (20 wildfires, 11 icebergs, 4 volcanoes, 2 storms); `/api/sources` shows `eonet` healthy; all 37 in the active GEO set.
    - Desktop: 37 markers with distinct icons; chips hide and show kinds instantly (list and count follow, choice saved); Tropical Cyclone Yani opens with a 21-position path, wind 35 kts, JTWC source link, URL `?event=eonet:EONET_27088`.
    - Live: a fake storm (`eonet:ep-demo-f5-storm`) appeared without a reload; its update grew the path from 3 to 4 positions and moved the marker; the closed version removed it from the globe, list and ticker and from Redis. Deleted afterwards.
    - Phone 375: globe + markers, peek sheet "9 quakes · 26 natural", no horizontal scroll. Tablet 768: no horizontal scroll, no markers over the panel.
  - Not confirmed: a real NASA closing (none happened during testing; covered by tests and the fake storm), and a real Polygon event (none in the feed today; covered by tests).
- 2026-12-19 (**F6 built**):
  - New: `places-service` (:4003, DB `ep_places`) with list / create / edit / soft delete / restore, `/geocode` (Open-Meteo, cached 24 h), internal routes for F10, and `places.changes` publishing (tombstone on delete). Gateway routes `/api/places` and `/api/geocode` (logged-in only). Web: My Places page, place pins + circles on both globes.
  - Changes from the plan: place search returns a ready-made `label` ("Tokyo, Japan") instead of `admin1`; restore checks the 20-place limit; Mongoose's deprecated `new: true` option replaced with `returnDocument: "after"` (also in event-service).
  - Bug caught by a test before it shipped: the edit schema was built from the create schema **with its defaults**, so editing only the radius would have reset the label, magnitude and categories. Fixed by keeping the fields and their defaults separate.
  - Tested:
    - 189 Vitest tests green (20 new), type check clean.
    - API with a throwaway account: geocode (Tokyo, Japan first; repeat answered from cache), create, edit radius only (other fields kept), bad input (clear messages), 401 without login, 404 for unknown and malformed ids, `/internal` not reachable through the gateway.
    - Kafka `places.changes` (cleanup.policy=compact): Tokyo created 300 km → edited 500 km → **tombstone** → restored.
    - Browser, desktop: keyboard search "Paris" (↑ ↓ Enter) picked Paris, France and flew there with a 300 km circle; the radius slider redrew the circle live (700 km); Pick on globe set 36.77° N, 8.68° W; saving showed the card at once; Remove showed an Undo toast and Undo brought the place back; a simulated server error on edit rolled the card back with an error toast; "Watch this area" on a storm opened Add pre-filled; the saved place appears as a pin on Live Earth.
    - Phone 375: one column, foldable globe, no button under 40 px, no horizontal scroll.
    - The test account, its places and its sessions were deleted afterwards.
  - Not confirmed: the 20-place limit through the UI (covered by a test and the API rule, not clicked 20 times); touch dragging of the sliders (keyboard and mouse were used).
  - Note: the computer restarted during testing. Docker Desktop and the containers had to be started again; places in Mongo survived, logins (refresh tokens in Redis) did not, as expected.
- 2026-12-19 (**F7 built**):
  - New: `alert-service` (:4005, DB `ep_alerts`) with two consumer groups (`alert-places` rebuilds the places read model in Redis from `places.changes`; `alert-matcher` checks every event), alerts + notifications in MongoDB, `alerts.created` on Kafka, live pushes on `live:user:{id}`. Web: live bell with popover, alert toasts, alert arcs, place badges and recent-alerts lists. Gateway routes `/api/alerts` and `/api/notifications`.
  - Shared consumer: new `replayFromStartEachTime` option (seek to the start on joining the group, skip idempotency).
  - Changes from the plan: natural events alert by their latest update, not their start; event-service's `/events/near` gained `window=30d` and `by=updated`; a new `GET /api/alerts/summary` feeds the badges; "already nearby" also runs when a place moves, grows or watches new kinds.
  - Bugs found while running it for real, and fixed:
    - Rebuilding from the compacted topic created alerts for a place that had been **deleted later in the log** (old versions come before the tombstone). Fix: wait until caught up, then look around only places that still exist (with a test).
    - A quick restart skipped the rebuild, because Kafka refused to reset a group whose previous member hadn't timed out yet. Fix: the consumer seeks to the start itself when it joins.
  - Tested:
    - 208 Vitest tests green (19 new), type check clean.
    - Acceptance: Wajima (150 km, M4.5+) + Noto replay → **39 alerts = exactly the 39 replayed quakes M4.5+ within 150 km**; live toasts and a bell count of 36 during the replay. Re-sending all 75 quakes: still 39 alerts, 39 notifications, 39 `alerts.created` messages.
    - Rebuild: deleting `places:geo` and `place:*` and restarting rebuilt the place, created 0 duplicates, and a new test quake 68.6 km SE still alerted.
    - "Already nearby": a place 33 km from the active Yuma wildfire got an alert within seconds.
    - Bell: "Mark all read" cleared the badge; the server reported 0 unread. Phone 375: the popover fits, no horizontal scroll.
    - All test data (account, places, 45 alerts, notifications, 5 fake quakes, 75 replays, dedup notes) was deleted afterwards; deleting the places emptied the read model through tombstones.
  - Not fully confirmed: the alert arc is visible but small for nearby quakes (made thicker and higher afterwards, not re-checked by eye); toasts and live updates only arrive while the page is visible (a hidden browser pane paused them, as browsers do).
- 2026-12-19 (**F8 built**):
  - New: weather poller in ingest-service (its own copy of places from `places.changes`; checks every minute for places due every 30 min; one fetch per 0.1° cell), `weather.readings` stored in a MongoDB **time-series** collection by event-service, `GET /api/weather/:placeId`, extremes as GeoEvents that alert through the F7 pipeline. Web: current conditions + 48 h sparklines (Recharts 3.11.3) on place cards; "Extreme weather" and "Air quality" hazard chips.
  - Changes from the plan:
    - **Weather events are private**, because they reveal where a user's place is: kept out of public lists, nearby search, the map views and the live broadcast; only the place's owner can open one.
    - Extremes get one event per place, kind and day (`open-meteo:{placeId}:{kind}:{day}`), so at most one alert of each kind a day.
    - Weather alerts use the event's own title ("Wind gusts of 82 km/h at Tokyo") instead of "0 km N of Tokyo".
    - A 1-minute "due" check instead of a fixed 30-minute timer, so a new place gets weather within a minute.
    - `WEATHER_THRESHOLDS` (test override) and `POST /internal/weather/poll` (internal, leader only) for testing.
  - Fixed during testing: chart tooltips were hard to read in dark mode (now themed).
  - Tested:
    - 229 Vitest tests green (21 new), type check clean.
    - Real data: 2 places → first readings within a minute (Tokyo 10.4 °C, gusts 10.4 km/h, AQI 109); `open-meteo` source healthy; the time-series collection was created with a 30-day expiry.
    - API: owner gets readings; no login 401, someone else's place 404, bad hours 400.
    - Forced extreme (`WEATHER_THRESHOLDS={"gustKmh":1}`, added to `.env` temporarily and restored byte-for-byte): Tokyo and Yokohama (inside each other's circles) each got **only their own** gust alert; none appeared in public lists or the map views. A private event opens for its owner (200) and not for anyone else (404).
    - Deleting a place removed it from ingest's list and polled list (live within 3 s, and also during a restart replay).
    - Browser: current conditions, AQI chip, three sparklines with tooltips (48 h of synthetic readings were inserted for the screenshot), credit line; phone 375 fits, no horizontal scroll.
    - All test data deleted afterwards (account, places, alerts, 98 readings, 2 weather events).
  - Not confirmed: a real extreme (none happened; covered by tests and the forced run). Recharts needed one page reload the first time (Vite preparing the new library), which only happens once in development.
- 2026-12-20 (**AI model decision**): F9–F11 run on a **free local model by default**, with Claude optional. The model is a setting (`AGENT_MODEL_PROVIDER`: `ollama` default, `claude` optional, `fake` for tests); LangChain makes the swap a one-line change, so the LangGraph agent is the same either way. Why: the user wants to avoid paying for AI while learning. Trade-off: this laptop (2-core i5-7200U, 16 GB RAM, 2 GB GPU) can only run small models, slowly, with weaker tool use than Claude. Installing Ollama and pulling a model happen only with the user's OK.
- 2026-12-20 (**free models only**): the user decided the AI features use **only free models**: the paid Claude option is dropped (no `@langchain/anthropic`, no API keys). The agent runs on a small local model through Ollama; tests use LangChain's fake model. This replaces the "Claude optional" note above.
- 2026-12-20 (**F9 built**):
  - New: `agent-service` (:4006, DB `ep_agent`): our own LangGraph agent (`research ⇄ tools → gather → write → check`) on **Qwen 2.5 3B via Ollama** (free, local; LangChain `ChatOllama`), six zod-checked tools (cached in Redis), a MongoDB checkpointer (`checkpoints`, `checkpoint_writes`), a one-at-a-time worker, debounce + daily cap + token budget + time limit, live progress, `briefings.ready` → alert-service links alerts and notifies. Web: Briefings page (live steps, Markdown report, filters, mark read), "Briefing" links on place-card alerts and "Read the AI briefing" on Live Earth. Gateway `/api/briefings`.
  - Ollama 0.40.24 installed (user-scoped) and `qwen2.5:3b` pulled, with the user's OK. The download needed care: winget's partial file was unusable (Delivery Optimization fills it out of order: a resumed copy failed the SHA-256 check and was **not** run), so the installer was downloaded again, verified against the official SHA-256 and Ollama's code signature, then installed silently. The network dropped twice (resumed both times).
  - Changes from the plan, learned from the real runs:
    - A `gather` node fetches essential facts a small model forgets.
    - **Code writes the facts sections** ("What happened", "How close it is", biggest first, real alert count) and **the Sources list**; the model writes only the judgement sections, with standard safety guidance in its prompt. First run (model wrote everything): wrong lead quake, a 200 km/23 km contradiction, an invented record, no links. Third run: correct lead (M7.5, 5 km N), real history numbers, sound advice.
    - The model's review became a **fact-check against the facts** (unsupported claims), combined with fixed rules; the model's earlier free-form review flagged sections that were present.
    - Our own `ScriptedChatModel` (on LangChain's `BaseChatModel`) replaces LangChain's fake models in tests, because those always return their first reply.
    - Briefings wait `BRIEFING_DELAY_SECONDS` (60) so a swarm lands in one briefing; `/api/alerts` gained `eventId`.
  - Bugs caught: a too-easy history rule ("M7.5 quake" counted as a quake count); the alert count used the 25 kept copies instead of the real 40; the notification summary kept Markdown symbols.
  - Tested:
    - 258 Vitest tests green (29 new; graph routing, rewrite on missing disclaimer, rewrite cap, gather safety net, bad tool input, **crash + resume without repeating tools**), type check clean.
    - AI off: an alert arrived, no briefing was created, `aiEnabled: false` shown.
    - Real runs on the local model: Noto replay + Wajima (150 km) → **39 alerts, exactly 1 briefing**; the model chose 4 tools itself; **agent-service restarted mid-write and resumed** ("Resuming where it stopped…") without re-running tools; done in ~10 min (9.6k tokens in, 1.1k out). Two more places (Anamizu, Suzu) → one briefing each; 119 alerts linked; 3 "briefing ready" notifications; "Read the AI briefing" on Live Earth; phone 375 fits. All test data deleted.
  - Known limits: a small local model is slow (9–10 min) and the fact-check sometimes flags things for you to double-check; the report always says it can make mistakes and ends with the disclaimer. The AI is off by default (`AGENT_ENABLED=false`).
- 2026-12-20 (**F10 built**):
  - New: the `add_watched_place` tool (the model sees it, but only the new **`approval` node** runs it, after `interrupt()`), briefing status **`waiting`** ("Needs your OK"), `approvals[]` on briefings, `POST /api/approvals/:toolCallId` (resumes with `Command({ resume })` + `interruptAfter: ["approval"]`), live `approval:requested` / `approval:resolved`, an Approve / Deny card and an app-wide toast. alert-service gained `POST /internal/notifications` (the bell entry); places-service's `POST /internal/places` gained a `requestId` idempotency key. The finished report gets a code-written "Suggested action" section.
  - Changes from the plan, learned from the real runs:
    - **Code decides when a suggestion is useful** (M6+ quake whose 100 km aftershock zone reaches 25 km+ outside the place's circle, not already covered by one of the person's places), and the model is told the exact call. **Qwen 2.5 3B ignored the suggestion in both real runs**, even when told exactly what to call, so `gather` makes it as a **safety net** (logged as `suggestedBy: "safety net"`). The approval mechanism is the same either way.
    - One question per briefing (`MAX_APPROVALS_PER_RUN = 1`), one `interrupt()` per node visit (the node re-runs on resume, so a second question would repeat the first one's action).
    - Resuming only the approval step (`interruptAfter`) makes the place appear in ~3 s instead of waiting for the slow writing; the briefing then goes back to `queued`.
  - Bugs found while running it for real, and fixed:
    - The first `{userId, requestId}` unique index was **sparse**, and a user's second ordinary place failed with a 500 (a compound sparse index still indexes every document that has `userId`). Fixed with a **partial** index; the bad index (only ever on this machine, minutes old) was dropped by hand.
    - The first suggestion rule asked the new "Aftershocks" place to add itself (its centre was 0.5 km from the quake) and asked Anamizu for a zone already approved. Fixed with the 25 km margin and the "already watched" check (with tests).
    - Progress said "Writing the briefing…" just before "Waiting for your approval…"; the result line repeated "approved". Both fixed.
  - Tested:
    - 276 Vitest tests green (18 new: pause at `interrupt()` with nothing added, deny never calls places-service, allow calls it **exactly once** with the idempotency key, a rebuilt graph on the same checkpoints still has the question, `interruptAfter`, one question per run, mixed read + approval calls, bad input, safety net, the suggestion rule), type check clean.
    - Real runs (Noto replay, local model): Wajima 150 km → no suggestion (correct, already covered). Wajima 100 km → paused with "Aftershocks: Noto Peninsula, 100 km around 37.49° N, 137.27° E"; bell notification "The AI analyst asks for your OK"; places unchanged. **agent-service restarted while waiting** (new process): the card was still shown and actionable. **Approve** with the keyboard at 375 px → place in My Places after **2.8 s**, "already nearby" alerts for it at once, weather within a minute, pins on the globe; the finished report says "You approved". **Deny** with the mouse on Anamizu → still 3 places; the agent carried on and the report says "You declined, so nothing was changed". Answering twice → 409; unknown id → 404; bad decision → 400; repeating the create with the same `requestId` → 200 `alreadyExisted`, no second place; `/internal` not reachable through the gateway.
    - Phone 375: card fits, 44 px buttons, no horizontal scroll.
  - Not confirmed live: the crash-recovery path (`resolveLeftovers`: an answer saved but not applied before a crash, picked up after 30 s) has no automated test (it needs MongoDB) and wasn't forced live. The 503 `AI_OFF` answer was not triggered live. A model-made suggestion (rather than the safety net's) is only covered by tests with the scripted model.
- 2026-12-20 (**F11 built**):
  - New: the chat graph (`recall → agent ⇄ tools / approval`), `chat-runner.ts` (streams words as `chat:message`, steps as `chat:progress`, resumes after restarts), `chats` collection and `/api/chats` routes (+ `DELETE`), the knowledge base `ep_agent.embeddings` filled by consumer group `agent-knowledge`, our own `MiniLMEmbeddings` (Hugging Face `Xenova/all-MiniLM-L6-v2` via `@huggingface/transformers` 4.3.2), app links `event:// geo:// place:// briefing://`, the Ask page, and Live Earth `?at=` / `?place=` fly-to. The F10 approval step became a shared `makeApprovalNode` (limit per chat message).
  - The ~23 MB model was downloaded with the user's OK (74 s, cached in git-ignored `.cache/huggingface`; afterwards ~12 ms per text).
  - Changes from the plan:
    - `@langchain/community` was **not** used: it requires the OpenAI and IBM SDKs (against the free-models-only rule), so `HuggingFaceTransformersEmbeddings` was replaced by a ~40-line class on LangChain's `Embeddings` base.
    - A `recall` step always searches memory with the question before the model runs (RAG even if a small model skips the tool).
    - Code adds an "On the map" line from this turn's tool results; `briefing://` links added.
    - Weather extremes are never embedded (private); replays expire after 24 h (TTL).
    - Minimum match score 0.3 (a test showed a wildfire scoring 0.22 against a Japan-quake question).
    - Briefings don't start while a chat answers (one local model).
  - Tested:
    - 300 Vitest tests green (24 new: chat routing, RAG before tools, memory across a rebuilt graph, model-called `search_knowledge`, chat approvals per turn, tool cap, token streaming, memory failure tolerated, history cutting, cosine ranking with hand-made vectors, knowledge texts and privacy, link parsing (including `javascript:` refused), the "On the map" footer), type check clean.
    - Real runs (local models): 132 events embedded from the Kafka backlog on first start, 0 weather events; a finished Noto briefing was embedded (private to its owner).
    - "Why so many quakes near Japan today?" → answer in ~3 min using `search_events` + `historical_quakes`; the text grew in 171 steps (23 s → 191 s); "On the map" links; clicking one opened Live Earth on the M7.1 Hokkaido quake.
    - Follow-up "Have we seen anything like this before?" → the **model called `search_knowledge` itself**, understood "this" from the previous answer, and cited the 2024 Noto M7.5 by meaning with its own `event://` links.
    - agent-service was **restarted mid-answer**: it logged "resuming a chat answer after a restart" and finished.
    - A page reload kept the conversation. `geo://` (`?at=`) flew the globe to Chile.
    - 375 px: no horizontal scroll, the input above the bottom tabs, 44 px Send.
    - All test data deleted afterwards (account, place, chat, briefing, checkpoints, 39 alerts, 41 notifications, the briefing and 41 replay knowledge entries); 91 real-event knowledge entries kept.
  - Known limits / not confirmed:
    - Answer quality is small-model quality: the Japan answer leaned on 30-year history instead of today's Noto swarm, and the follow-up didn't cite the Wajima briefing (it cited quakes).
    - No marker is drawn at a `geo://` point (the globe only flies there).
    - The on-screen phone keyboard can't be emulated here (`interactive-widget=resizes-content` is set).
    - `place://` links, an approval inside a chat, and the 409/429/503 chat errors were not clicked live (covered by tests or code paths).
- 2026-12-20 (**F12 built**):
  - New: `GET /api/stats` (event-service: one aggregation with `$facet` + the Redis leaderboard, cached 60 s), source health `status`, the Stats page (stat cards, "Events by kind" bars that open a filtered Live Earth, quakes per hour, top 10, source health every 30 s), the Live Earth timeline ("Replay the last 24 h") and `?category=&window=` on Live Earth.
  - Changes from the plan:
    - Natural events count by their latest update in the range (the globe shows all open ones updated within 30 days, so the numbers differ on purpose).
    - The hourly chart is the current hour + 23 before it; the 24 h total can include a few quakes from the partial hour before the first bar.
    - Category bars are plain HTML buttons instead of a chart, so they work with the keyboard and screen readers.
  - Performance work, found while running the timeline for real:
    - The first version ran at **9 fps** while playing (idle globe 52–55 fps). Fixes:
      - the shown events only change when a quake "happens" (binary search `countUpTo`);
      - React redraws ~12×/s, not 60×/s;
      - the globe, list and ticker are `memo`;
      - the globe's ~25 inline accessor functions are now defined once. They made react-globe.gl redo every point on every render, and that was the big one.
    - Result: ~30 fps median (33 ms frames), 17–18 fps average with spikes when points are added, on this 2-core laptop in the development build.
  - Bugs found in the browser and fixed: "M M 5.8" (double prefix); a stray ":" in the chart tooltip; category bars and the range switch were under 40 px; `Timeline.tsx` and `timeline.ts` clashed on Windows (file names ignore case), so the logic file is `playback.ts`.
  - Tested:
    - 313 Vitest tests green (17 new: pipeline stages, counts, 24-hour fill, leaderboard order, totals, timeline range / up-to / crossed / binary search / 20 s playback / labels, bar order, `failing` status), type check clean.
    - Spot-check against MongoDB with separate plain queries: quakes 24 h 198 = 198, 7 d 1,868 = 1,868, natural 7 d (storms 2, wildfires 4, ice 5) identical, open natural 37 = 37, top quakes identical, hourly sum 195 + 3 in the partial hour = 198.
    - Bar click (keyboard Enter on Wildfires) opened Live Earth with only wildfires and 7 days.
    - Timeline: played the day in ~21 s ending at 198 quakes = Stats; Right arrow +5 min, Page Up +1 h, End = now, Space on Play restarts from the start; a mouse drag moved 12:49 AM → 12:50 PM (61 → 152 quakes).
    - Source health: with USGS pointed at a dead port, `/api/sources` said `failing` 2 s after the first failed poll and the Stats card showed "Failing · fetch failed"; after a normal restart it was "Healthy" again on the first good poll.
    - Stats at 375 px: no horizontal scroll, every button ≥ 40 px.
  - Not confirmed: touch dragging of the slider (a native range input, but not tried with a finger); a real network cut (simulated with a dead address for USGS only); the replay/private-weather exclusion live (none existed during testing; covered by the pipeline test); smoothness in a production build (to check in F13).
- 2026-12-20 (**F13 built**):
  - New:
    - One multi-stage `Dockerfile` (services bundled with tsup 9.0.0 into one `dist/index.js` with `@earth-pulse/common` inlined; slim `node:26.14.0-bookworm-slim` runtime as user `node` with a health check; the website built by Vite and served by `nginx:1.28.1-alpine`).
    - `docker compose --profile app` runs the 7 services + web on **http://localhost:8090** with container hostnames.
    - `npm run dlq` (dead-letter inspector, `tools/dlq`), `npm run coverage` (80% gate on business rules), `npm run app:up/down/logs`.
    - README with screenshots, diagram, Docker and dev instructions, credits.
  - Changes from the plan:
    - Debian slim instead of Alpine: the Hugging Face model's onnxruntime needs glibc.
    - `kafka-init` joined the `app` profile so topics exist first.
    - New settings: `TRUST_PROXY` (gateway; `uniquelocal` behind nginx, otherwise every visitor would share one rate limit) and `HF_CACHE_DIR` (agent; the bundled file can't find the project's `.cache`).
    - Two files split so coverage measures pure rules only: `rag/store.ts` out of `rag/knowledge.ts`, `rag/similarity.ts` out of `rag/embeddings.ts`.
  - Bugs found and fixed:
    - nginx security headers were missing (server-level `add_header` is dropped in locations with their own).
    - nginx was force-killed on stop (exit 137) because its default stop waits for open WebSockets; now `stop_signal: SIGTERM`, exit 0 in 3 s.
    - Accessibility (axe-core 4.14.1): the hidden per-hour chart was focusable (serious; Recharts `accessibilityLayer={false}`); place cards skipped a heading level (h3 → h2); the magnitude slider handle (20 → 24 px) and the bottom-sheet handle (20 → 24 px) were under the 24 px minimum.
  - Tested:
    - 319 Vitest tests green (6 new: DLQ tool, health store, briefing API shapes); coverage of the business-rule modules: lines 96.3%, statements 95.5%, functions 91.7%, branches 85.4% (gate 80/80/80/75); type check clean.
    - Docker:
      - All 8 images built; every container healthy.
      - Through http://localhost:8090: health all ok, sources ok (Open-Meteo "stale" with no places, as expected), register, add a place, events, stats, a deep link `/ask/123` (200), live Socket.IO through nginx ("● Live"), security headers, 1-year cache on hashed assets.
      - Stopping event-service: graceful ("shutting down", exit 0, 5 s); the others kept running; health "degraded, events down"; `/api/events` 502 and `/api/sources` 200 meanwhile; after start, healthy in ~6 s with Kafka lag 0.
      - Stopping everything: all 8 exit 0.
      - Images: ~400 MB per service (each adds 38 MB of packages to the shared Node layer), agent 1.7 GB (onnxruntime + sharp), web 104 MB.
    - Timeline in the production build at 1280×800: idle 35 fps, playing 17 fps, 95th-percentile frame 100 ms (dev build: 167 ms).
    - Accessibility and responsive audit: login + Live Earth, My Places, Briefings, Ask, Stats (and a broken chat link) at 375, 768 and 1280 px: 0 axe violations (WCAG 2 A/AA, 2.1 AA, best practices), no horizontal scroll, no target under 24 px.
    - DLQ tool: listed all 6 dead-letter topics (only `demo.events.dlq` holds the F0 demo message) and showed its reason; its throwaway consumer group was removed.
    - All test data deleted afterwards.
  - Not confirmed:
    - A truly *fresh clone* on another computer (tested on this machine's checkout, with the images built from scratch).
    - `prefers-reduced-motion` and the AI features inside Docker (AI is off in `.env`; Ollama via `host.docker.internal` is configured but not exercised).
    - A screen-reader walkthrough (axe checks the rules, not the experience).
    - The register page wasn't run through axe (login was; same components).
