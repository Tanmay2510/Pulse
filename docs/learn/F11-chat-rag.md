# F11: Ask Earth Pulse (chat + search by meaning)

> **In one sentence:** you can now chat with the AI analyst about any place or event; it looks things up with live tools, remembers earlier briefings and big events **by meaning**, writes its answer word by word, and its links fly the globe there.
> **Time to read:** ~15 min · **New words:** thread, ReAct, embedding, vector, cosine similarity, RAG, knowledge base, streaming tokens, app link (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

Briefings (F9) are written *for* you when something happens. Sometimes you want to **ask**: *"Why so many quakes near Japan today?"*, *"Have we seen anything like this before?"*. F11 adds the **Ask** page:

- a list of your chats and a chat thread
- answers that **appear as they're written** (a local model takes 1–3 minutes, so watching it type helps a lot)
- **memory**: follow-up questions ("and near Osaka?") are understood, even after a refresh or a restart
- **search by meaning**: it finds the 2024 Noto quake when you ask "anything like this before?", although those words never appear in it
- **links into the app**: click a quake in an answer and Live Earth opens and flies there

Everything is still free and runs on your laptop: Qwen 2.5 3B through Ollama, plus a tiny (~23 MB) Hugging Face model for meanings.

## 2. The ideas behind it (analogy first)

### Thread = the chat's memory

- 🧠 **Analogy:** a notebook per conversation. Every question and answer is written down, so you can pick up where you left off.
- ⚙️ **The real thing:** each chat is a LangGraph **thread** (`chat-<id>`). The checkpointer (F9) saves every message, so the next question is sent *with* the earlier ones.
- 🌍 **In Earth Pulse:** a small model can't read a whole long chat, so we send it the **last 4 questions** and their answers ([chat-graph.ts](../../services/agent-service/src/agent/chat-graph.ts), `recentHistory`).

### ReAct: think, act, look, repeat

- 🧠 **Analogy:** a detective. Think ("I need the recent quakes"), act (look them up), read the clue, think again, and finally explain.
- ⚙️ **The real thing:** the model either answers, or asks for tools; we run them and give back the results; it decides again. Max 5 rounds per question, then it must answer with what it has.

### Embeddings: meaning as numbers

- 🧠 **Analogy:** a giant map of ideas. Every sentence gets a spot on the map. "Big tremor on the Japanese coast" and "M 7.5 Noto Peninsula, Japan Earthquake" land close together; "Yuma wildfire" lands far away.
- ⚙️ **The real thing:** a model turns text into a **vector** (here 384 numbers). Similar meaning → vectors pointing the same way. **Cosine similarity** measures that: 1 = same meaning, 0 = unrelated.
- 🌍 **In Earth Pulse:** `Xenova/all-MiniLM-L6-v2` runs on your computer with transformers.js. A real test from today:

| Text | Similarity to "big tremor on the Japanese coast" |
|---|---|
| M 7.5 - Noto Peninsula, Japan Earthquake | **0.51** |
| M 6.1 - near Valparaíso, Chile | 0.40 |
| Tropical Cyclone Yani | 0.35 |
| Yuma Fire | 0.22 (below our 0.3 cut-off: ignored) |

### RAG: an open-book exam

- 🧠 **Analogy:** before answering, a good student looks in their notes, then writes the answer *using* them.
- ⚙️ **The real thing:** **R**etrieve (search the knowledge base by meaning) → **A**ugment (put what was found into the prompt) → **G**enerate (the model answers).
- 🌍 **In Earth Pulse:** the knowledge base is `ep_agent.embeddings`: every quake of M5+, every NASA event, and your finished briefings (only *yours*; weather extremes are never included, because they reveal where your places are). We retrieve **twice**:
  - the `recall` step always searches with your question first (so a small model can't forget to);
  - the model can also call `search_knowledge` itself. In our test it did, for "anything like this before?".

### Streaming tokens

- 🧠 **Analogy:** watching someone type in a messenger app instead of waiting for the whole letter.
- ⚙️ **The real thing:** LangGraph's `streamMode: "messages"` hands us the model's words as they're generated. agent-service sends "the text so far" to your browser every ~150 ms as `chat:message`.

### App links

- 🧠 **Analogy:** "page 42" in a book's index: a pointer *inside* the book, not to another book.
- ⚙️ **The real thing:** our own link types: `event://usgs:…`, `geo://37.5,137.3`, `place://<id>`, `briefing://<id>`. Tool results are written with these links, so the model can copy real ids. And code adds an **"On the map:"** line from what the tools really returned, in case the model forgets.

## 3. How the data flows

```
            (always running, when the AI is on)
geo.events.raw ─┐
briefings.ready ┴─► agent-knowledge consumer ─► MiniLM: text → 384 numbers ─► ep_agent.embeddings

You type a question ─► POST /api/chats/:id/messages (202 straight away)
                         │
                         ▼   chat graph, on thread chat-<id>
   recall (search by meaning) → agent (model) ⇄ tools (search_events, search_knowledge, …)
                         │                   └─► approval (F10, if it wants to add a place)
                         ▼
   words as they're written ─► Redis live:user:{id} ─► gateway ─► Socket.IO ─► your browser
   final answer + "On the map" links ─► saved in ep_agent.chats
```

1. In the background, notable events and finished briefings become embeddings (each only once, by id).
2. Your question is saved and the request returns at once (202). The answer is worked out in the background.
3. `recall` searches memory with your words. `agent` gets the system prompt, what recall found, and the recent conversation.
4. The model calls tools as needed; each step shows as a progress line ("Checking quake history…").
5. Its words stream to your screen. When it's done, code adds the "On the map" links and the answer is saved.
6. Click a link → Live Earth with `?event=…`, `?at=lat,lon` or `?place=…` → the globe flies there.

## 4. The files we touched

| File | What it does |
|---|---|
| [rag/embeddings.ts](../../services/agent-service/src/rag/embeddings.ts) | The Hugging Face model (as a LangChain `Embeddings`), cosine similarity, ranking |
| [rag/knowledge.ts](../../services/agent-service/src/rag/knowledge.ts) | What gets remembered (and what never does), the stored texts, search |
| [agent/chat-graph.ts](../../services/agent-service/src/agent/chat-graph.ts) | The chat graph: `recall → agent ⇄ tools / approval` |
| [chat-runner.ts](../../services/agent-service/src/chat-runner.ts) | Runs a question: streaming, saving, approvals in chat, resuming after a restart |
| [agent/links.ts](../../services/agent-service/src/agent/links.ts) | Finds app links; builds the "On the map" line |
| [chats.ts](../../services/agent-service/src/chats.ts) | The `chats` collection |
| [AskPage.tsx](../../apps/web/src/pages/AskPage.tsx) | The Ask page |
| [chat/links.ts](../../apps/web/src/chat/links.ts) | Reads app links safely and decides where each one goes |
| [chat/api.ts](../../apps/web/src/chat/api.ts) | Loading and sending, and the live streaming updates |

Cosine similarity, from [embeddings.ts](../../services/agent-service/src/rag/embeddings.ts):

```ts
dot += a[i] * b[i];  aa += a[i] * a[i];  bb += b[i] * b[i];
return dot / (Math.sqrt(aa) * Math.sqrt(bb));
```

Multiply the two lists number by number and add up (`dot`), then divide by both lengths. What's left is only "how much they point the same way".

Why our own embeddings class? LangChain's ready-made `HuggingFaceTransformersEmbeddings` lives in `@langchain/community`, which *requires* the OpenAI and IBM SDKs. We promised free models only, so we wrote the same thing in ~40 lines on LangChain's `Embeddings` base.

## 5. Try it yourself

1. Turn the AI on (`AGENT_ENABLED=true` in `.env`), make sure Ollama runs, and start everything:
   ```powershell
   npm run dev
   ```
2. See the knowledge base fill up (the first start reads the past week of events):
   ```powershell
   docker exec ep-mongo mongosh ep_agent --quiet --eval "db.embeddings.countDocuments()"
   ```
3. Open **Ask Earth Pulse**, click *"Why so many quakes near Japan today?"* and watch the steps and the words appear. Click a link in **On the map**.
4. In the same chat, ask *"Have we seen anything like this before?"*. Notice it understands "this" (memory) and finds older quakes by meaning.
5. Reload the page: the conversation is still there. Try it while it's answering, too.
6. Look at one embedding's first numbers:
   ```powershell
   docker exec ep-mongo mongosh ep_agent --quiet --eval "db.embeddings.findOne({}, {title: 1, v: {`$slice: ['`$vector', 5]}})"
   ```

## 6. What can go wrong (and how you'd notice)

- **The answer is vague or misses the point.** A 3B model is small. In our test it answered the Japan question with 30-year history instead of today's Noto swarm, although its tool had found the swarm (the "On the map" links show it). The links and the tool steps let you check what it really looked at.
- **No memory hits.** Search keeps only matches scoring 0.3 or more. A very vague question ("hi") finds nothing, and the chat still works.
- **The model download fails** (offline the first time). `recall` quietly finds nothing and the chat still answers; the knowledge consumer retries later. Once downloaded, it works offline from `.cache/huggingface`.
- **"Still working on the last message" (409).** One question at a time per chat. And while a chat is answering, new briefings wait, because the laptop runs one AI model.

## 7. Check yourself

1. What's the difference between the chat's *thread* and the `chats` collection?
2. Why does "Have we seen anything like this before?" find the Noto quake with no shared words?
3. What are the three steps of RAG, and where does each happen in our chat?
4. Why are weather-extreme events never put in the knowledge base?
5. Why does the code add "On the map" links instead of trusting the model to write them?

<details><summary>Answers</summary>

1. The thread (LangGraph checkpoints) is the **agent's memory**, every step, used to continue the conversation. `chats` is a simple copy of the questions and answers, for the page to show quickly.
2. Both texts are turned into embeddings. Their vectors point in similar directions (both are about big quakes near Japan), so cosine similarity is high, whatever the exact words.
3. Retrieve: `recall` and the `search_knowledge` tool search `ep_agent.embeddings`. Augment: the hits go into the system prompt (or come back as a tool result). Generate: the model writes the answer.
4. They are private: a weather event exists *because* someone watches that place, so it would reveal where their places are to anyone asking.
5. A small model often drops or mangles links. Code builds them from what the tools actually returned, so every link has a real id and works.
</details>

## 8. Words to know

[Thread](../GLOSSARY.md#t) · [ReAct](../GLOSSARY.md#r) · [Embedding](../GLOSSARY.md#e) · [Vector](../GLOSSARY.md#v) · [Cosine similarity](../GLOSSARY.md#c) · [RAG](../GLOSSARY.md#r) · [Knowledge base](../GLOSSARY.md#k) · [Streaming tokens](../GLOSSARY.md#s) · [App link](../GLOSSARY.md#a) · [Hugging Face](../GLOSSARY.md#h)
