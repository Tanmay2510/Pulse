# Learn Earth Pulse 📚

These lessons teach the project **as we build it**, one feature at a time. They assume **no prior knowledge**: every technical word is explained the first time, or linked to the [glossary](../GLOSSARY.md).

**Start here:** [00: The big picture](00-big-picture.md), what we're building and what every piece of tech does, in plain words.

## Lessons

A lesson is written **after** its feature is built and tested.

| # | Lesson | Status |
|---|---|---|
| 00 | [The big picture](00-big-picture.md) | ✅ ready |
| F0 | [Foundation: monorepo, Docker, Kafka/Redis/Mongo first look](F0-foundation.md) | ✅ ready |
| F1 | [Auth, gateway and the app shell](F1-auth-gateway-shell.md) | ✅ ready |
| F2 | [The live earthquake pipeline](F2-earthquake-pipeline.md) | ✅ ready |
| F3 | [The 3D Live Earth](F3-live-earth.md) | ✅ ready |
| F4 | [Replaying history](F4-replayer.md) | ✅ ready |
| F5 | [NASA natural events](F5-natural-events.md) | ✅ ready |
| F6 | [My Places](F6-my-places.md) | ✅ ready |
| F7 | [Alerts and notifications](F7-alerts.md) | ✅ ready |
| F8 | [Weather and air quality](F8-weather.md) | ✅ ready |
| F9 | [AI risk briefings](F9-ai-briefings.md) | ✅ ready |
| F10 | [Human-in-the-loop approvals](F10-approvals.md) | ✅ ready |
| F11 | [Chatting with the agent (RAG)](F11-chat-rag.md) | ✅ ready |
| F12 | [Stats and the timeline](F12-stats-timeline.md) | ✅ ready |
| F13 | [Production polish](F13-production.md) | ✅ ready |

When a lesson is written, its row links to `F<n>-<short-name>.md` and the status becomes ✅.

---

## Lesson template

Every lesson file follows this shape. Keep it friendly, short and concrete.

```markdown
# F<n>: <Feature name>

> **In one sentence:** what this feature does for the user.
> **Time to read:** ~10 min · **New words:** word, word, word (→ glossary)

## 1. What we built and why
The user-visible result, plus why the app needs it. 3–6 sentences.

## 2. The ideas behind it (analogy first)
For each new concept:
- 🧠 **Analogy:** everyday comparison.
- ⚙️ **The real thing:** what it actually is, in plain words.
- 🌍 **In Earth Pulse:** exactly where and how we use it.

## 3. How the data flows
A small diagram (text arrows), then a numbered walk-through:
USGS → ingest-service → Kafka topic → event-service → MongoDB → browser

## 4. The files we touched
| File | What it does (one line) |
(links to the real files, most important first, with 1–2 tiny code excerpts explained line by line)

## 5. Try it yourself
Numbered steps with exact PowerShell commands and what you should see,
e.g. open Kafka UI → topic → messages.

## 6. What can go wrong (and how you'd notice)
2–3 realistic failures, their symptoms, and the fix.

## 7. Check yourself
3–5 questions.
<details><summary>Answers</summary>
…
</details>

## 8. Words to know
Links to the glossary entries used in this lesson.
```

**Teaching style rules** (also in [CLAUDE.md](../../CLAUDE.md)):
- Assume zero prior knowledge.
- Analogy first, then the real thing.
- Point at real files and screens.
- Explain *why*, not just *what*.
- Short sections. No unexplained jargon.
