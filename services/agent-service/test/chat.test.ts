import { describe, expect, it } from "vitest";
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { Command, END, MemorySaver } from "@langchain/langgraph";
import type { GeoEvent } from "@earth-pulse/common";
import { ScriptedChatModel } from "../src/agent/scripted-model";
import {
  MAX_CHAT_TOOL_ROUNDS,
  buildChatGraph,
  chatProgressLabels,
  chatSystemPrompt,
  currentTurn,
  recentHistory,
  routeAfterAgent,
  turnInput,
} from "../src/agent/chat-graph";
import { ADD_PLACE } from "../src/agent/approvals";
import { appLinksIn, mapFooter } from "../src/agent/links";
import { eventsText } from "../src/agent/summaries";
import type { ChatToolDeps } from "../src/agent/tools";
import { cosineSimilarity, rankBySimilarity } from "../src/rag/similarity";
import { briefingKnowledge, eventKnowledge, hitLine } from "../src/rag/knowledge";
import { chatTitle } from "../src/chats";

/** A pretend outside world for the chat: records which tools ran. */
function fakeDeps() {
  const calls: string[] = [];
  const deps: ChatToolDeps = {
    searchEvents: async () => (calls.push("search_events"), "- [M 5.1 - 30 km E of Noto, Japan](event://usgs:abc) (2026-12-20 07:00 UTC, 120 km away)"),
    getEvent: async () => (calls.push("get_event"), "event"),
    historicalQuakes: async () => (calls.push("historical_quakes"), "14 quakes since 1996"),
    getWeather: async () => (calls.push("get_weather"), "4 °C"),
    getAirQuality: async () => (calls.push("get_air_quality"), "AQI 30"),
    getUserPlaces: async () => (calls.push("get_user_places"), "- [Wajima](place://p1)"),
    addWatchedPlace: async (input) => (calls.push(ADD_PLACE), { id: "new", name: input.name }),
    searchKnowledge: async (q) => (calls.push(`search_knowledge:${q}`), "- [Briefing for Wajima (2026-12-20)](briefing://b1) (2026-12-20, match 0.71)"),
  };
  return { deps, calls };
}
const call = (name: string, args: Record<string, unknown>, id: string) => new AIMessage({ content: "", tool_calls: [{ name, args, id, type: "tool_call" }] });

describe("the chat graph (scripted model, no AI)", () => {
  it("looks things up first (RAG), uses tools, then answers", async () => {
    const { deps, calls } = fakeDeps();
    const model = new ScriptedChatModel([call("search_events", { lat: 36, lon: 138, radius_km: 800, days: 1 }, "c1"), "Many aftershocks near [Noto](event://usgs:abc)."]);
    const graph = buildChatGraph({ model, deps, checkpointer: new MemorySaver(), userId: "u1", now: () => new Date("2026-12-20T08:00:00Z") });
    const result = await graph.invoke(turnInput("Why so many quakes near Japan today?", 1), { configurable: { thread_id: "t1" } });

    expect(calls).toEqual(["search_knowledge:Why so many quakes near Japan today?", "search_events"]); // recall first, then the model's tool
    const prompt = String(model.calls[0]![0]!.content);
    expect(prompt).toContain("Now: 2026-12-20 08:00 UTC");
    expect(prompt).toContain("From memory, found by meaning");
    expect(prompt).toContain("briefing://b1");
    expect(String(result.messages.at(-1)!.content)).toBe("Many aftershocks near [Noto](event://usgs:abc).");
  });

  it("remembers the conversation: the second question is asked WITH the first one (same thread)", async () => {
    const { deps } = fakeDeps();
    const checkpointer = new MemorySaver();
    const config = { configurable: { thread_id: "memory" } };
    const model = new ScriptedChatModel(["There were 3 quakes near Tokyo.", "Yes, near Osaka there was 1."]);
    const graph = buildChatGraph({ model, deps, checkpointer, userId: "u1" });
    await graph.invoke(turnInput("Quakes near Tokyo?", 1), config);
    // A "restart": a brand-new graph object, same saved checkpoints.
    const again = buildChatGraph({ model, deps, checkpointer, userId: "u1" });
    await again.invoke(turnInput("And near Osaka?", 2), config);
    const seen = model.calls[1]!.map((m) => String(m.content));
    expect(seen).toContain("Quakes near Tokyo?");
    expect(seen).toContain("There were 3 quakes near Tokyo.");
    expect(seen.at(-1)).toBe("And near Osaka?");
  });

  it("uses search_knowledge when the model asks for it", async () => {
    const { deps, calls } = fakeDeps();
    const model = new ScriptedChatModel([call("search_knowledge", { query: "big quake on the Noto coast" }, "k1"), "Yes: see [the Wajima briefing](briefing://b1)."]);
    await buildChatGraph({ model, deps, userId: "u1" }).invoke(turnInput("Have we seen anything like this before?", 1));
    expect(calls).toContain("search_knowledge:big quake on the Noto coast");
  });

  it("asks before adding a place (F10 in chat), and the next message may ask again", async () => {
    const { deps, calls } = fakeDeps();
    const checkpointer = new MemorySaver();
    const config = { configurable: { thread_id: "approve" } };
    const add = (id: string) => call(ADD_PLACE, { name: "Noto coast", lat: 37.4, lon: 137.2, radius_km: 80 }, id);
    const model = new ScriptedChatModel([add("a1"), "OK, I won't add it.", add("a2"), "Added!"]);
    const graph = buildChatGraph({ model, deps, checkpointer, userId: "u1" });

    await graph.invoke(turnInput("Watch the Noto coast for me", 1), config);
    expect((await graph.getState(config)).tasks.flatMap((t) => t.interrupts)).toHaveLength(1); // paused
    await graph.invoke(new Command({ resume: { decision: "deny" } }), config);
    expect(calls).not.toContain(ADD_PLACE);

    // A new message is a new turn: the per-message limit starts again.
    await graph.invoke(turnInput("Actually, yes please", 2), config);
    await graph.invoke(new Command({ resume: { decision: "allow" } }), config);
    const final = (await graph.getState(config)).values;
    expect(calls.filter((c) => c === ADD_PLACE)).toHaveLength(1);
    expect(final.approvals.map((a: { decision: string; turn?: number }) => [a.decision, a.turn])).toEqual([
      ["deny", 1],
      ["allow", 2],
    ]);
    expect(String(final.messages.at(-1)!.content)).toBe("Added!");
  });

  it("after the tool cap, the model must answer without tools", async () => {
    const { deps } = fakeDeps();
    const loops = Array.from({ length: MAX_CHAT_TOOL_ROUNDS }, (_, i) => call("get_weather", { lat: 1, lon: 1 }, `w${i}`));
    const model = new ScriptedChatModel([...loops, "Here's what I found."]);
    const result = await buildChatGraph({ model, deps, userId: "u1" }).invoke(turnInput("weather?", 1));
    expect(result.toolRounds).toBe(MAX_CHAT_TOOL_ROUNDS);
    expect(String(result.messages.at(-1)!.content)).toBe("Here's what I found.");
  });

  it("streams the agent's words (messages mode) but not the tools'", async () => {
    const { deps } = fakeDeps();
    const model = new ScriptedChatModel([call("get_weather", { lat: 1, lon: 1 }, "w"), "It is 4 °C."]);
    const stream = await buildChatGraph({ model, deps, userId: "u1" }).stream(turnInput("weather?", 1), { streamMode: ["messages", "updates"] });
    const spoken: string[] = [];
    const labels: string[] = [];
    for await (const [mode, chunk] of stream as AsyncIterable<[string, unknown]>) {
      if (mode === "messages") {
        const [piece, meta] = chunk as [BaseMessage, { langgraph_node: string }];
        if (meta.langgraph_node === "agent" && String(piece.content)) spoken.push(String(piece.content));
      } else labels.push(...chatProgressLabels(chunk as Record<string, unknown>));
    }
    expect(spoken.join("")).toBe("It is 4 °C.");
    expect(labels).toEqual(["Thinking…", "Checking the weather…", "Reading the results…"]);
  });

  it("still answers when memory search fails", async () => {
    const { deps } = fakeDeps();
    deps.searchKnowledge = async () => {
      throw new Error("model not downloaded");
    };
    const model = new ScriptedChatModel(["Hello!"]);
    const result = await buildChatGraph({ model, deps, userId: "u1" }).invoke(turnInput("hi", 1));
    expect(result.recalled).toBe("");
    expect(String(result.messages.at(-1)!.content)).toBe("Hello!");
  });
});

describe("chat helpers", () => {
  const h = (t: string) => new HumanMessage(t);
  const a = (t: string) => new AIMessage(t);

  it("keeps the last few questions, never cutting a tool call from its answer", () => {
    const messages = [h("q1"), a("a1"), h("q2"), call("get_weather", {}, "w"), new ToolMessage({ content: "4 °C", tool_call_id: "w" }), a("a2"), h("q3")];
    expect(recentHistory(messages, 2).map((m) => String(m.content) || "(call)")).toEqual(["q2", "(call)", "4 °C", "a2", "q3"]);
    expect(recentHistory(messages, 10)).toHaveLength(messages.length);
    expect(currentTurn([h("q1"), a("a1"), h("q2"), call("get_weather", {}, "w")])).toHaveLength(1);
  });

  it("routes: no tool calls = the answer is done", () => {
    expect(routeAfterAgent({ messages: [a("done")] })).toBe(END);
    expect(routeAfterAgent({ messages: [call("get_weather", {}, "w")] })).toBe("tools");
    expect(routeAfterAgent({ messages: [call(ADD_PLACE, {}, "x")] })).toBe("approval");
  });

  it("tells the model how to link, and leaves memory out when there is none", () => {
    const prompt = chatSystemPrompt(new Date("2026-12-20T08:00:00Z"), "");
    expect(prompt).toContain("[title](event://ID)");
    expect(prompt).not.toContain("From memory");
  });

  it("makes a short chat title from the first question", () => {
    expect(chatTitle("  Why so many\nquakes near Japan today?  ")).toBe("Why so many quakes near Japan today?");
    expect(chatTitle("x ".repeat(50)).length).toBeLessThanOrEqual(60);
  });
});

describe("app links", () => {
  it("finds app links (and only those), once each", () => {
    const text = "See [Noto](event://usgs:abc), [map](geo://37.4,137.2), [web](https://usgs.gov) and [Noto again](event://usgs:abc).";
    expect(appLinksIn(text)).toEqual([
      { label: "Noto", href: "event://usgs:abc" },
      { label: "map", href: "geo://37.4,137.2" },
    ]);
  });

  it("adds 'On the map' links from the tools that the answer didn't use", () => {
    const tools = ["- [M 5.1 - Noto](event://usgs:abc) (…)\n- [M 4.9 - Suzu](event://usgs:def) (…, map: [37.4, 137.2](geo://37.40,137.20))", "- [Wajima](place://p1)"];
    expect(mapFooter("Look at [Noto](event://usgs:abc).", tools)).toBe("**On the map:** [M 4.9 - Suzu](event://usgs:def) · [Wajima](place://p1)");
    expect(mapFooter("Nothing", [])).toBe("");
  });

  it("tool answers for the chat carry links; for briefings they stay plain", () => {
    const events = [{ id: "usgs:abc", title: "M 5.1 - Noto", time: "2026-12-20T07:00:00Z", distanceKm: 12, url: "https://usgs.gov/x" }];
    expect(eventsText(events, 8, true)).toBe("- [M 5.1 - Noto](event://usgs:abc) (2026-12-20 07:00 UTC, 12 km away)");
    expect(eventsText(events)).toBe("- M 5.1 - Noto (2026-12-20 07:00 UTC, 12 km away) https://usgs.gov/x");
  });
});

describe("RAG: embeddings and the knowledge base", () => {
  it("cosine similarity: same direction 1, unrelated 0, opposite -1, length doesn't matter", () => {
    expect(cosineSimilarity([1, 0], [3, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 2])).toBeCloseTo(0);
    expect(cosineSimilarity([1, 1], [-1, -1])).toBeCloseTo(-1);
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
    expect(cosineSimilarity([1], [1, 2])).toBe(0);
  });

  it("ranks by meaning: closest first, weak matches dropped, at most k", () => {
    // Hand-made 3-number "meanings": [quake-ness, fire-ness, japan-ness]
    const items = [
      { refId: "fire-california", vector: [0, 1, 0] },
      { refId: "quake-noto", vector: [0.9, 0, 0.8] },
      { refId: "quake-chile", vector: [1, 0, 0] },
    ];
    const ranked = rankBySimilarity([1, 0, 1], items, 2); // "a quake in Japan"
    expect(ranked.map((r) => r.refId)).toEqual(["quake-noto", "quake-chile"]);
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score);
    expect(rankBySimilarity([0, 0, 1], items, 5).map((r) => r.refId)).toEqual(["quake-noto"]); // fire & Chile score 0
  });

  const quake = (over: Partial<GeoEvent> = {}): GeoEvent => ({
    id: "usgs:us6000m0xl",
    source: "usgs",
    externalId: "us6000m0xl",
    category: "earthquakes",
    title: "M 7.5 - 2024 Noto Peninsula, Japan Earthquake",
    time: "2024-01-01T07:10:09.000Z",
    sourceUpdatedAt: "2024-01-02T00:00:00.000Z",
    status: "open",
    severity: "extreme",
    magnitude: 7.5,
    location: { lon: 137.271, lat: 37.487 },
    details: { depthKm: 10 },
    ...over,
  });

  it("remembers notable events only, and never private weather events", () => {
    expect(eventKnowledge(quake())).toMatchObject({
      kind: "event",
      refId: "usgs:us6000m0xl",
      userId: null,
      text: "M 7.5 - 2024 Noto Peninsula, Japan Earthquake. An earthquake on 2024-01-01, magnitude 7.5, 10 km deep, at latitude 37.49, longitude 137.27.",
      expireAt: null,
    });
    expect(eventKnowledge(quake({ magnitude: 4.9 }))).toBeNull(); // small quakes are noise
    expect(eventKnowledge(quake({ source: "open-meteo", category: "weather" }))).toBeNull(); // private
    expect(eventKnowledge(quake({ source: "eonet", category: "wildfires", magnitude: undefined, title: "Yuma Fire" }))?.text).toContain("A wildfire on");
  });

  it("replays are remembered as replays, and forgotten after a day", () => {
    const item = eventKnowledge(quake({ id: "replay:noto-2024:x", title: "[Replay] M 7.5 - Noto", replay: { scenario: "noto-2024", originalTime: "2024-01-01T07:10:09.000Z" }, time: "2026-12-20T08:00:00.000Z" }))!;
    expect(item.title).toBe("M 7.5 - Noto");
    expect(item.text).toContain("on 2024-01-01"); // the real date, not the replay's
    expect(item.text).toContain("(a replay of the noto-2024 sequence)");
    expect(item.expireAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("remembers a briefing as plain text, private to its owner, and shows hits as links", () => {
    const item = briefingKnowledge({
      id: "b1",
      userId: "u1",
      placeName: "Wajima",
      report: "## What happened\n- **[Replay] M 7.5** ([details](https://x))\n\n_This is not an official warning._",
      createdAt: new Date("2026-12-20T09:00:00Z"),
      alerts: [{ title: "M 7.5", lat: 37.49, lon: 137.27 }],
    });
    expect(item).toMatchObject({ kind: "briefing", userId: "u1", title: "Briefing for Wajima (2026-12-20)", lat: 37.49 });
    expect(item.text).toBe("Risk briefing for Wajima. What happened\n- [Replay] M 7.5 (details)");
    expect(hitLine({ ...item, score: 0.712 })).toBe(
      "- [Briefing for Wajima (2026-12-20)](briefing://b1) (2026-12-20, match 0.71, map: [37.49, 137.27](geo://37.49,137.27)) What happened\n- [Replay] M 7.5 (details)",
    );
  });
});
