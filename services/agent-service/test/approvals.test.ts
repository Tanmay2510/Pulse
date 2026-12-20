import { describe, expect, it } from "vitest";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { Command, MemorySaver } from "@langchain/langgraph";
import { ScriptedChatModel } from "../src/agent/scripted-model";
import { SAFETY_NET, buildBriefingGraph, progressLabels, routeAfterApproval, routeAfterResearch, routeAfterTools, startInput, taskText, type BriefingTask } from "../src/agent/graph";
import { ADD_PLACE, approvalsSection, areaName, describeAddPlace, outcomeText, pendingApprovalCalls, suggestionFor, type ApprovalRequest } from "../src/agent/approvals";
import { finalizeReport } from "../src/agent/rubric";
import type { ToolDeps } from "../src/agent/tools";

/**
 * F10: human-in-the-loop. A scripted model asks to add a watched place; the graph must STOP at
 * interrupt(), and only the person's answer decides whether places-service is ever called.
 */

const task: BriefingTask = {
  briefingId: "b1",
  place: { id: "p1", name: "Wajima", lat: 37.39, lon: 136.9, radiusKm: 150 },
  alerts: [
    {
      title: "M 7.5 - Noto Peninsula, Japan",
      category: "earthquakes",
      severity: "extreme",
      magnitude: 7.5,
      distanceKm: 20,
      bearing: "NE",
      time: "2026-12-20T07:10:00.000Z",
      url: "https://earthquake.usgs.gov/earthquakes/eventpage/us6000m0xl",
      eventId: "usgs:us6000m0xl",
      lat: 37.49,
      lon: 137.27,
    },
  ],
};

const GOOD = `## How unusual this is here
USGS lists 14 quakes of M5+ within 200 km since 1996.
## Weather and air right now
4 °C, wind 20 km/h near Wajima.
## What you can do
Follow your official local agencies; expect aftershocks.

This is not an official warning. For safety decisions, always follow your local authorities and official agencies.`;

const SUGGESTION = { name: "Aftershocks: Noto", lat: 37.49, lon: 137.27, radius_km: 100 };
const toolCall = (name: string, args: Record<string, unknown>, id: string) => new AIMessage({ content: "", tool_calls: [{ name, args, id, type: "tool_call" }] });
const calls2 = (...list: Array<[string, Record<string, unknown>, string]>) =>
  new AIMessage({ content: "", tool_calls: list.map(([name, args, id]) => ({ name, args, id, type: "tool_call" as const })) });

/** A pretend places-service (and other tools) that counts what was called. */
function fakeDeps() {
  const calls: string[] = [];
  const added: Array<{ name: string; requestId: string }> = [];
  const deps: ToolDeps = {
    searchEvents: async () => (calls.push("search_events"), "none"),
    getEvent: async () => (calls.push("get_event"), "event"),
    historicalQuakes: async () => (calls.push("historical_quakes"), "USGS quake history: 14 quakes since 1996."),
    getWeather: async () => (calls.push("get_weather"), "Now: temperature 4 °C."),
    getAirQuality: async () => (calls.push("get_air_quality"), "Now: US AQI 35."),
    getUserPlaces: async () => (calls.push("get_user_places"), "Wajima"),
    addWatchedPlace: async (input, requestId) => {
      calls.push("add_watched_place");
      added.push({ name: input.name, requestId });
      return { id: "place-new", name: input.name };
    },
  };
  return { deps, calls, added };
}

/** Script: suggest the place, then (after the answer) DONE → write → check. */
const afterAnswer = ["DONE", GOOD, '{"pass": true, "missing": []}'];

async function runUntilQuestion(thread: string) {
  const { deps, calls, added } = fakeDeps();
  const checkpointer = new MemorySaver();
  const model = new ScriptedChatModel([toolCall(ADD_PLACE, SUGGESTION, "call-add-1"), ...afterAnswer]);
  const graph = buildBriefingGraph({ model, deps, checkpointer });
  const config = { configurable: { thread_id: thread } };
  await graph.invoke(startInput(task), config);
  return { graph, config, calls, added, model, checkpointer, deps };
}

describe("approvals: the graph pauses for a human", () => {
  it("stops at interrupt() with a clear question, and adds NOTHING before the answer", async () => {
    const { graph, config, calls } = await runUntilQuestion("pause");
    const state = await graph.getState(config);
    expect(state.next).toEqual(["approval"]); // paused inside the approval step
    const question = state.tasks.flatMap((t) => t.interrupts).map((i) => i.value as ApprovalRequest)[0]!;
    expect(question).toEqual({
      toolCallId: "call-add-1",
      name: ADD_PLACE,
      input: SUGGESTION,
      description: describeAddPlace(SUGGESTION),
    });
    expect(question.description).toContain('Add "Aftershocks: Noto" to My Places: a 100 km circle around 37.49° N, 137.27° E');
    expect(calls).not.toContain("add_watched_place");
    expect(state.values.draft).toBe(""); // nothing written yet: it really is waiting
  });

  it("deny: never calls places-service, tells the agent, and the briefing still finishes", async () => {
    const { graph, config, calls, model } = await runUntilQuestion("deny");
    const result = await graph.invoke(new Command({ resume: { decision: "deny" } }), config);

    expect(calls).not.toContain("add_watched_place");
    expect(result.approvals).toEqual([{ toolCallId: "call-add-1", input: SUGGESTION, decision: "deny" }]);
    expect(result.verdict?.pass).toBe(true); // carried on gracefully
    // The agent was told, in plain words, on the tool call it made.
    const answer = result.messages.find((m) => m.getType() === "tool" && (m as ToolMessage).tool_call_id === "call-add-1") as ToolMessage;
    expect(String(answer.content)).toMatch(/declined/i);
    // …and the model saw that answer before its next step.
    expect(model.calls[1]!.some((m) => String(m.content).includes("The user declined"))).toBe(true);
  });

  it("allow: calls places-service exactly once, with the tool call id as the idempotency key", async () => {
    const { graph, config, calls, added } = await runUntilQuestion("allow");
    const result = await graph.invoke(new Command({ resume: { decision: "allow" } }), config);

    expect(calls.filter((c) => c === "add_watched_place")).toHaveLength(1);
    expect(added).toEqual([{ name: "Aftershocks: Noto", requestId: "call-add-1" }]);
    expect(result.approvals).toEqual([{ toolCallId: "call-add-1", input: SUGGESTION, decision: "allow", placeId: "place-new" }]);
    expect(result.writes).toBe(1);
  });

  it("survives a restart: a NEW graph (same checkpoints) still has the question and can be answered", async () => {
    const first = await runUntilQuestion("restart");
    // "Restart": build everything again, sharing only the saved checkpoints (Mongo in real life).
    const { deps, calls } = fakeDeps();
    const model = new ScriptedChatModel(afterAnswer);
    const graph = buildBriefingGraph({ model, deps, checkpointer: first.checkpointer });
    const state = await graph.getState(first.config);
    expect(state.tasks.flatMap((t) => t.interrupts)).toHaveLength(1);

    await graph.invoke(new Command({ resume: { decision: "allow" } }), first.config);
    expect(calls.filter((c) => c === "add_watched_place")).toHaveLength(1);
  });

  it("interruptAfter: applies the answer at once and pauses before the slow AI steps", async () => {
    const { graph, config, calls, model } = await runUntilQuestion("fast");
    await graph.invoke(new Command({ resume: { decision: "allow" } }), { ...config, interruptAfter: ["approval"] });
    expect(calls).toContain("add_watched_place"); // the place exists now…
    expect((await graph.getState(config)).next).toEqual(["research"]); // …and the AI hasn't run yet
    expect(model.calls).toHaveLength(1);

    const result = await graph.invoke(null, config); // the worker carries on later
    expect(result.verdict?.pass).toBe(true);
    expect(calls.filter((c) => c === "add_watched_place")).toHaveLength(1);
  });

  it("asks only once per briefing; a second suggestion is answered without asking", async () => {
    const { deps, calls } = fakeDeps();
    const model = new ScriptedChatModel([
      toolCall(ADD_PLACE, SUGGESTION, "first"),
      toolCall(ADD_PLACE, { ...SUGGESTION, name: "Again" }, "second"),
      ...afterAnswer,
    ]);
    const graph = buildBriefingGraph({ model, deps, checkpointer: new MemorySaver() });
    const config = { configurable: { thread_id: "once" } };
    await graph.invoke(startInput(task), config);
    const result = await graph.invoke(new Command({ resume: { decision: "deny" } }), config);
    expect((await graph.getState(config)).tasks.flatMap((t) => t.interrupts)).toHaveLength(0); // no second pause
    expect(result.approvals).toHaveLength(1);
    const second = result.messages.find((m) => (m as ToolMessage).tool_call_id === "second") as ToolMessage;
    expect(String(second.content)).toMatch(/^Not asked/);
    expect(calls).not.toContain("add_watched_place");
  });

  it("runs read-only tools first, then asks, when both are requested together", async () => {
    const { deps, calls } = fakeDeps();
    const model = new ScriptedChatModel([calls2(["get_weather", { lat: 37.39, lon: 136.9 }, "w1"], [ADD_PLACE, SUGGESTION, "a1"]), ...afterAnswer]);
    const graph = buildBriefingGraph({ model, deps, checkpointer: new MemorySaver() });
    const config = { configurable: { thread_id: "mixed" } };
    await graph.invoke(startInput(task), config);
    expect(calls).toEqual(["get_weather"]); // the weather ran; the change waits
    expect((await graph.getState(config)).next).toEqual(["approval"]);
  });

  it("refuses bad suggestions (zod) without asking the person", async () => {
    const { deps } = fakeDeps();
    const model = new ScriptedChatModel([toolCall(ADD_PLACE, { name: "Nowhere", lat: 500, lon: 0 }, "bad"), ...afterAnswer]);
    const graph = buildBriefingGraph({ model, deps, checkpointer: new MemorySaver() });
    const config = { configurable: { thread_id: "bad" } };
    const result = await graph.invoke(startInput(task), config);
    expect((await graph.getState(config)).tasks.flatMap((t) => t.interrupts)).toHaveLength(0);
    const answer = result.messages.find((m) => (m as ToolMessage).tool_call_id === "bad") as ToolMessage;
    expect(String(answer.content)).toMatch(/^Error: invalid input/);
    expect(result.approvals).toEqual([]);
  });

  it("safety net: if the model forgets a useful suggestion, it still asks (and then goes on to write)", async () => {
    const { deps, calls } = fakeDeps();
    const smallCircle: BriefingTask = { ...task, place: { ...task.place, radiusKm: 90 } }; // 20 + 100 km reaches 30 km outside
    const model = new ScriptedChatModel(["DONE", GOOD, '{"pass": true}']); // never suggests anything
    const graph = buildBriefingGraph({ model, deps, checkpointer: new MemorySaver() });
    const config = { configurable: { thread_id: "net" } };
    await graph.invoke(startInput(smallCircle), config);

    const state = await graph.getState(config);
    const question = state.tasks.flatMap((t) => t.interrupts).map((i) => i.value as ApprovalRequest)[0]!;
    expect(question.input).toEqual({ name: "Aftershocks: Noto Peninsula", lat: 37.49, lon: 137.27, radius_km: 100 });
    expect(question.toolCallId).toBe("safety-net-b1");

    const result = await graph.invoke(new Command({ resume: { decision: "allow" } }), { ...config, interruptAfter: ["approval"] });
    expect(result.approvals[0]?.decision).toBe("allow");
    expect((await graph.getState(config)).next).toEqual(["write"]); // research is over: no extra model call
    await graph.invoke(null, config);
    expect(model.calls).toHaveLength(3);
    expect(calls.filter((c) => c === ADD_PLACE)).toHaveLength(1);
  });

  it("the safety net stays quiet when the model already suggested, or nothing is worth suggesting", async () => {
    const { deps } = fakeDeps();
    const graph = buildBriefingGraph({ model: new ScriptedChatModel(["DONE", GOOD, '{"pass": true}']), deps, checkpointer: new MemorySaver() });
    const config = { configurable: { thread_id: "quiet" } };
    await graph.invoke(startInput(task), config); // 150 km circle already covers the aftershock zone
    expect((await graph.getState(config)).tasks.flatMap((t) => t.interrupts)).toHaveLength(0);
  });
});

describe("approvals: plain rules", () => {
  it("suggests watching a big quake's centre only when its aftershock zone reaches outside the place's circle", () => {
    const at = (radiusKm: number, magnitude = 7.5) => ({ ...task, place: { ...task.place, radiusKm }, alerts: [{ ...task.alerts[0]!, magnitude }] });
    expect(suggestionFor(at(90))).toEqual({ name: "Aftershocks: Noto Peninsula", lat: 37.49, lon: 137.27, radius_km: 100 });
    expect(suggestionFor(at(150))).toBeNull(); // 20 + 100 km is inside 150 km: already covered
    // A place that already IS the aftershock zone (centre 0.5 km from the quake, 100 km) isn't asked again.
    expect(suggestionFor({ ...at(90), alerts: [{ ...task.alerts[0]!, distanceKm: 0.5 }] })).toBeNull();
    expect(suggestionFor(at(100))).toBeNull(); // reaches only 20 km outside: under the 25 km margin
    // Another of their places already watches that zone (they approved it earlier): don't ask again.
    expect(suggestionFor({ ...at(90), watched: [{ lat: 37.5, lon: 137.27, radiusKm: 100 }] })).toBeNull();
    expect(suggestionFor({ ...at(90), watched: [{ lat: 35.68, lon: 139.69, radiusKm: 100 }] })).not.toBeNull(); // Tokyo doesn't cover it
    expect(suggestionFor(at(90, 5.9))).toBeNull(); // too small to bother
    expect(suggestionFor({ ...at(90), alerts: [{ ...task.alerts[0]!, lat: undefined, lon: undefined }] })).toBeNull();
    expect(taskText(at(90))).toContain('SUGGESTED ACTION: aftershocks may reach beyond Wajima\'s circle. Call add_watched_place once with name "Aftershocks: Noto Peninsula", lat 37.49, lon 137.27, radius_km 100.');
    expect(taskText(at(150))).not.toContain("SUGGESTED ACTION");
  });

  it("names the area from a USGS title", () => {
    expect(areaName("[Replay] M 7.5 - 2024 Noto Peninsula, Japan Earthquake")).toBe("Noto Peninsula");
    expect(areaName("M 6.2 - 8 km SW of Anamizu, Japan")).toBe("Anamizu");
    expect(areaName("M 6.0 - ")).toBe("the epicentre");
  });

  it("after a safety-net suggestion, goes on to write; after the model's, back to the model", () => {
    const answered = (asker: AIMessage) => [asker, new ToolMessage({ content: "ok", tool_call_id: "a" })];
    expect(routeAfterApproval({ messages: answered(new AIMessage({ content: "", name: SAFETY_NET, tool_calls: [{ name: ADD_PLACE, args: SUGGESTION, id: "a" }] })) })).toBe("write");
    expect(routeAfterApproval({ messages: answered(toolCall(ADD_PLACE, SUGGESTION, "a")) })).toBe("research");
  });

  it("finds unanswered suggestions in the model's latest turn only", () => {
    const ask = calls2(["get_weather", {}, "w"], [ADD_PLACE, SUGGESTION, "a"]);
    expect(pendingApprovalCalls([new HumanMessage("hi"), ask]).map((c) => c.id)).toEqual(["a"]);
    const answered = [ask, new ToolMessage({ content: "ok", tool_call_id: "a" })];
    expect(pendingApprovalCalls(answered)).toEqual([]);
    expect(pendingApprovalCalls([new HumanMessage("hi")])).toEqual([]);
  });

  it("routes read-only tools to `tools`, a lone suggestion straight to `approval`", () => {
    expect(routeAfterResearch({ messages: [toolCall(ADD_PLACE, SUGGESTION, "a")], toolRounds: 0 })).toBe("approval");
    expect(routeAfterResearch({ messages: [calls2(["get_weather", {}, "w"], [ADD_PLACE, SUGGESTION, "a"])], toolRounds: 0 })).toBe("tools");
    expect(routeAfterTools({ messages: [calls2(["get_weather", {}, "w"], [ADD_PLACE, SUGGESTION, "a"]), new ToolMessage({ content: "4 °C", tool_call_id: "w" })] })).toBe(
      "approval",
    );
    expect(routeAfterTools({ messages: [toolCall("get_weather", {}, "w"), new ToolMessage({ content: "4 °C", tool_call_id: "w" })] })).toBe("research");
  });

  it("explains outcomes to the agent and in the report", () => {
    const base = { toolCallId: "a", input: SUGGESTION };
    expect(outcomeText({ ...base, decision: "deny" }, "X")).toMatch(/declined/);
    expect(outcomeText({ ...base, decision: "allow", placeId: "p" }, "Aftershocks: Noto")).toContain('"Aftershocks: Noto" (100 km) is now one of their watched places');
    expect(approvalsSection([{ ...base, decision: "allow", placeId: "p" }])).toContain("You approved, and it's now in [My Places](/places).");
    expect(approvalsSection([{ ...base, decision: "deny" }])).toContain("You declined, so nothing was changed.");
    expect(approvalsSection([])).toBe("");
    // The section goes before the sources, and the disclaimer stays last.
    const report = finalizeReport(GOOD, { pass: true, missing: [] }, ["[USGS](https://usgs.gov)"], approvalsSection([{ ...base, decision: "deny" }]));
    expect(report.indexOf("## Suggested action")).toBeLessThan(report.indexOf("## Sources"));
    expect(report.trim().endsWith("official agencies._")).toBe(true);
  });

  it("shows friendly progress for suggestions and answers", () => {
    expect(progressLabels({ research: { messages: [toolCall(ADD_PLACE, SUGGESTION, "a")] } })).toEqual(["Suggesting a place to watch (it will ask you first)…"]);
    expect(progressLabels({ gather: { fetched: [], messages: [toolCall(ADD_PLACE, SUGGESTION, "n")] } })).toEqual(["Suggesting a place to watch (it will ask you first)…"]);
    expect(progressLabels({ approval: { approvals: [{ decision: "allow", placeId: "p" }] } })).toEqual(["You approved: the place was added"]);
    expect(progressLabels({ approval: { approvals: [{ decision: "deny" }] } })).toEqual(["You declined the suggestion; carrying on"]);
  });
});
