# F10: Human-in-the-loop approvals

> **In one sentence:** the AI analyst may now *suggest* changing something (adding a watched place), but it pauses and waits until **you** click Approve or Deny, and nothing changes before that.
> **Time to read:** ~12 min · **New words:** human-in-the-loop, interrupt, resume (`Command`), idempotency key, partial index, safety net (→ [glossary](../GLOSSARY.md))

## 1. What we built and why

Until F9 the agent only **read** things: quake history, weather, other events. Reading is harmless, so it could do it on its own.

F10 gives it its first tool that **changes** something: `add_watched_place`. After a big quake, a circle around the epicentre is a sensible "aftershock zone" to watch. But adding places to *your* list is your decision, not the AI's. So:

1. the agent **suggests** it ("Add *Aftershocks: Noto Peninsula*, 100 km around 37.49° N, 137.27° E?"),
2. the briefing **pauses** and shows an **Approve / Deny** card (plus a toast and a bell notification),
3. **Approve** → the place is added within about 3 seconds and shows in My Places and on the globe. **Deny** → nothing changes.
4. Either way the agent is told your answer and **finishes the briefing**, which ends with a "Suggested action" section saying what you decided.

The paused briefing can wait for minutes or days, even across restarts, and uses **no computer power** while it waits.

## 2. The ideas behind it (analogy first)

### Human-in-the-loop

- 🧠 **Analogy:** a new cashier can scan items alone, but for a refund they call the manager. The manager says yes or no, and the cashier carries on.
- ⚙️ **The real thing:** an AI system where **risky actions need a person's OK**. Reading is "scanning items"; changing data, spending money or sending messages are "refunds".
- 🌍 **In Earth Pulse:** read-only tools run freely. `add_watched_place` always goes through an `approval` step first.

### Interrupt: pause and save

- 🧠 **Analogy:** a bookmark. You stop reading, close the book, put it on the shelf. Days later you open it at exactly the right page.
- ⚙️ **The real thing:** inside a LangGraph node, `interrupt(question)` **stops the graph**. LangGraph has already saved the whole state (the checkpoint, from F9) to MongoDB, so the program doesn't need to keep anything in memory. The run simply ends, with a note "waiting at the `approval` step".
- 🌍 **In Earth Pulse:** the briefing's status becomes **"Needs your OK"** (`waiting`). The worker, which runs one briefing at a time, moves on to other work. A waiting briefing doesn't block anything.

### Resume: continue with the answer

- 🧠 **Analogy:** the manager's answer is written on a sticky note and put in the book. When the cashier opens it again, the note is right there.
- ⚙️ **The real thing:** `graph.stream(new Command({ resume: { decision: "allow" } }))`. LangGraph loads the checkpoint and runs the `approval` node **again from its first line**. This time `interrupt()` doesn't stop; it **returns** the answer.
- ⚠️ **The important rule this creates:** the node runs twice (once to ask, once with the answer), so **nothing before `interrupt()` may change anything**, or it would happen twice. That's also why each visit asks **one** question only.

### Idempotency key: "I already did that one"

- 🧠 **Analogy:** a cloakroom ticket. Hand in the same ticket twice and you get the same coat, not two coats.
- ⚙️ **The real thing:** agent-service sends places-service a `requestId` (the approval's tool-call id). If a place with that `requestId` already exists, places-service returns it instead of making a second one.
- 🌍 **Why we need it:** if agent-service crashed *after* adding the place but *before* saving that it did, the resume would run the node again. With the key, the second try is harmless.

### Safety net (honest note)

Our small local model (Qwen 2.5 3B) is good at calling read tools, but in real runs it **ignored** the suggestion, even when the task said exactly what to call. So, like F9's `gather` step, **code decides when a suggestion is useful** (an M6+ quake whose 100 km aftershock zone reaches at least 25 km outside your place's circle, and that none of your places already covers) and:

- tells the model the exact values ("SUGGESTED ACTION: call add_watched_place with …"), and
- if the model still doesn't, the `gather` step makes the same suggestion itself.

The approval step, the pause and the resume are identical either way. The log says who suggested it (`suggestedBy: "model"` or `"safety net"`). A bigger model would usually make the call itself.

## 3. How the data flows

```
research (model) ──add_watched_place?──► approval ──interrupt()──► ⏸ saved in MongoDB (checkpoint)
      ▲                                                            │
      │                     briefing = "waiting", approvals[] = pending
      │                     socket: approval:requested · bell: "The AI analyst asks for your OK"
      │                                                            │
      │      you click Approve ── POST /api/approvals/:toolCallId ─┘
      │                                │
      │            Command({ resume: { decision } })  +  interruptAfter: ["approval"]
      │                                │
      │       allow: places-service POST /internal/places (requestId) ──► places.changes ──► alerts, weather, globe
      │       deny:  nothing is called
      │                                │
      └── "The user approved/declined" (a ToolMessage) ◄──┘   briefing = "queued" → the worker writes the rest
```

1. The model (or the safety net) asks for `add_watched_place`. The graph routes it to the **`approval` node** instead of running it.
2. `approval` checks the input with zod and calls `interrupt()`. The graph stops; the checkpoint is already saved.
3. The worker sees the stop, stores the question on the briefing (`approvals[]`), sends the live event `approval:requested`, and asks alert-service to add a bell notification (internal REST: the bell lives in alert-service's database, and services never read each other's databases).
4. You click a button. The browser calls `POST /api/approvals/:toolCallId`. agent-service records your answer **atomically** (only a *pending* question can be answered, only once) and resumes the graph.
5. It resumes with `interruptAfter: ["approval"]`: run just the approval step, then stop again. That takes ~1 s and doesn't use the AI, so the place appears at once. The briefing goes back to `queued`, and the worker does the slow writing later.
6. On allow, places-service saves the place and publishes it to `places.changes`, so alert-service, weather polling and the globe all pick it up within seconds, exactly like a place you added by hand.

## 4. The files we touched

| File | What it does |
|---|---|
| [agent/approvals.ts](../../services/agent-service/src/agent/approvals.ts) | The approval rules: the `add_watched_place` tool the model sees, its zod schema, "when is a suggestion useful", the plain-words description, the report section |
| [agent/graph.ts](../../services/agent-service/src/agent/graph.ts) | The new `approval` node with `interrupt()`, new routes, the safety net in `gather` |
| [runner.ts](../../services/agent-service/src/runner.ts) | Spots the pause → "waiting"; `decide()` records your answer and resumes with `Command` |
| [index.ts](../../services/agent-service/src/index.ts) | `POST /approvals/:toolCallId` |
| [places-service index.ts](../../services/places-service/src/index.ts) + [model.ts](../../services/places-service/src/model.ts) | `requestId` idempotency on `POST /internal/places`, with a **partial** unique index |
| [alert-service index.ts](../../services/alert-service/src/index.ts) | `POST /internal/notifications` (a bell entry from another service) |
| [ApprovalCard.tsx](../../apps/web/src/briefings/ApprovalCard.tsx) | The Approve / Deny card, with loading and result states |
| [briefings/api.ts](../../apps/web/src/briefings/api.ts) | `useDecideApproval`, and `ApprovalsLive` (toast + refresh on live events) |
| [approvals.test.ts](../../services/agent-service/test/approvals.test.ts) | 17 tests: pause, deny, allow once, restart, safety net… |

The heart of it, in [graph.ts](../../services/agent-service/src/agent/graph.ts):

```ts
const answer = interrupt<ApprovalRequest, ApprovalAnswer>(request); // ⏸ pauses here until a human answers
if (answer?.decision !== "allow") return answerAgent("The user declined…");
const place = await deps.addWatchedPlace(input, call.id);           // only AFTER a yes
```

- Line 1: the first time, this **stops** the graph. After you answer, the node runs again and this line **returns** your answer.
- Line 2: deny → we never touch places-service; we just tell the agent.
- Line 3: allow → add the place, with the tool call id as the idempotency key.

And how the server resumes, in [runner.ts](../../services/agent-service/src/runner.ts):

```ts
graph.stream(new Command({ resume: { decision } }), { ...config, interruptAfter: ["approval"] });
```

"Load this briefing's saved state, hand the approval step the answer, and stop again right after it."

## 5. Try it yourself

1. Turn the analyst on (`AGENT_ENABLED=true` in `.env`), start Ollama, and restart:
   ```powershell
   npm run dev
   ```
2. In **My Places**, add *Wajima* with a **100 km** circle and quakes from M4.5. (With 150 km the aftershock zone is already inside your circle, so the analyst won't suggest anything. Try both!)
3. Open **Briefings** and replay the 2024 Noto quake:
   ```powershell
   npm run replay -- --scenario noto-2024 --speed 3000
   ```
   After 2–3 minutes the card turns **"Needs your OK"** and a toast pops up.
4. Stop and restart `npm run dev` (Ctrl+C, then run it again). Reload Briefings: the question is **still there**.
5. Click **Approve**. Within seconds, *Aftershocks: Noto Peninsula* is in My Places and on the globe. Look at it in MongoDB, with its `requestId`:
   ```powershell
   docker exec ep-mongo mongosh ep_places --quiet --eval "db.places.find({requestId: {`$exists: true}}, {name: 1, requestId: 1})"
   ```
6. Add another place (e.g. *Anamizu*, 60 km) to get a second question, and this time click **Deny**. Check that nothing was added, and read the finished briefing's "Suggested action" section.
7. Clean up: remove the places, `npm run replay -- --clear`, and set `AGENT_ENABLED=false` again.

## 6. What can go wrong (and how you'd notice)

- **Clicking twice / in two tabs.** The second answer gets **409 "This was already answered"**, because only a *pending* question can be answered. The card refreshes and shows the first answer.
- **The AI is switched off after a question was asked.** The question stays, but answering gives **503 AI_OFF**: there's no agent to resume. Turn it back on and answer again.
- **A side effect before `interrupt()`.** If someone later adds code that changes something *above* the `interrupt()` line, it will run twice. The tests (`allow: calls places-service exactly once`) would catch the doubled call.
- **Asking pointless questions.** Our first rule asked the "Aftershocks" place itself to add… itself (its centre was 0.5 km from the quake), and asked Anamizu to add a zone you had just approved. Now the zone must reach 25 km past the circle, and none of your places may already cover it. If the analyst asks something silly, Deny is always safe.
- **A bug we hit while building it:** our first unique index on `{userId, requestId}` was **sparse**, and after that *no user could add a second ordinary place* (500 error). A compound sparse index still includes every document that has *one* of its fields (`userId`), so they all clashed on `requestId: null`. The fix is a **partial** index that only covers places that really have a `requestId`.

## 7. Check yourself

1. Why does `get_weather` run straight away, but `add_watched_place` doesn't?
2. While a briefing waits for your answer, what is using the computer's CPU?
3. After you click Approve, the `approval` node runs again from the top. Why must nothing before `interrupt()` change anything?
4. What stops a crash-and-resume from adding the same place twice?
5. Why does the server resume with `interruptAfter: ["approval"]` instead of running the whole rest of the briefing?

<details><summary>Answers</summary>

1. Weather is read-only: running it twice changes nothing. Adding a place changes your data, so a human must approve it first.
2. Nothing. The state is saved in MongoDB and no code is running for it. It's just a document saying "waiting at the approval step".
3. Because it would happen twice: once when asking, once when resuming with the answer.
4. The idempotency key: the tool call id is sent as `requestId`, and places-service returns the existing place instead of creating another. A partial unique index makes the database itself refuse a duplicate.
5. So the place appears within seconds. The rest (writing with the local model) takes minutes and must wait its turn in the one-at-a-time worker; only the quick approval step runs right away.
</details>

## 8. Words to know

[Approval (human-in-the-loop)](../GLOSSARY.md#a) · [Interrupt](../GLOSSARY.md#i) · [Resume (Command)](../GLOSSARY.md#r) · [Idempotency key](../GLOSSARY.md#i) · [Partial index](../GLOSSARY.md#p) · [Safety net (agent)](../GLOSSARY.md#s) · [Checkpointer](../GLOSSARY.md#c)
