# Glossary: every word, explained simply

Each entry gives a **plain explanation** and then **how Earth Pulse uses it**. New words are added as each feature is built. The tag in brackets shows the feature where you first meet it for real.

Jump to: [0–9](#09) · [A](#a) · [B](#b) · [C](#c) · [D](#d) · [E](#e) · [F](#f) · [G](#g) · [H](#h) · [I](#i) · [J](#j) · [K](#k) · [L](#l) · [M](#m) · [N](#n) · [O](#o) · [P](#p) · [R](#r) · [S](#s) · [T](#t) · [U](#u) · [V](#v) · [W](#w) · [Z](#z)

---

## 0–9

**2dsphere index** [F2]: MongoDB's index for locations on a round Earth. It makes "near" and "within" queries fast.

## A

**AI agent** [F9]: an AI model that doesn't just answer once. It *decides which tools to use*, uses them, reads the results, and keeps going until the job is done, like a research assistant who can look things up.
*In Earth Pulse:* a free local model investigates an alert by calling our tools (quake history, weather, nearby events), then writes a briefing.

**Access token** [F1]: the short-lived "visitor pass" (a JWT, 15 minutes) the browser sends with each request as `Authorization: Bearer <token>`. Kept only in memory, so closing the tab forgets it.

**API (Application Programming Interface)** [F1]: a menu of requests one program can make to another, and what it gets back. Like a restaurant menu: you don't go into the kitchen, you order from the menu.
*In Earth Pulse:* `GET /api/events` is one item on our menu.

**API gateway** [F1]: the single front door for all requests. It checks who you are, applies limits, and sends you to the right room.
*In Earth Pulse:* `gateway` on port 4000. The browser only ever talks to it.

**Accessibility audit (axe)** [F13]: checking pages against accessibility rules (WCAG: labels, contrast, headings, focus…). **axe-core** is a free checker that runs inside the page and lists problems.
*In Earth Pulse:* every page at 375 / 768 / 1280 px: 0 axe violations, no sideways scroll, no tap target under 24 px.

**ARIA** [F1]: extra labels in the HTML that tell screen readers what something is or does, e.g. `aria-label="Notifications"` on an icon-only button, or `aria-current="page"` on the link for the page you're on.

**Approval (human-in-the-loop)** [F10]: the AI must ask a person before doing something that changes things. The person clicks Approve or Deny.
*In Earth Pulse:* the agent can *suggest* watching a new place, but only you can say yes.

**Animation frame (requestAnimationFrame)** [F12]: the browser calls your function right before it draws the next picture, usually 60 times a second, and pauses when the tab is hidden. The right way to animate.
*In Earth Pulse:* the timeline moves its playhead every frame, but only asks React to redraw about 12 times a second.

**Aggregation pipeline (MongoDB)** [F2, F12]: a list of steps MongoDB runs on documents one after another (filter, sort, group, add fields…), like a factory line.
*In Earth Pulse (F12):* `statsPipeline` does `$match` → `$addFields` → `$facet` (three branches at once: counts for 7 days, counts for 24 hours, quakes per hour with `$dateTrunc`) in one trip to the database.
*In Earth Pulse:* the nearby search is a pipeline whose first step, `$geoNear`, finds events near a point and adds each one's distance.

**At-least-once delivery** [F2]: a guarantee that a message arrives *one or more* times, never zero. In return, everyone downstream must handle duplicates gracefully (see *Idempotency*).
*In Earth Pulse:* ingest publishes first and remembers second, so a crash in between can cause a harmless duplicate but never a lost quake.

**App link (custom link scheme)** [F11]: a link that points *inside our app* instead of to a website, like `event://usgs:abc`, `geo://37.5,137.3`, `place://<id>` or `briefing://<id>`.
*In Earth Pulse:* the chat's answers use them; the Ask page turns them into buttons that open Live Earth and fly the globe there.

**Attribution**: giving credit to whoever provides data.
*In Earth Pulse:* the footer credits USGS, NASA and Open-Meteo.

**Authentication / Authorization** [F1]: authentication answers "who are you?" (logging in). Authorization answers "what are you allowed to do?".
*In Earth Pulse:* login proves who you are, and then you can only see *your own* places.

## B

**Backend** [F1]: the part of an app that runs on servers, not in your browser. It stores data, does the work, and answers requests.

**Backfill** [F2]: filling in what you missed. When ingest-service starts (or takes over as leader), it first fetches the whole *last day* of quakes, not just the last hour.

**Backoff (retry with backoff)** [F0]: when something fails, try again after a short wait, waiting longer each time, like coming back to a closed shop a bit later each time.
*In Earth Pulse:* a failing Kafka message is retried after 0.2 s, then 1 s, then sent to the dead-letter topic.

**Bundle (bundler)** [F13]: joining many source files into one ready-to-run file. A bundler (we use **tsup**, built on esbuild) follows the imports and writes them out together.
*In Earth Pulse:* each service + `@earth-pulse/common` becomes one `dist/index.js`; outside packages stay normal imports, installed in the image.

**Bearing** [F7]: the compass direction from one point to another (N, NE, E…).
*In Earth Pulse:* "M5.2 quake 120 km **NE** of Pune".

**bcrypt / hashing** [F1]: turning a password into scrambled text that can't be turned back. To check a login, we hash what you typed and compare.
*In Earth Pulse:* we never store your real password, only its bcrypt hash.

**Breakpoint** [F1]: the screen width at which a layout changes. Ours are 768 px (phone → tablet) and 1024 px (tablet → desktop).

**Bottom sheet** [F3]: a panel that slides up from the bottom of a phone screen and can be dragged taller or shorter.
*In Earth Pulse:* event details on phones.

## C

**Cache** [F2]: a quick-to-reach copy of something that's slow to get, kept for a short time. Like writing a phone number on a sticky note instead of looking it up every time.
*In Earth Pulse:* Redis caches event lists (15 s), geocoding (24 h) and weather (15 min).

**Catching up (Kafka)** [F7]: reading a topic's old messages until you reach the newest one. While catching up, you're reading history, not news.
*In Earth Pulse:* alert-service rebuilds its places list from the start of places.changes and only looks for "already nearby" events once it has caught up.

**Centroid** [F5]: the middle point of a shape.
*In Earth Pulse:* a wildfire area (polygon) is shown as a marker at its centroid.

**Checkpointer (LangGraph)** [F9]: saves an agent's progress after every step, like a video game's save point. If the program crashes, it carries on from the last save instead of starting over.
*In Earth Pulse:* LangGraph saves each briefing's and chat's progress in MongoDB (`ep_agent`).

**Claude**: Anthropic's paid AI model. *Not used in Earth Pulse:* the agent runs only on free local models (see Ollama), by the user's choice (2026-12-20).

**CLI (command-line interface)** [F4]: a program you run by typing a command in a terminal and steer with flags such as `--speed 600`. Like a TV remote instead of a whole menu.
*In Earth Pulse:* `npm run replay -- --scenario noto-2024` runs the replayer.

**Client** [F1]: the program that asks for things, usually your browser. The **server** answers.

**Compacted topic** [F6]: a Kafka topic that keeps **only the latest message for each key**, forever. Like a contacts list that keeps each person's newest phone number, not every number they ever had.
*In Earth Pulse:* `places.changes` keeps the latest version of every place, so other services can rebuild their place list at any time.

**Component (React)** [F1]: a reusable piece of UI, like a button, a card or the whole globe, written as a function.

**Consumer** [F2]: a program that **reads** messages from a Kafka topic.

**Consumer group** [F0, F2]: a team of consumers sharing the work of reading a topic. Each message goes to **one member of each group**, and different groups each get their own copy.
*In Earth Pulse:* `event-store` and `alert-matcher` are two groups, so both event-service and alert-service see every quake. In F0 the template service's group is `template-demo`.

**Consumer lag** [F0]: how many messages are waiting on a topic that a consumer group hasn't handled yet. 0 means it's all caught up.

**Combobox** [F3]: a text box with a list of suggestions you can pick from with the mouse or the arrow keys and Enter, e.g. the quake search.

**Container** [F0]: a sealed box that holds a program plus everything it needs to run, so it works the same on any computer. Like a lunchbox packed with the whole meal.

**Camera (3D)** [F3]: the imaginary eye looking at a 3D scene. Moving it is how you "fly" around the globe; its *altitude* is how far above the surface it is.

**Context window** [F9]: how much text a model can keep in mind at once. Small models have short ones.
*In Earth Pulse:* tool results are summarised and clipped before the model sees them.

**Cosine similarity** [F11]: a number that says how closely two vectors point the same way: 1 = same meaning, 0 = unrelated. Only the direction counts, not the length.
*In Earth Pulse:* `rankBySimilarity` in agent-service scores every saved embedding against your question and keeps the best (score 0.3 or more).

**CQRS (command/query split)** [F7]: keeping the data you WRITE (the official copy) separate from copies shaped for fast READING (read models).
*In Earth Pulse:* places-service owns places in MongoDB; alert-service keeps its own read-only copy in Redis, built from Kafka.

**CRUD** [F6]: **C**reate, **R**ead, **U**pdate, **D**elete, the four basic things you do with saved data.

## D

**Coverage (test coverage)** [F13]: how much of the code the tests actually run, as a percentage of lines and branches (each side of an `if`). Not proof of correctness, but a gap shows code nobody has checked.
*In Earth Pulse:* `npm run coverage` measures the business-rule modules and fails under 80% (it's ~96%).

**Database** [F0]: organized, permanent storage for data.

**Dead-letter queue (DLQ)** [F0, F13]: where messages go when they keep failing, so they don't block everything else. Like a "returned mail" box you can inspect later.
*In Earth Pulse:* `<topic>.dlq` topics; `npm run dlq` lists them and `npm run dlq -- --show <topic>` shows why messages failed (F13).
*In Earth Pulse:* each topic has a `.dlq` twin, e.g. `geo.events.raw.dlq`.

**Day/night terminator**: see *Terminator*.

**Device pixel ratio** [F3]: how many real screen dots make up one CSS pixel. It's 2 or 3 on most phones, which is why phone screens look sharp.

**Debounce** [F6, F9]: wait until things calm down before acting once. Like a lift that waits a moment for more people instead of leaving with each one.
*In Earth Pulse:* search waits 250 ms after you stop typing, and the agent writes one briefing per place per 30 min even if 20 quakes hit.

**Denylist** [F1]: a list of things that are no longer allowed, even though they'd otherwise look valid.
*In Earth Pulse:* when you log out, your access token's id goes on the denylist (`deny:jti:*` in Redis) until it would have expired anyway.

**Dedup (deduplication)** [F2]: making sure the same thing isn't processed or shown twice.

**Docker image** [F0, F13]: the sealed recipe-and-ingredients box a container is started from, e.g. `mongo:7.0.50`. The part after `:` is the exact version.
*In Earth Pulse (F13):* one `Dockerfile` builds an image per service (`earth-pulse/gateway:local`…) and one for the website (nginx).

**Docker volume** [F0]: storage that lives outside a container, so data survives when the container is stopped or replaced.
*In Earth Pulse:* `mongo-data`, `redis-data` and `kafka-data`. `npm run infra:reset` deletes them.

**Docker** [F0]: the tool that builds and runs containers.
**Docker Compose** [F0]: a file (`docker-compose.yml`) that starts several containers together with one command.
*In Earth Pulse:* `npm run infra:up` starts Mongo, Redis, Kafka and Kafka UI.

## E

**Embedding** [F11]: a list of numbers (a **vector**) that captures what a piece of text *means*. Texts with similar meanings get similar numbers, even if they use different words.
*In Earth Pulse:* `Xenova/all-MiniLM-L6-v2` (free, run on this computer by transformers.js) turns finished briefings, quakes of M5+ and NASA events into 384-number embeddings, stored in `ep_agent.embeddings`. "Big tremor on the Japanese coast" lands closest to the Noto quake.

**Endpoint** [F1]: one specific address on an API, like `POST /api/auth/login`.

**Envelope (message envelope)** [F0]: the standard wrapper around every Kafka message: `eventId` (a unique tracking number), `type`, `version`, `occurredAt`, `source` and the `payload` (the actual content). Like the label on a parcel.

**Environment variable** [F0]: a setting given to a program from outside its code (ports, passwords, URLs), usually kept in a `.env` file.
*In Earth Pulse:* `.env.example` lists them all. Your own `.env` is never committed to git.

**EONET (Earth Observatory Natural Event Tracker)** [F5]: a free NASA service listing natural events happening now (wildfires, storms, volcanoes, icebergs…), each with its positions over time.
*In Earth Pulse:* ingest-service asks it every 10 minutes.

**Event lifecycle** [F5]: the stages something goes through, here simply **open → closed**. A storm is open while it's active and closed when it's over.
*In Earth Pulse:* when an event disappears from NASA's open list we publish it once as closed, and it drops off the globe.

**Event** [F2]: (1) a natural event such as a quake or fire; (2) in software, a message saying "something happened". Earth Pulse uses both meanings.

**Event-driven architecture** [F2]: services react to messages about things that happened, instead of constantly asking each other.

**Express** [F1]: a small Node.js library for building web servers and APIs. The "E" in MERN.

## F

**Fan-out** [F7]: one message, many readers. Several consumer groups each get their own copy of every message on a topic, like one newspaper delivered to many houses.
*In Earth Pulse:* every new event on geo.events.raw goes to event-service (to store it) and to alert-service (to check places).

**Fixture (test fixture)** [F2]: a saved sample of real-looking data that tests run against, so they don't depend on the internet.
*In Earth Pulse:* `services/ingest-service/test/fixtures/usgs-feed.json`, a tiny USGS feed with tricky cases.

**FPS (frames per second)** [F3]: how many pictures a moving scene draws each second. 60 is buttery smooth; below ~30 feels jerky.
*In Earth Pulse:* the globe ran at 53 FPS with 1,931 quakes.

**FDSN** [F4]: the USGS service for searching historical earthquakes by place and time.

**Frontend** [F1]: the part of an app you see and click, running in your browser.

## G

**Geocoding** [F6]: turning a place name ("Pune") into coordinates (latitude, longitude).

**Geodesic circle** [F6]: a circle drawn on the round Earth: every point exactly the same distance (e.g. 300 km) from the centre. Near the poles it covers more degrees of longitude, so it isn't a flat circle on a map.
*In Earth Pulse:* the green radius around each watched place.

**GeoJSON** [F2]: a standard way to write map shapes as JSON: Point, LineString (a path) and Polygon (an area). **Coordinates are `[longitude, latitude]`**, longitude first!

**GEO set / GEOSEARCH (Redis)** [F2, F7]: Redis can store points with coordinates and instantly answer "what's within 300 km of here?".
*In Earth Pulse:* `places:geo` finds which saved places are near a new quake.

**GEOSEARCH (Redis)** [F7]: a Redis command that answers "which saved points are within N km of here?" in a millisecond.
*In Earth Pulse:* finding the places near a new event.

**Graph (LangGraph): nodes and edges** [F9]: a flowchart. Each **node** is a step ("gather facts", "write briefing") and each **edge** is an arrow saying what comes next, sometimes with a condition ("if the check failed, go back").
*In Earth Pulse:* the briefing agent is a small graph: gather → write → check.

## H

**Graceful shutdown** [F0, F13]: when asked to stop (Ctrl+C, or `docker stop` sending SIGTERM), a program finishes what it's doing, closes its connections and exits cleanly (exit code 0) instead of being cut off mid-task.
*In Earth Pulse:* every service closes its HTTP server, Kafka consumers/producer, Redis and MongoDB, then exits; in Docker `init: true` passes the signal on.

**Hallucination (AI)** [F9]: when an AI model states something false with confidence, such as an invented number or date.
*In Earth Pulse:* prompts say "use only the facts given", tools supply real numbers, and the check step looks for invented figures.

**Haversine distance** [F0]: the formula for the distance between two points on a sphere (the Earth).

**Hash function (SHA-256)** [F1]: turns any text into a fixed-length fingerprint. The same input always gives the same fingerprint, but you can't work backwards from it. bcrypt is a *slow* hash made for passwords; SHA-256 is a *fast* one.
*In Earth Pulse:* refresh tokens are stored as SHA-256 fingerprints, so a copy of Redis is useless to an attacker.

**Hook (React)** [F1]: a function starting with `use` that lets a component remember things or react to changes, e.g. `useState`, `useEffect`, or our own `useAuth()` and `useLive()`.

**HTTP status code** [F1]: the three-digit number every API answer starts with. 200 OK · 201 created · 204 OK with nothing to send back · 400 your request is wrong · 401 log in first · 404 not found · 409 conflict (e.g. email taken) · 429 too many requests · 500 our fault · 502 a service behind the gateway didn't answer · 503 unhealthy.

**Health check** [F0]: a simple endpoint (`/health`) that says whether a service and its connections are OK.

**Hugging Face** [F11]: a huge free library of ready-made AI models, plus tools to run them. Many small models run on your own computer, with no account or API key.
*In Earth Pulse:* we run the `all-MiniLM-L6-v2` embedding model locally with transformers.js.

## I

**Idempotency** [F0]: doing the same thing twice has the same effect as doing it once. Important because messages can arrive twice.
*In Earth Pulse:* every Kafka message has an `eventId`, and we remember processed ids in Redis.

**Idempotency key** [F10]: a unique id sent with a "create" request so that sending it twice creates only one thing. Like a cloakroom ticket: the same ticket always gets the same coat.
*In Earth Pulse:* agent-service sends the approval's tool-call id as `requestId` when adding a place; places-service returns the existing place if it sees that id again.

**Index (database)** [F2]: a lookup structure that makes searches fast, like the index at the back of a book.
*In Earth Pulse:* the **2dsphere index** makes "events near this point" fast.

**Internal endpoint** [F2, F4]: a URL meant only for our own services, not the public. It needs the secret `x-internal-token`, and the gateway has no route to it.
*In Earth Pulse:* `DELETE /internal/replays` removes replayed quakes.

**Interrupt (LangGraph)** [F10]: pausing an agent mid-way to wait for a human, then resuming exactly where it stopped. Like a cashier calling the manager to approve a refund. In code: `interrupt(question)` inside a node; the state is already saved, so the wait costs nothing and survives restarts.
*In Earth Pulse:* the agent pauses before adding a watched place until you click Approve or Deny (the briefing shows "Needs your OK").

## J

**Job queue / worker** [F9]: a list of jobs waiting to be done, and a loop that does them one by one.
*In Earth Pulse:* new briefings are queued in MongoDB; one worker writes them one at a time, so the laptop isn't overloaded.

**JSON** [F0]: a simple text format for data: `{"name": "Tokyo", "lat": 35.68}`.

**JWT (JSON Web Token)** [F1]: a signed "visitor pass" the server gives you after login. You show it with each request. It expires (ours after 15 min) and is renewed with a **refresh token**.

## K

**Kafka** [F0, F2]: a system for passing messages between programs reliably and in order, and keeping them for a while. Picture a post office with labelled conveyor belts: senders drop parcels on a belt, and any number of receivers can read them, at their own pace.

**Kafka UI** [F0]: a web page (http://localhost:8080) for looking inside Kafka: topics, messages, consumer groups.

**Knowledge base** [F11]: the collection of things the chat can look up by meaning: notable events and your finished briefings, each with its embedding.
*In Earth Pulse:* `ep_agent.embeddings`, filled by the `agent-knowledge` consumer group from `geo.events.raw` and `briefings.ready`. Briefings are private to their owner; replays are forgotten after a day.

**Key (Kafka message key)** [F2]: a label on a message. Messages with the same key always go to the same partition, so they stay in order.

**KRaft** [F0]: Kafka's built-in way of managing itself (no extra "ZooKeeper" program needed).

## L

**LangChain** [F9]: a library of building blocks for AI apps: a common way to talk to AI models (local or hosted), define tools, write prompts and use embeddings. We use the TypeScript version, LangChain.js.
*In Earth Pulse:* `ChatOllama` talks to the free local model; our tools are LangChain tools checked by zod.

**LangGraph** [F9]: a library, built on LangChain, for running AI agents as a **graph** (flowchart) of steps, with saving (checkpoints) and pausing for humans (interrupts). LangChain gives the bricks; LangGraph is the plan for how they're put together.
*In Earth Pulse:* agent-service runs the briefing, approval and chat agents as LangGraph graphs.

**Lazy loading / code splitting** [F3]: downloading a big piece of the website only when it's needed.
*In Earth Pulse:* the 3D globe code (three.js) is fetched only when you open Live Earth, so the rest of the site loads fast.

**Latitude / longitude** [F2]: a position on Earth. Latitude is north–south (−90 to 90) and longitude is east–west (−180 to 180).

**Leader lock / leader election** [F2]: a short-lived Redis key that says "I'm the one doing this job", so two copies of a service don't both do it. The holder renews it every 30 s; if it crashes, the key expires (90 s) and another copy takes over.
*In Earth Pulse:* `lock:ingest:leader`. Only the leader polls USGS.

**LLM (large language model)** [F9]: an AI model trained on lots of text that can read and write language, like the small open models Ollama runs (or big hosted ones such as Claude or GPT).
*In Earth Pulse:* the part of the agent that decides which tools to call and writes the briefing.

**Lua script (Redis)** [F2]: a tiny program that runs *inside* Redis as one uninterruptible step, e.g. "if I still own the lock, extend it", so nobody can sneak in between the check and the change.

**Logger** [F0]: code that writes what a program is doing (and its errors) so you can follow along. We use pino.

## M

**Magnitude** [F2]: how strong an earthquake is. Each +1 is about 32× more energy.

**Managed Agents (Claude)**: an Anthropic service that runs an AI agent's loop on Anthropic's servers. *Not used in Earth Pulse:* we chose to build our own agent loop with LangGraph instead (decided 2026-12-19), to learn how agents work inside.

**Markdown** [F9]: a simple way to format text with symbols: ## for headings, - for lists, [text](link) for links.
*In Earth Pulse:* the agent writes briefings in Markdown and the website displays them nicely.

**Multi-stage build** [F13]: a Dockerfile with several build "rooms" (`FROM … AS deps`, `… AS build`, `… AS service`). Heavy tools are used in early stages; only the last stage becomes the image, so it stays small and holds no source code or dev tools.

**MERN**: **M**ongoDB + **E**xpress + **R**eact + **N**ode.js, a popular JavaScript stack.

**Mesh** [F3]: a 3D shape made of tiny triangles. Each quake spike is a mesh, and the Earth is a big sphere mesh.

**Memoisation (React `memo`, `useMemo`, `useCallback`)** [F12]: remembering a result so it isn't redone when nothing it depends on changed. `memo` skips re-drawing a component; `useCallback` keeps the *same* function object between renders.
*In Earth Pulse:* the globe, list and ticker are `memo`; the globe's helper functions are defined once. Before that, every timeline frame made the globe redo all its points (9 fps instead of ~30).

**Middleware** [F0]: a step every request passes through on its way to the route, like a security guard or a receptionist checking a form. It can let the request continue, change it, or stop it with an error.
*In Earth Pulse:* `requireInternal` (checks the internal token) and `requireUser` (reads the user id).

**Microservice** [F0]: a small program that does one job well, working with others. Like stations in a restaurant kitchen (grill, salads, desserts) instead of one cook doing everything.

**Migration (data)** [F5]: a one-time change that moves existing data into a new shape, so the new code can use it.
*In Earth Pulse:* event-service moved the old Redis key `time:events:active` to `until:events:active` when it started.

**Model provider** [F9]: which company or program supplies the AI model. Keeping it a setting means you can switch without changing the agent.
*In Earth Pulse:* Ollama, running on this computer (free). Tests use a fake model instead.

**MongoDB** [F0]: a database that stores data as flexible JSON-like **documents**. Good with location data. The "M" in MERN.
**Mongoose** [F1]: a Node.js library that makes MongoDB easier to use, with schemas.

**Monorepo** [F0]: one code repository holding many projects (all our services, the web app and shared code).

## N

**nginx** [F13]: a small, very fast web server. In Docker it serves the built website and passes `/api` and `/socket.io` on to the gateway (a reverse proxy), like Vite does in development.

**Node.js** [F0]: lets JavaScript/TypeScript run on a computer or server, not just in a browser. The "N" in MERN.

**Normalization** [F2]: converting data from different sources into one common shape.
*In Earth Pulse:* USGS and NASA data both become **GeoEvents**.

**npm / npm workspaces** [F0]: npm installs JavaScript packages. Workspaces let one repo manage many packages together.

## O

**Offset** [F0, F2]: a message's position number in a Kafka partition. Consumers remember their offset like a bookmark.

**Ollama** [F9]: a free program that runs open AI models on your own computer, with no account and no cost per use. Slower and less capable than big hosted models on a normal laptop.
*In Earth Pulse:* the agent's "brain" (via LangChain's ChatOllama). Everything stays free.

**Optimistic update** [F6]: the UI shows your change immediately, assuming it will work, and undoes it if the server says no.

**Outcome / rubric (agent)** [F9]: a checklist describing a good result. The agent's work is graded against it and improved until it passes.

## P

**Partial index** [F10]: an index that only includes documents matching a filter. A **unique** partial index enforces "no duplicates" only among those documents.
*In Earth Pulse:* `{userId, requestId}` is unique only for places that *have* a `requestId` (`partialFilterExpression`). A *sparse* index would not work here: a compound sparse index still includes every document that has *any* of its fields.

**Partition** [F2]: a topic is split into partitions (lanes) so the work can be shared out. We use 3 per topic.

**Polling** [F2]: asking a source "anything new?" on a timer.
*In Earth Pulse:* USGS every 60 s.

**package.json** [F0]: the ID card of a JavaScript project: its name, the libraries it needs (dependencies) and its shortcut commands (scripts such as `npm run dev`).

**Port** [F0]: a numbered door on a computer that a program listens on, e.g. the gateway on 4000.

**Port mapping** [F0]: connecting a door on your computer to a door inside a container, written `"27018:27017"` (your 27018 → the container's 27017).

**Private event** [F8]: an event that belongs to one person's place, so it's stored and alerted like any other but never shown publicly.
*In Earth Pulse:* extreme weather measured at your place (it would reveal where your place is).

**Prompt / system prompt** [F9]: the instructions given to an AI model. The system prompt sets its role and rules ("You are an Earth analyst… never invent numbers").
*In Earth Pulse:* each step of the agent (research, write, check) has its own short prompt.

**Protected route** [F1]: a page that needs you to be logged in. If you aren't, you're sent to the login page and brought back afterwards.
*In Earth Pulse:* My Places, Briefings and Ask.

**Proxy (reverse proxy)** [F1]: a go-between that receives a request and forwards it to the right server, then passes the answer back. The caller never talks to that server directly.
*In Earth Pulse:* the gateway proxies `/api/auth/*` to auth-service, and the Vite dev server proxies `/api` and `/socket.io` to the gateway.

**Producer** [F2]: a program that **writes** messages to a Kafka topic.

**Pub/sub (publish/subscribe)** [F1, F7]: a sender shouts on a named channel and everyone listening hears it at once; nobody stores the message.
*In Earth Pulse:* alert-service publishes to Redis `live:user:{id}`, the gateway hears it and pushes it to that user's browser.

**Pure function** [F2]: a function whose answer depends only on its inputs and that changes nothing else (no network, no clock, no database). Same input, same output, every time, which makes it easy to test.
*In Earth Pulse:* business rules like `planReplay` and `quakeSeverity`.

**Query plan / explain()** [F2]: MongoDB can tell you *how* it will answer a query: which index it uses and how many documents it reads. A good plan reads few documents.
*In Earth Pulse:* the nearby search reads 1 document out of 171, thanks to the 2dsphere index.

**Pub/Sub (Redis)** [F1, F2]: publish/subscribe. One program shouts on a named channel, and everyone listening hears it instantly. Nothing is stored.
*In Earth Pulse:* `live:global` carries new events to the gateway, which pushes them to browsers.

## R

**RAG (retrieval-augmented generation)** [F11]: before the AI answers, we first *look up* relevant facts and hand them to it, so it answers from real data instead of memory. Like an open-book exam.
*In Earth Pulse:* before the chat model thinks, the `recall` step searches the knowledge base with your question and puts the closest items in its prompt; the model can also search again itself with the `search_knowledge` tool.

**Rate limiting** [F1]: capping how many requests someone can make per minute, to stop abuse.

**React** [F1]: a library for building user interfaces from components. The "R" in MERN.

**ReAct (agent loop)** [F11]: "Reason + Act": the model thinks, asks for a tool, reads the result, and repeats until it can answer.
*In Earth Pulse:* the chat graph `agent ⇄ tools`.

**Read model** [F7]: a copy of data shaped for fast lookups, built from events.
*In Earth Pulse:* alert-service's `places:geo` in Redis, built from `places.changes`.

**Redis** [F0]: an extremely fast in-memory data store. Great for caches, counters, rankings, locks, geo-search and live messaging. Think of a whiteboard next to the kitchen: quick to read and write, but not where you keep the permanent records.

**Reduced motion** [F3]: an operating-system setting for people who get dizzy from animations. We turn animations off when it's on.

**React Context / Provider** [F1]: a way to share something (the logged-in user, the live connection, the theme) with every component without passing it through each one by hand. The *Provider* holds the value, and components read it with a hook.

**Refresh token** [F1]: a longer-lived secret (30 days) used only to get a new access token when the old one expires.
**Rotation:** every time it's used, it's swapped for a brand-new one and the old one stops working, so a stolen copy goes stale quickly.

**Replay** [F4]: re-sending real past data through the live system, sped up and clearly labelled, to demo or test. Like TV highlights of an old match with "REPLAY" in the corner.
*In Earth Pulse:* `npm run replay` replays Noto 2024 or Türkiye 2023 onto the globe.

**Rollback (UI)** [F6]: putting the screen back the way it was when an optimistic change fails on the server.
*In Earth Pulse:* if saving a place fails, the card returns to its old values and a message says why.

**Room (Socket.IO)** [F1]: a named group of open connections that the server can message all at once.
*In Earth Pulse:* `global` (everyone) and `user:{id}` (just your own tabs and devices).

**Resume (LangGraph `Command`)** [F10]: continuing a paused (interrupted) graph with the human's answer: `new Command({ resume: value })`. The paused node runs again, and this time `interrupt()` returns `value`.
*In Earth Pulse:* Approve / Deny resumes the briefing with `{ decision: "allow" }` or `{ decision: "deny" }`.

**Responsive design** [F1]: one website that rearranges itself to fit phones, tablets and desktops.

**REST** [F1]: a common style of API using URLs and HTTP methods: GET (read), POST (create), PATCH (update), DELETE.

**Rubric** [F9]: a checklist of what a good answer must contain, used to grade work.
*In Earth Pulse:* every briefing must have source links, the distance, real history numbers, the weather, practical steps and the "not an official warning" note; the check step grades the draft against it.

## S

**Safety net (agent)** [F9, F10]: plain code that does what a small AI model was supposed to do but forgot (fetch a fact, make a suggestion), so the result doesn't depend on the model's luck.
*In Earth Pulse:* `gather` fetches missing facts (F9) and makes the aftershock-zone suggestion if the model didn't (F10).

**Schema** [F0]: a description of what shape data must have (fields, types, limits). We check data against schemas with **zod**.

**Server state / query cache (TanStack Query)** [F3]: the browser's saved copy of data fetched from the API. We load a week of quakes once, then update that copy in place when the live connection says something changed, with no re-download.

**Server** [F1]: a program (or computer) that waits for requests and answers them.

**Shader** [F3]: a tiny program that runs on the graphics card for every pixel, deciding its colour.
*In Earth Pulse:* our shader mixes the daytime photo and the night-lights photo depending on where the Sun is.

**Session (agent)** [F9]: one conversation or job with the AI agent, with its own history.
*In Earth Pulse:* each chat is one LangGraph **thread** (see Thread).

**Severity** [F2]: our 5-level scale: info, minor, moderate, severe, extreme.

**Sparkline** [F8]: a tiny line chart with no axes, just showing the shape of a trend (going up, down, wavy). Hover for exact values.
*In Earth Pulse:* the 48-hour temperature, gust and air-quality lines on each place card.

**Stacking context (z-index)** [F5]: how a web page decides what's drawn on top. Things with a higher `z-index` cover lower ones, but only within the same "stack". `isolation: isolate` makes an element its own stack, so nothing inside it can rise above things outside it.
*In Earth Pulse:* the globe is isolated, so its markers stay under the list panel.

**Streaming tokens** [F11]: sending the AI's answer to the screen word by word *as it's written*, instead of all at once at the end. The wait feels much shorter.
*In Earth Pulse:* LangGraph's `streamMode: "messages"` gives the pieces; agent-service pushes the text so far as `chat:message` over the live socket.

**Subsolar point** [F3]: the spot on Earth where the Sun is directly overhead right now. It moves 15° west every hour, and between 23.4° N and 23.4° S over the year.

**Skip link** [F1]: a hidden "Skip to content" link that appears when a keyboard user presses Tab first, letting them jump past the navigation.

**Socket.IO / WebSocket** [F1]: a connection that **stays open**, so the server can push updates to your browser instantly. Like a phone call instead of sending letters.

**Soft delete** [F6]: marking something as deleted instead of erasing it, so it can be restored (Undo).

**Stale update** [F2]: an older version of something that arrives *after* a newer one (messages can be delayed). We compare timestamps and ignore it.

**Source health** [F2, F12]: whether each data feed is working. *ok* (recent good poll), *failing* (the latest poll failed: shows within one poll, e.g. network off), *stale* (no good poll for 3× the interval), *waiting* (never polled yet).

**Sorted set (Redis)** [F2, F12]: a list kept automatically in order by a score, perfect for leaderboards.
*In Earth Pulse:* `rank:quakes:24h` (score = magnitude): the Stats page's top 10 is one `ZREVRANGE … 0 9`.
*In Earth Pulse:* the biggest quakes of the last 24 h.

## T

**Thread (LangGraph)** [F9, F11]: one saved line of work for an agent, identified by a `thread_id`. Everything on that thread (every message and step) is kept by the checkpointer.
*In Earth Pulse:* one thread per briefing, and one per chat (`chat-<id>`), which is the chat's memory: the next question is understood in context, even after a restart.

**Timeline scrubber** [F12]: a slider over a span of time; dragging it (or pressing Play) shows how things looked at that moment.
*In Earth Pulse:* "Replay the last 24 h" on Live Earth plays the day in ~20 seconds, with ripples as each quake "happens".

**Threshold** [F8]: the line where a value starts to count, e.g. gusts of 75 km/h or more are "extreme".
*In Earth Pulse:* weather thresholds can be lowered for tests with WEATHER_THRESHOLDS.

**Time shifting** [F4]: moving old timestamps to "now" while keeping the gaps between them (divided by a speed).
*In Earth Pulse:* at `--speed 600`, an aftershock 1 hour after the main shock arrives 6 seconds after it.

**Toast** [F1]: a small message that pops up for a few seconds and disappears by itself, like "Welcome back, Priya!".

**Texture** [F3]: an image wrapped around a 3D shape, like the Earth photo on our globe.

**Terminator (day/night)** [F3]: the line between day and night on Earth. Our globe draws it in the right place for the current time.

**three.js** [F3]: a library for 3D graphics in the browser. react-globe.gl is built on it.

**Time-series collection** [F8]: a MongoDB collection optimized for measurements over time (like weather readings). It groups readings of the same thing (here: the same place) into "buckets" by time, so they take less space and "the last 48 hours of X" is fast. Old readings can expire automatically.

**Toggle button** [F5]: a button that stays pressed or unpressed, like a light switch. Screen readers learn its state from `aria-pressed`.
*In Earth Pulse:* the category filter chips.

**Token (AI)** [F9]: a small piece of text (roughly ¾ of a word) that AI models read and write. Counting tokens measures how much work a model did.
*In Earth Pulse:* each briefing has a token budget, so a confused model can't run forever.

**Tombstone** [F6]: a message with an empty value meaning "this key was deleted". In a compacted topic it removes the item.

**Tool / tool call (AI)** [F9]: a function the AI is allowed to ask us to run (e.g. `get_weather`). We run it and send back the result.

**Topic (Kafka)** [F0]: a named stream of messages, like one labelled conveyor belt, e.g. `geo.events.raw`.

**three.js / WebGL** [F3]: WebGL lets a web page draw 3D graphics using the graphics card. three.js is the library that makes WebGL easier, and react-globe.gl builds the globe on top of it.

**Track (path)** [F5]: the line through an event's positions over time, stored as a GeoJSON **LineString**.
*In Earth Pulse:* storm paths on the globe.

**tsx** [F0]: a tool that runs TypeScript files directly, and with `tsx watch` restarts them whenever you save a change.

**TTL (time to live)** [F0, F2, F4]: how long data lives before it deletes itself automatically. A MongoDB **TTL index** deletes documents automatically once a date field is old enough.
*In Earth Pulse:* the idempotency stamps `idem:*` live for 7 days.

**Type check** [F0]: running the TypeScript compiler only to look for mistakes, without producing any files. `npm run typecheck`.

**TypeScript** [F0]: JavaScript plus types, which catch mistakes before the code runs.

## U

**Unique index** [F7]: a database rule that refuses a second record with the same values.
*In Earth Pulse:* `{placeId, eventId}` on alerts, so the same event can never alert the same place twice.

**Upsert** [F2]: "update if it exists, insert if it doesn't".

**US AQI (Air Quality Index)** [F8]: one number from 0 to 500 for how clean the air is: 0–50 Good, 51–100 Moderate, 101–150 Unhealthy for sensitive groups, 151–200 Unhealthy, 201–300 Very unhealthy, 301+ Hazardous.
*In Earth Pulse:* AQI 151 or more counts as an air-quality extreme and can alert you.

## V

**Vector** [F11]: a list of numbers, e.g. `[0.12, -0.4, …]`. Two vectors can be compared to see how "close" they are (cosine similarity).
*In Earth Pulse:* embeddings are vectors with 384 numbers.

**Vite** [F1]: the fast development server and build tool for our React app.

**Vitest** [F0]: the tool that runs our automated tests.

## W

**WebSocket**: see *Socket.IO*.

**WMO weather code** [F8]: an international number for the kind of weather (0 clear, 3 cloudy, 61 rain, 95 thunderstorm…), from the World Meteorological Organization.
*In Earth Pulse:* turned into words like "Partly cloudy" on place cards.

## Z

**zod** [F0]: a library that checks data matches a schema, giving clear errors if it doesn't.
