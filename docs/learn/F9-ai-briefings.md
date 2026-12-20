# F9: AI risk briefings

> **In one sentence:** when something serious happens near one of your places, our own AI agent, running for free on your computer, looks up the facts with tools and writes you a short, sourced risk briefing.
> **Time to read:** ~15 min · **New words:** AI agent, LLM, LangChain, LangGraph, tool call, prompt, rubric, checkpoint, token, hallucination, Ollama (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

An alert says *"M5.4 quake 20 km SW of Wajima"*. That's useful, but you'd want to know more. Is that unusual there? What's the weather doing? What should I do?

F9 adds an **AI analyst**, a new microservice (**agent-service**) that, for every moderate-or-worse alert:

1. reads the alert(s)
2. decides which facts it needs and **uses tools** to fetch them: the quake history from the USGS archive, the weather, air quality and other events nearby
3. **writes** a short briefing in sections: what happened, how close it is, how unusual this is here, weather, what you can do
4. **checks** its own work against a checklist (a rubric), and rewrites once if something's missing
5. hands it over: you get a notification, and the Briefings page shows it

It all runs on a **free model on your own computer** (Qwen 2.5 3B through Ollama). No account, no key, no bill. On this laptop a briefing takes about **9–10 minutes**, and the model writes about 5 words a second.

## 2. The ideas behind it (analogy first)

### What makes something an "agent"?

- 🧠 **Analogy:** a research assistant with a phone and a list of numbers to call. You give them a question. They decide whom to call, listen to the answers, maybe call someone else, then write you a summary.
- ⚙️ **The real thing:** an **LLM** (large language model: the AI that reads and writes text) that can **ask us to run tools**. The model never touches the internet itself. It writes "please call `historical_quakes` with lat 37.4, lon 136.9", *our code* runs it, and gives back the answer. That back-and-forth is the **agent loop**.

### LangChain: the building blocks

- 🧠 **Analogy:** a box of LEGO bricks: a "talk to a model" brick, a "tool" brick, a "prompt" brick.
- 🌍 **In Earth Pulse:**
  - `ChatOllama` talks to the local model ([model.ts](../../services/agent-service/src/agent/model.ts)).
  - `tool(...)` turns our functions into tools with a name, a description and an input shape checked by zod ([tools.ts](../../services/agent-service/src/agent/tools.ts)).

### LangGraph: the flowchart that uses the bricks

- 🧠 **Analogy:** the instruction booklet that says in which order to use the bricks, and when to go back a page.
- ⚙️ **The real thing:** a **graph** of **nodes** (steps) and **edges** (arrows). Some arrows depend on the situation ("did the model ask for a tool?"). Our briefing graph ([graph.ts](../../services/agent-service/src/agent/graph.ts)):

```
START → research ⇄ tools → gather → write → check ──pass──► END
                                       ▲          │
                                       └── fail ──┘ (one rewrite at most)
```

- **research:** the model reads the alerts and asks for tools (or says DONE)
- **tools:** we run the tools it asked for and keep the answers as **facts**
- **gather:** a safety net. Small models often forget a tool, so we fetch the essentials (history, weather, air) ourselves
- **write:** *code* writes "What happened" and "How close it is" from the alerts (always correct); the model writes the parts that need judgement: how unusual this is, what the weather means, what to do
- **check:** fixed rules + the model's own review against the rubric

### Checkpoints: surviving a crash

- 🧠 **Analogy:** a video game's save point after every level.
- ⚙️ **The real thing:** after every node, LangGraph saves the whole state (facts, draft, counters) in MongoDB (`checkpoints`). If agent-service is killed while writing, it restarts **at "write"**: the tools it already ran aren't run again. A test proves this.

### Code writes the facts, the AI explains them

Our first real run went wrong in a very typical way. The small model:
- led with an M5.8 instead of the M7.5 (it simply took the first alert in the list)
- contradicted itself ("200 km east" and "23 km east")
- invented a record ("the largest in 30 years")

The fix is a pattern used everywhere with small models: **let code do what code is good at.**
- **Code** works out the facts (biggest, nearest, how many, how far, the source links) and writes those parts of the briefing. They're always right.
- **The model** does what it's good at: reading the quake history and the weather, and explaining in plain words what they mean and what to do.

By the third run, the briefing led with the M7.5 at the right distance, interpreted the history, and gave sound advice (aftershocks, damage checks, tsunami high ground, the Japan Meteorological Agency).

### Checking an AI's work (and hallucinations)

Small models sometimes **hallucinate**: they state invented things with confidence. So we don't just trust the model:
- **The prompt** (its instructions) says: use only the facts given, never invent numbers.
- **Tools** supply the real numbers (e.g. "14 quakes of M5+ within 200 km since 1996").
- **The check** combines fixed rules the model can't fool (is the disclaimer there? the distance? the history numbers?) with a **fact-check** by the model: "list every claim in the briefing that the facts don't support". In the real run it caught an unsupported "largest ever" claim and flagged it on the report for you to double-check. A test shows a draft missing the disclaimer being sent back, even though the model's review wrongly said "pass".
- **The disclaimer is always added** if the model left it out: *"This is not an official warning…"*

### Keeping your laptop alive

A local model uses the whole laptop for a minute or more, so:
- **One at a time:** a worker runs briefings one by one. The Kafka handler only *queues* them, because a slow handler would make Kafka think the service had died.
- **Debounce:** one briefing per place per 30 minutes. A quake swarm (dozens of alerts) becomes **one** report.
- **A short wait** (60 s) before starting, so the swarm's alerts all land in it.
- **Limits:** a daily cap, a token budget (a **token** is about ¾ of a word) and a time limit.
- **Off by default:** with `AGENT_ENABLED=false`, nothing calls the model at all.

## 3. How the data flows

```
alert-service ──► Kafka alerts.created ──► agent-service (group agent-briefings)
                                              │ moderate+? debounce? daily cap?
                                              ▼
                                   briefing "queued" in MongoDB (ep_agent)
                                              │  worker, one at a time
                                              ▼
                  LangGraph: research ⇄ tools → gather → write → check
                   │  tools: USGS archive, Open-Meteo, event-service, places-service
                   │  model: Qwen 2.5 3B via Ollama (on this computer)
                   │  every step → checkpoint in MongoDB
                   │  every step → "Checking quake history…" ─► live:user:{id} ─► your browser
                   ▼
            Kafka briefings.ready ──► alert-service: links alerts, notification 🔔
```

## 4. The files we touched

| File | What it does |
|---|---|
| [`services/agent-service/src/agent/graph.ts`](../../services/agent-service/src/agent/graph.ts) | The LangGraph graph: state, nodes, routing, progress labels |
| [`services/agent-service/src/agent/tools.ts`](../../services/agent-service/src/agent/tools.ts) | The six tools the model may use |
| [`services/agent-service/src/agent/rubric.ts`](../../services/agent-service/src/agent/rubric.ts) | Rule check, the model's review, the guaranteed disclaimer |
| [`services/agent-service/src/agent/summaries.ts`](../../services/agent-service/src/agent/summaries.ts) | Shrinks tool answers for a small model |
| [`services/agent-service/src/agent/model.ts`](../../services/agent-service/src/agent/model.ts) | The free local model (`ChatOllama`) |
| [`services/agent-service/src/agent/scripted-model.ts`](../../services/agent-service/src/agent/scripted-model.ts) | A pretend model for tests (no AI needed) |
| [`services/agent-service/src/runner.ts`](../../services/agent-service/src/runner.ts) | The one-at-a-time worker: resume, progress, limits |
| [`services/agent-service/src/index.ts`](../../services/agent-service/src/index.ts) | Trigger (debounce, cap), REST routes, the checkpointer |
| [`services/agent-service/src/deps.ts`](../../services/agent-service/src/deps.ts) | The tools' real data sources, cached in Redis |
| [`apps/web/src/pages/BriefingsPage.tsx`](../../apps/web/src/pages/BriefingsPage.tsx) | The Briefings page: live progress, the report, filters |

How a node and an arrow look in code:

```ts
.addConditionalEdges("research", (state) => routeAfterResearch(state), ["tools", "gather"])
```

"After `research`, look at the state: if the model asked for tools (and we're under the cap), go to `tools`; otherwise go to `gather`."

## 5. Try it yourself

1. Check the free model is there:
   ```powershell
   ollama list
   ```
2. Ask it something directly, to feel its speed on your laptop:
   ```powershell
   ollama run qwen2.5:3b "In one sentence, what is an earthquake aftershock?"
   ```
3. Turn the analyst on: add this line to your `.env`, then restart `npm run dev`.
   ```
   AGENT_ENABLED=true
   ```
4. Make sure you have a place near Wajima (150 km, quakes M4.5+), open **Briefings**, and replay a famous quake:
   ```powershell
   npm run replay -- --scenario noto-2024 --speed 3000
   ```
   About a minute later the briefing starts. Watch the steps appear: *Checking quake history…*, *Writing the briefing…*. When it's ready, the bell rings.
5. See the saved checkpoints of the agent's state:
   ```powershell
   docker exec ep-mongo mongosh ep_agent --quiet --eval "db.checkpoints.countDocuments()"
   ```
6. When you're done, turn it off again (`AGENT_ENABLED=false`) and clean up the replay (`npm run replay -- --clear`).

## 6. What can go wrong (and how you'd notice)

- **Ollama isn't running.** The briefing fails with a connection error ("fetch failed") on the Briefings page. Start Ollama from the Start menu; the next briefing will work.
- **The model is slow or gets stuck.** A small model on an older laptop can take minutes. The time limit (20 min) stops a run and marks it failed, so the queue keeps moving.
- **The model writes something wrong.** It's a small AI. The rubric check and the disclaimer reduce the risk, but every briefing says it can make mistakes, and it always points you to official agencies.

## 7. Check yourself

1. What's the difference between LangChain and LangGraph in this project?
2. The model "uses a tool". Who actually fetches the data?
3. Why does the Kafka handler only *queue* a briefing instead of writing it?
4. agent-service crashes while writing. What happens when it restarts?
5. Why do we check the briefing with fixed rules as well as asking the model?

<details><summary>Answers</summary>

1. LangChain gives the building blocks (talking to the model, tools, prompts). LangGraph is the flowchart that decides the order (research → tools → write → check) and saves progress.
2. Our code. The model only asks ("call historical_quakes with these numbers"). agent-service runs the function and gives back the answer.
3. Writing takes minutes on a local model. If the handler took that long, Kafka would think the service had died and hand the message to someone else. Queuing is instant, and a separate worker does the slow part.
4. It finds the briefing still marked "running" and resumes its LangGraph thread from the last checkpoint, at the step that was interrupted, without re-running the tools.
5. A small model can wrongly say "looks good". Fixed rules (disclaimer, link, distance…) can't be fooled, and the model's review can still catch things rules can't, like invented numbers.
</details>

## 8. Words to know

[AI agent](../GLOSSARY.md#a) · [LLM](../GLOSSARY.md#l) · [LangChain](../GLOSSARY.md#l) · [LangGraph](../GLOSSARY.md#l) · [Graph: nodes and edges](../GLOSSARY.md#g) · [Tool / tool call](../GLOSSARY.md#t) · [Prompt](../GLOSSARY.md#p) · [Rubric](../GLOSSARY.md#r) · [Checkpointer](../GLOSSARY.md#c) · [Token](../GLOSSARY.md#t) · [Hallucination](../GLOSSARY.md#h) · [Ollama](../GLOSSARY.md#o) · [Job queue / worker](../GLOSSARY.md#j)
