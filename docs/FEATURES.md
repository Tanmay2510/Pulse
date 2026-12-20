# 📸 Earth Pulse, page by page

A short tour of every screen: what you see, what you can do, and what's happening behind it.
All screenshots are from the real app running on live data (December 2026). The account and places in them are a throwaway demo account.

**Contents:**
[Log in and sign up](#1-log-in-and-sign-up) ·
[Live Earth](#2-live-earth-the-3d-globe) ·
[Event details](#3-event-details) ·
[24-hour replay](#4-24-hour-replay) ·
[Notifications](#5-alerts-and-notifications) ·
[My Places](#6-my-places) ·
[Briefings](#7-ai-briefings) ·
[Approvals](#8-human-approval-the-ai-asks-first) ·
[Ask Earth Pulse](#9-ask-earth-pulse-chat) ·
[Stats](#10-stats) ·
[On a phone](#11-on-a-phone) ·
[Light theme](#12-light-and-dark-theme) ·
[Replaying a famous quake](#13-replaying-a-famous-quake) ·
[Behind the scenes: Kafka](#14-behind-the-scenes-kafka-ui)

---

## 1. Log in and sign up

| Log in | Create an account |
|---|---|
| ![Log in page](screenshots/login.jpg) | ![Sign-up page](screenshots/register.jpg) |

**What it's for:** an account lets you save your own places and get alerts about them. Live Earth and Stats work without an account.

**What you can do:**
- Sign up with a name, email and password (at least 8 characters). Mistakes show next to the field as you type.
- Show or hide the password with the eye button.
- Switch between dark and light theme (top right).

**Behind the scenes:** `auth-service` stores the password as a bcrypt hash, never as plain text. It gives the browser a short-lived *access token* (JWT) and a *refresh token* that renews it quietly. The `gateway` checks the token on every request and limits how often someone can try to log in.

---

## 2. Live Earth (the 3D globe)

![Live Earth: the globe with the day's earthquakes, wildfires and storms](screenshots/live-earth.jpg)

**What it's for:** the home page. It shows what the planet is doing right now.

**What you can see:**
- **The globe**, with real day and night lighting. Earthquakes show as bars (taller and redder means stronger). Wildfires 🔥, storms 🌀 (with their paths), volcanoes 🌋 and icebergs ❄️ come from NASA. Your saved places show as green pins.
- **The "Latest" ticker** along the top: the newest quakes, sliding in as they happen.
- **The event list** on the right, newest first, with how many quakes and natural events are shown.
- **The green "Live" badge**, which means the browser is connected and updates arrive by themselves without reloading.

**What you can do:**
- Drag to spin the globe and scroll to zoom.
- **Search** for a place (e.g. "Japan") to fly there.
- **Filter** by kind (earthquakes, wildfires, storms…), time window (**1 h / 24 h / 7 d**) and minimum quake size (the slider).
- Click any dot or list row to open its details.

**Behind the scenes:** `ingest-service` checks USGS every minute and NASA EONET every 10 minutes. New events travel through **Kafka** to `event-service`, which saves them in **MongoDB** and **Redis**. The `gateway` then pushes them to every open browser over **Socket.IO** (a live connection).

---

## 3. Event details

![Details of an M5.8 earthquake in Turkey, with the globe zoomed to it](screenshots/event-detail.jpg)

**What it's for:** everything known about one event, in one place.

**What you can see:** magnitude, depth, when and where it happened, the USGS impact alert colour, how many people reported feeling it, and whether a seismologist has reviewed it. The globe flies to the spot and rings it.

**What you can do:**
- **Watch this area**: save it as a place with one click.
- **USGS page**: open the official source.
- **Share the link**: the address (`/?event=usgs:…`) opens this same event for anyone.

---

## 4. 24-hour replay

![The replay bar paused halfway through the day, with 107 quakes shown so far](screenshots/timeline.jpg)

**What it's for:** watching the whole last day unfold in about 20 seconds.

**What you can do:**
- Press **"Replay the last 24 h"** under the globe.
- Play or pause, drag the slider to any moment, or use the arrow keys.
- The globe and list show only what had happened *by that moment*. The label shows the time, e.g. "−9 h 41 min · 107 quakes".
- Press ✕ to go back to live.

**Behind the scenes:** this is pure browser work. The events are already loaded, so the replay just hides those that hadn't happened yet. It's drawn about 30 times a second with `requestAnimationFrame`.

---

## 5. Alerts and notifications

![The bell menu listing four alerts near the demo user's places](screenshots/notifications.jpg)

**What it's for:** telling you when something happens near a place you care about.

**What you can see:**
- The 🔔 bell with a red count of unread alerts.
- Each alert in plain words, e.g. "M4.8 quake 289 km S of Tokyo home".
- A pop-up message (toast) and an arc on the globe when a new alert arrives live.

**What you can do:** open the bell, click an alert to see the event, or **Mark all read**.

**Behind the scenes:** `alert-service` reads every new event from Kafka and checks it against everyone's places: distance, quake size and the kinds of event each place watches. Each event alerts a person at most once, even if it's updated later (*idempotency*). It also raises alerts for extreme weather and bad air.

---

## 6. My Places

| Your places | Adding a place |
|---|---|
| ![My Places with Tokyo's recent alerts open and its watch circle on the globe](screenshots/places.jpg) | ![The Add a place form](screenshots/add-place.jpg) |

**What it's for:** the places you want Earth Pulse to watch for you: home, family, a trip. You can save up to 20.

**What you can see on each card:**
- The label (Home / Family / Trip), the watch radius and the smallest quake you care about.
- **Live weather and air quality** (temperature, wind gusts, AQI), with 48-hour charts once enough readings have built up.
- **Recent alerts** for that place, and a red badge such as "2 alerts in 24 h".
- The globe on the right shows the place's **watch circle**.

**What you can do:**
- **Add place:** search a city or **pick it on the globe**, then name it and choose a label, radius (10–1000 km), smallest quake (M 2.5–8.0) and which hazards to watch.
- **Show** it on the globe, **Edit** it, or **Remove** it (with Undo).

**Behind the scenes:** `places-service` saves the place and announces the change on Kafka, so the alert and weather services learn about it straight away. The page updates before the server answers (an *optimistic update*) so it feels instant.

---

## 7. AI briefings

| While the AI works | The finished briefing |
|---|---|
| ![Two briefings: one queued, one being written, with live progress](screenshots/briefing-writing.jpg) | ![A finished briefing: what happened, how close, how unusual, weather, what to do](screenshots/briefing-report.jpg) |

**What it's for:** when something serious happens near one of your places, an **AI analyst running on your own computer** writes a short, sourced report. It covers what happened, how far away it was, whether it's unusual for that area, what the weather means, and sensible next steps.

**What you can see:**
- **Live progress** while the AI works: "Reading the alerts…", "Checking quake history…", "Writing the briefing…". It takes a few minutes on a normal laptop.
- The finished report, in five parts: **What happened**, **How close it is**, **How unusual this is here** (30 years of quake history), **Weather and air right now**, and **What you can do**.
- A severity tag (e.g. *Extreme*) and a *New* tag until you've read it.

**What you can do:** open or hide a briefing, and filter by place, severity, or unread only.

> These screenshots come from a replay of the 2024 Noto Peninsula earthquake (see section 13). The AI is **off by default**; alerts still work without it. To turn it on, install [Ollama](https://ollama.com), run `ollama pull qwen2.5:3b`, and set `AGENT_ENABLED=true` in `.env`.

**Behind the scenes:** `agent-service` runs our own **LangGraph** agent on a free local model (**Ollama**, qwen2.5 3B). Its tools look up quake history, weather and nearby events. No paid AI service and no API keys are used.

---

## 8. Human approval: the AI asks first

| The AI asks | After you approve |
|---|---|
| ![The analyst asks before adding a watched place, with Approve and Deny buttons](screenshots/approval-card.jpg) | ![The approved place is added and the analyst finishes its answer](screenshots/approval-approved.jpg) |

**What it's for:** the AI is allowed to *suggest* changes, such as watching a new area, but it can never change your account on its own.

**What you can see:** a card saying exactly what the AI wants to do: the name, the size of the circle and where it is, with **Approve** and **Deny** buttons. Nothing changes until you choose.

**What you can do:** approve it (the place is added to My Places and a pop-up confirms it) or deny it. Either way, the AI carries on and finishes its answer. The same card appears in briefings and in chat.

**Behind the scenes:** this is called *human-in-the-loop*. The LangGraph agent stops at an `interrupt()` and saves its state in MongoDB. Your click resumes it from that exact point, even if the server restarted in between.

---

## 9. Ask Earth Pulse (chat)

| Starting a chat | An answer |
|---|---|
| ![The empty Ask page with suggested questions](screenshots/ask-empty.jpg) | ![A chat answer about quakes near Japan, with links that fly the globe](screenshots/ask.jpg) |

**What it's for:** asking questions in plain words, like "Why so many quakes near Japan today?" or "Have we seen anything like this before?"

**What you can see:**
- The answer **streams in word by word**.
- **"On the map" links** under the answer: click one and the globe flies to that event.
- Earlier chats in the list on the left. They're saved, so a page refresh keeps them.

**What you can do:** tap a **suggested question** or type your own, start a **New chat**, ask follow-up questions (it remembers the conversation), or delete old chats.

**Behind the scenes:** before answering, the agent searches past events and briefings **by meaning, not just by matching words** (*RAG*). It uses a small **Hugging Face** model (`all-MiniLM-L6-v2`) that runs locally, so "big tremor" can find "M7.1 earthquake". This page also needs the AI switched on.

---

## 10. Stats

![Stats: number cards, events by kind, quakes per hour and the day's biggest quakes](screenshots/stats.jpg)

**What it's for:** the planet's day in numbers. No account is needed.

**What you can see:**
- **Number cards:** quakes in the last 24 h (and 7 days), the biggest one today, open natural events, and how many **data sources are healthy**.
- **Events by kind:** switch between 24 h and 7 days. **Click a bar** to open the globe filtered to just that kind.
- **Quakes per hour** for the last 24 hours, in your time zone.
- **Biggest quakes, last 24 hours:** a top-10 list. Click one to see it on the globe.

**Behind the scenes:** `event-service` counts everything in one MongoDB *aggregation* and keeps the result in Redis for 60 seconds, so the page stays fast however many people open it. Source health shows "Failing" a couple of seconds after a feed stops answering.

---

## 11. On a phone

| Live Earth | My Places | Stats |
|---|---|---|
| <img src="screenshots/phone.jpg" alt="Live Earth on a 375 px wide phone, with the bottom sheet and tab bar" width="240"> | <img src="screenshots/phone-places.jpg" alt="My Places on a phone, with the globe above the place cards" width="240"> | <img src="screenshots/phone-stats.jpg" alt="Stats on a phone, with the number cards in two columns" width="240"> |

Every page works on a **375 px** phone screen, a tablet and a desktop, with no sideways scrolling.

- The side menu becomes a **tab bar** at the bottom (Earth · Places · Briefings · Ask · Stats).
- The event list becomes a **bottom sheet** you drag up.
- Buttons are big enough to tap with a thumb.
- Everything also works with a **keyboard** and **screen readers**. Every page passed an automatic accessibility check (axe-core) with zero issues.
- Animations calm down if your device asks for *reduced motion*.

---

## 12. Light and dark theme

![The Stats page in the light theme](screenshots/light-theme.jpg)

Every page comes in a **dark** and a **light** theme. Switch with the ☀️ / 🌙 button at the top right. It starts in dark mode and remembers your choice next time.

---

## 13. Replaying a famous quake

![The globe zoomed to Japan with replayed Noto Peninsula quakes marked REPLAY in the list](screenshots/replay-noto.jpg)

**What it's for:** demos and testing. Real big quakes are rare (luckily), so one command replays a famous sequence through the whole system as if it were happening now:

```powershell
npm run replay -- --scenario noto-2024
```

**What you can see:** the 75 quakes of the 2024 Noto Peninsula sequence arrive live on the globe, sped up. Each one has a violet **REPLAY** tag. Alerts, briefings and approvals then react to them exactly as they would to real quakes. Replays are kept out of the Stats page and delete themselves after 24 hours.

---

## 14. Behind the scenes: Kafka UI

![Kafka UI listing the project's topics and how many messages each holds](screenshots/kafka-ui.jpg)

This isn't part of the website. It's the developer view of the system's "post office". **Kafka UI** (http://localhost:8080) shows every **topic**, the conveyor belt each kind of message travels on:

- `geo.events.raw`: every new or updated event from USGS and NASA (3,834 messages here).
- `alerts.created`: alerts for people's places.
- `briefings.ready`: finished AI briefings, which the chat uses as its memory.
- `places.changes`: places being added, edited or removed.
- `weather.readings`: weather and air quality for each place.
- Each topic has a matching `.dlq` (*dead-letter queue*), where a message goes after failing 3 times so it can't block the others. `npm run dlq` shows them.

---

## Want to run it yourself?

See the [README](../README.md#run-everything-in-docker-one-command) for the one-command Docker setup. For how each part was built and why, read the beginner lessons in [docs/learn](learn/README.md).
