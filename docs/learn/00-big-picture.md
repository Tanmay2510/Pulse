# 00: The big picture 🌍

> **In one sentence:** Earth Pulse watches the planet live (earthquakes, fires, storms, weather), shows it on a 3D globe, and uses an AI assistant to explain what it means for the places you care about.
> **Time to read:** ~15 min · **You need to know:** nothing yet. Every word is explained.

---

## 1. What we're building

Imagine your family lives in Japan and you live in India. One night there's an earthquake near them. You'd want to know:

- *Did something happen near them?*
- *How big was it, and how far away?*
- *Is this normal for that area, or unusual?*
- *Is the weather making things worse?*
- *What should they do?*

Normally you'd check five different websites. **Earth Pulse does it for you, automatically, in real time.**

### Your journey as a user

1. **You sign up** and see a **3D Earth** slowly spinning, with little dots appearing as real earthquakes happen around the world, plus icons for wildfires, storms and volcanoes.
2. **You save your places**: "Home: Pune", "Family: Tokyo", each with a circle around it (say 200 km).
3. **Something happens inside a circle.** Your screen shows a pop-up, the place card turns to **Alert**, and an arc flies across the globe from the quake to Tokyo.
4. **An AI assistant writes you a briefing:** "A magnitude 5.4 earthquake struck 120 km north-east of Tokyo… quakes this size happen there about 3 times a year… light rain, no wind issues… here's what local authorities advise…"
5. **You can chat with it:** "Is this normal?" "What else is happening near my places?"

---

## 2. Two sides of every app: front and back

🧠 **Analogy: a restaurant.**
- The **dining room** is what customers see: the menu, the table, the food arriving.
- The **kitchen** is where the work happens: cooking, storing ingredients, managing orders.

⚙️ **The real thing:**
- The **frontend** is the dining room: the website in your browser (buttons, the globe, pages).
- The **backend** is the kitchen: programs on a computer (a **server**) that fetch data, store it, and answer the frontend's requests.

The frontend **asks**, and the backend **answers**. The list of questions the backend accepts is its **API** (like a menu: you can only order what's on it).

🌍 **In Earth Pulse:** your browser asks `GET /api/events` ("give me recent events"), and the backend answers with a list of earthquakes.

---

## 3. The building blocks, one by one

### 🧑‍🍳 Microservices: kitchen stations

🧠 A big restaurant doesn't have one cook doing everything. It has **stations**: grill, salads, desserts, dishwashing. Each station is good at one job, and if the dessert station is busy, the grill keeps going.

⚙️ **Microservices** are small programs that each do **one job**, working together. If one has a problem, the others keep running.

🌍 **Our stations:**

| Service | Its one job |
|---|---|
| `ingest-service` | The **shopper**: goes to USGS, NASA and Open-Meteo every few minutes to fetch fresh events |
| `event-service` | The **librarian**: stores every event and answers "what happened near X?" |
| `places-service` | Keeps **your saved places** |
| `alert-service` | The **watchman**: "Is this new event near anyone's place? Tell them!" |
| `agent-service` | The **analyst**: asks the AI to investigate and write briefings |
| `auth-service` | The **ID desk**: sign-up, log-in, who's who |
| `gateway` | The **reception desk**: see below |

### 🛎️ API gateway: the reception desk

🧠 In a hotel, you don't wander into rooms. You go to **reception**: they check your ID, then send you to the right place.

⚙️ The **gateway** is the single front door. Every request from the browser goes through it. It checks you're logged in, stops anyone sending too many requests (**rate limiting**), and forwards the request to the right service.

### 🟢 Node.js + Express + TypeScript: the language the kitchen speaks

- **Node.js** lets us run JavaScript on a server (not only in a browser). It's the **N** in MERN.
- **Express** is a small toolkit for building APIs with Node. It's the **E** in MERN.
- **TypeScript** is JavaScript with **types**: labels like "this is a number", "this is text". They catch mistakes *before* the code runs, like a spell-checker for code.

### 🗄️ MongoDB: the filing cabinet

🧠 A filing cabinet keeps records **permanently and organized**, so you can find them later.

⚙️ **MongoDB** is a **database** that stores data as flexible "documents" (they look like labelled notes: `{ "title": "M5.4 Japan", "magnitude": 5.4 }`). It's the **M** in MERN. It's especially good with **locations**: it can instantly answer "which earthquakes are within 300 km of Tokyo?" using a special **geo index**.

🌍 **In Earth Pulse:** every event, place, alert and AI briefing is stored in MongoDB.

### 📝 Redis: the whiteboard next to the kitchen

🧠 The filing cabinet is reliable but slow to open. Next to the stove there's a **whiteboard** for things you need *right now*: today's orders, a tally of how many burgers sold, a note saying "Sam is using the oven".

⚙️ **Redis** stores data **in memory**, which makes it super fast. It's perfect for short-lived, quick things:
- **Caches:** temporary copies of slow answers.
- **Counters:** "this user made 20 requests this minute" (rate limits).
- **Leaderboards:** the biggest quakes today, kept in order automatically.
- **Geo search:** "which saved places are near this quake?" in a millisecond.
- **Locks:** "I'm the one fetching USGS right now, others wait".
- **Pub/Sub:** shouting news on a channel so others hear it instantly.

Many Redis entries have a **TTL** ("time to live"): they rub themselves off the whiteboard after a while.

### 📮 Kafka: the post office with conveyor belts

🧠 Picture a post office with **labelled conveyor belts**. One belt is "new earthquakes", another is "place changes". Senders drop parcels on a belt. Different departments each read every parcel from that belt, at their own pace. If a department goes on lunch break, the parcels wait for it; nothing is lost.

⚙️ **Kafka** passes **messages** between services reliably and in order:
- A **topic** is one belt, e.g. `geo.events.raw`.
- A **producer** puts messages on a belt; a **consumer** reads them.
- A **consumer group** is a department. Each department gets its own copy of every message.
- Kafka **keeps** messages for a while, so a service that was down can catch up.

🌍 **Why we need it:** when a quake arrives, *several* services care about it. The librarian stores it, and the watchman checks it against places. Instead of the shopper calling each one directly (and failing if one is down), it drops the quake on the belt **once**, and everyone who cares picks it up.

**A special belt, the "compacted" topic:** `places.changes` keeps only **the latest version of each place**, like a contacts book that keeps everyone's current address. A service can read the whole book at any time to rebuild its own list of places.

### 📞 WebSockets (Socket.IO): a phone call instead of letters

🧠 Normal web requests are like **letters**: you send one and get one reply. To know if something new happened, you'd have to keep writing ("anything new? anything new?").

⚙️ A **WebSocket** is like a **phone call that stays open**. The server can say "new earthquake!" the moment it happens. **Socket.IO** is the library we use for it.

🌍 This is why dots appear on the globe **without refreshing the page**.

### 🖼️ React: the shop window

⚙️ **React** builds the website out of reusable pieces called **components**: a button, a place card, the whole globe. When data changes, React updates only the parts of the screen that need it. It's the **R** in MERN.

We also use **Vite** (a fast tool for running and building the React app), **Tailwind** (quick styling) and **react-globe.gl** (a 3D globe built on **three.js**, a 3D graphics library).

### 🤖 The AI agent: a research assistant with tools

🧠 Imagine an assistant who, when you ask "is this quake serious?", doesn't guess. They **look things up**: the quake details, the area's history, the weather. Then they write you a summary.

⚙️ An **AI agent** is an AI model that can **decide to use tools**. Ours is a **free model running on your own computer** (through a program called Ollama), so the AI costs nothing to use. We give it tools like `historical_quakes` and `get_weather`. It asks us to run them, reads the results, and keeps going until the briefing is written. A **rubric** (a checklist of what a good briefing needs) is used to check its work. We build this agent **ourselves** with **LangChain** (the building blocks: the Claude model, tools, prompts) and **LangGraph** (the flowchart that runs those blocks step by step, saves progress, and pauses for your approval). In the chat, a small free **Hugging Face** model running on our own machine helps find related past events by meaning.

🌍 **Safety:** some actions need **your approval**. The agent can *suggest* "watch this new area?", but nothing happens until you click Approve. AI costs money, so it's **off by default**, and it's limited to one briefing per place per 30 minutes.

### 📦 Docker: lunchboxes for programs

🧠 Instead of installing MongoDB, Redis and Kafka on your computer (with all their fiddly settings), we use **sealed lunchboxes** that already contain each program, ready to eat.

⚙️ **Docker** runs programs inside **containers**. **Docker Compose** starts several containers with one command. On your machine, our MongoDB runs on port **27018** and Redis on **6380**, so they don't clash with the ones you already have installed (27017 / 6379).

> A **port** is a numbered door on your computer that a program listens on. Two programs can't use the same door.

---

## 4. Follow one earthquake through the system 🌋→📱

Let's say a magnitude 5.4 quake hits near Tokyo at 10:00:00.

```
 USGS website
     │ ① every 60 s the shopper asks "anything new?"
     ▼
 ingest-service ── ② cleans the data into our standard shape (a "GeoEvent")
     │ ③ drops it on the conveyor belt
     ▼
 Kafka topic: geo.events.raw
     ├──────────────────────────────┐
     ▼ ④                            ▼ ⑤
 event-service                  alert-service
 stores it in MongoDB,          asks Redis "which saved places
 adds it to today's             are near this?" → finds "Family: Tokyo"
 leaderboard in Redis,              │ ⑥ creates an alert, saves it
 shouts "new event!"                 │    shouts "alert for user 42!"
     │                               │ ⑦ drops it on belt alerts.created
     ▼                               ▼
 gateway ── ⑧ pushes both over the open WebSocket ──► your browser
                                                     dot + ripple on the globe,
                                                     pop-up "M5.4 quake 120 km NE of Tokyo"
 agent-service ◄── reads alerts.created
     │ ⑨ starts the AI agent: it checks history, weather, nearby events
     ▼
 Briefing saved → you're notified → you read it in the Briefings page
```

From the quake to your screen: **about a minute**, mostly waiting for the next USGS check.

---

## 5. How we'll build it (one feature at a time)

We don't build everything at once. We build **14 small features**, and each one works on its own before we move on. Every feature goes through **Build → Test → Teach**:

1. **Build** the feature.
2. **Test** it: automatic tests, plus trying it for real together.
3. **Teach** it: a lesson like this one, so you understand what we made.

| # | Feature | In plain words |
|---|---|---|
| F0 | Foundation | Set up the workshop: folders, Docker boxes, shared tools |
| F1 | Auth + gateway + app shell | Sign up / log in, the front door, the website's frame |
| F2 | Live earthquake pipeline | Real quakes flow in, get stored, and can be asked for |
| F3 | 3D Live Earth | The spinning globe with live quakes |
| F4 | Replay tool | Replay famous past earthquakes for demos |
| F5 | NASA natural events | Wildfires, storms, volcanoes on the globe |
| F6 | My Places | Save your places with circles |
| F7 | Alerts | Get told when something happens near your places |
| F8 | Weather and air quality | Weather context, plus alerts for extreme weather |
| F9 | AI briefings | The AI analyst writes reports |
| F10 | Approvals | The AI asks before acting |
| F11 | Chat | Ask the AI anything |
| F12 | Stats and timeline | Charts and replaying the last 24 hours |
| F13 | Polish | Package everything to run anywhere |

Progress lives in [ROADMAP.md](../../ROADMAP.md). The full details are in [PROMPT.md](../../PROMPT.md).

---

## 6. What you need on your computer

| Tool | What it is | Check it |
|---|---|---|
| Node.js 26 | Runs our JavaScript/TypeScript | `node -v` |
| npm | Installs code libraries ("packages") | `npm -v` |
| Docker Desktop | Runs the lunchboxes (Mongo, Redis, Kafka) | `docker info` (Docker Desktop must be **open and running**) |
| Git | Saves versions of our code | `git --version` |

---

## 7. Check yourself

1. What's the difference between the frontend and the backend?
2. Why do we use Kafka instead of having the shopper call every service directly?
3. Redis and MongoDB both store data. When would you use each?
4. Why does a new earthquake appear on the globe without refreshing the page?
5. Why can't the AI agent add a new watched place on its own?

<details>
<summary>Answers</summary>

1. The frontend is what you see and click in the browser. The backend is the programs on a server that fetch, store and serve data.
2. Several services need each event. With Kafka the event is dropped on the belt once and each service reads it at its own pace. If one service is down, the messages wait for it instead of being lost.
3. Redis for fast, short-lived things (caches, counters, leaderboards, geo search, live messages). MongoDB for permanent, organized records (events, places, alerts, briefings).
4. Because the browser keeps an open WebSocket "phone line" to the gateway, the server can push the new event the moment it's stored.
5. It's a safety rule ("human in the loop"). Actions that change things need your approval, so the AI can only suggest.

</details>

---

## 8. Words to know

[API](../GLOSSARY.md#a) · [API gateway](../GLOSSARY.md#a) · [Backend / Frontend](../GLOSSARY.md#b) · [Microservice](../GLOSSARY.md#m) · [MongoDB](../GLOSSARY.md#m) · [Redis](../GLOSSARY.md#r) · [Kafka](../GLOSSARY.md#k) · [Topic](../GLOSSARY.md#t) · [Consumer group](../GLOSSARY.md#c) · [Compacted topic](../GLOSSARY.md#c) · [WebSocket](../GLOSSARY.md#s) · [React](../GLOSSARY.md#r) · [AI agent](../GLOSSARY.md#a) · [Docker](../GLOSSARY.md#d) · [Port](../GLOSSARY.md#p) · [TTL](../GLOSSARY.md#t)

**Next lesson:** F0, Foundation (written after we build F0).
