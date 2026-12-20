import { describe, expect, it } from "vitest";
import { AIMessage } from "@langchain/core/messages";
import { MemorySaver } from "@langchain/langgraph";
import { ScriptedChatModel } from "../src/agent/scripted-model";
import { MAX_TOOL_ROUNDS, buildBriefingGraph, factsSections, progressLabels, rankAlerts, routeAfterCheck, routeAfterResearch, startInput, taskText, type BriefingTask } from "../src/agent/graph";
import type { ToolDeps } from "../src/agent/tools";

const task: BriefingTask = {
  briefingId: "b1",
  place: { id: "p1", name: "Wajima", lat: 37.39, lon: 136.9, radiusKm: 150 },
  alerts: [
    {
      title: "M 7.5 - 2024 Noto Peninsula, Japan Earthquake",
      category: "earthquakes",
      severity: "extreme",
      magnitude: 7.5,
      distanceKm: 20,
      bearing: "NE",
      time: "2026-12-20T07:10:00.000Z",
      url: "https://earthquake.usgs.gov/earthquakes/eventpage/us6000m0xl",
      eventId: "usgs:us6000m0xl",
    },
  ],
};

/** Fake outside world: records which tools ran. */
function fakeDeps() {
  const calls: string[] = [];
  const deps: ToolDeps = {
    searchEvents: async () => (calls.push("search_events"), "- M 5.2 aftershock, 12 km away"),
    getEvent: async () => (calls.push("get_event"), "event details"),
    historicalQuakes: async () => (calls.push("historical_quakes"), "USGS quake history: 14 quakes since 1996. By size: M5–5.9: 12, M6–6.9: 2."),
    getWeather: async () => (calls.push("get_weather"), "Now: temperature 4 °C, wind 20 km/h. Source: https://open-meteo.com/"),
    getAirQuality: async () => (calls.push("get_air_quality"), "Now: US AQI 35."),
    getUserPlaces: async () => (calls.push("get_user_places"), "Wajima"),
    addWatchedPlace: async (input) => (calls.push("add_watched_place"), { id: "place-new", name: input.name }),
  };
  return { deps, calls };
}

const GOOD = `## What happened
A M7.5 quake struck the Noto Peninsula (https://earthquake.usgs.gov/earthquakes/eventpage/us6000m0xl).
## How close it is
20 km NE of Wajima.
## How unusual this is here
USGS lists 14 quakes of M5+ within 200 km since 1996.
## Weather and air right now
4 °C, wind 20 km/h, air quality good.
## What you can do
Follow your official local agencies and be ready for aftershocks.

This is not an official warning. For safety decisions, always follow your local authorities and official agencies.`;

const toolCall = (name: string, args: Record<string, unknown>, id: string) => new AIMessage({ content: "", tool_calls: [{ name, args, id, type: "tool_call" }] });

describe("the briefing graph (with a scripted model, no AI involved)", () => {
  it("researches with tools, writes, checks and finishes", async () => {
    const { deps, calls } = fakeDeps();
    const model = new ScriptedChatModel([
      toolCall("historical_quakes", { lat: 37.39, lon: 136.9, radius_km: 200, years: 30, min_mag: 5 }, "c1"),
      toolCall("get_weather", { lat: 37.39, lon: 136.9 }, "c2"),
      "DONE",
      GOOD,
      '{"pass": true, "missing": []}',
    ]);
    const graph = buildBriefingGraph({ model, deps, checkpointer: new MemorySaver() });
    const result = await graph.invoke(startInput(task), { configurable: { thread_id: "t1" } });

    expect(calls).toEqual(["historical_quakes", "get_weather", "get_air_quality"]); // the last one by the safety net
    expect(result.toolRounds).toBe(2);
    expect(result.draft).toBe(`${factsSections(task)}\n\n${GOOD}`); // code-written facts, then the model's part
    expect(result.draft).toContain("**20 km NE** of Wajima");
    expect(result.writes).toBe(1);
    expect(result.verdict).toEqual({ pass: true, missing: [] });
    expect(result.usage).toEqual({ input: 500, output: 250 }); // 5 model calls × (100 in, 50 out)
    expect(result.facts.some((f) => f.startsWith("historical_quakes: USGS quake history"))).toBe(true);
  });

  it("sends a draft without the disclaimer back to be rewritten (the check really runs)", async () => {
    const { deps } = fakeDeps();
    const withoutNote = GOOD.replace(/This is not an official warning\.[^\n]*/, "");
    const model = new ScriptedChatModel([
      "DONE",
      withoutNote,
      '{"pass": true, "missing": []}', // the model is fooled…
      GOOD,
      '{"pass": true, "missing": []}',
    ]);
    const graph = buildBriefingGraph({ model, deps, checkpointer: new MemorySaver() });
    const result = await graph.invoke(startInput(task), { configurable: { thread_id: "t2" } });

    expect(result.writes).toBe(2); // …but the rule check caught it and asked for a rewrite
    expect(result.verdict?.pass).toBe(true);
    // The rewrite was told exactly what was missing.
    const secondWrite = model.calls[3]!.map((m) => String(m.content)).join("\n");
    expect(secondWrite).toContain('missing: the note "This is not an official warning"');
  });

  it("gives up after one rewrite instead of looping forever", async () => {
    const { deps } = fakeDeps();
    const model = new ScriptedChatModel(["DONE", "too short", "not json", "still too short", "not json"]);
    const graph = buildBriefingGraph({ model, deps, checkpointer: new MemorySaver() });
    const result = await graph.invoke(startInput(task), { configurable: { thread_id: "t3" } });
    expect(result.writes).toBe(2);
    expect(result.verdict?.pass).toBe(false);
  });

  it("fetches essential facts itself when a small model forgets to use tools", async () => {
    const { deps, calls } = fakeDeps();
    const model = new ScriptedChatModel(["DONE", GOOD, "{\"pass\": true}"]);
    await buildBriefingGraph({ model, deps }).invoke(startInput(task));
    expect(calls).toEqual(["historical_quakes", "get_weather", "get_air_quality"]);
  });

  it("refuses tool calls with bad input (zod) and tells the model", async () => {
    const { deps, calls } = fakeDeps();
    const model = new ScriptedChatModel([toolCall("get_weather", { lat: 999, lon: 0 }, "bad"), "DONE", GOOD, '{"pass": true}']);
    const result = await buildBriefingGraph({ model, deps }).invoke(startInput(task));
    expect(calls).not.toContain("get_weather_bad");
    expect(result.facts[0]).toMatch(/^get_weather: .*(error|invalid|Error)/i);
  });

  it("resumes from the last checkpoint after a crash, without redoing finished steps", async () => {
    const { deps, calls } = fakeDeps();
    const checkpointer = new MemorySaver();
    const config = { configurable: { thread_id: "crash" } };
    // First run: the model "crashes" while writing.
    const crashing = new ScriptedChatModel([toolCall("historical_quakes", { lat: 37.39, lon: 136.9 }, "c1"), "DONE"]);
    await expect(buildBriefingGraph({ model: crashing, deps, checkpointer }).invoke(startInput(task), config)).rejects.toThrow(/ran out/);
    expect(calls).toEqual(["historical_quakes", "get_weather", "get_air_quality"]);

    // Restart: resume with no new input. Only the remaining steps (write, check) run.
    const resumed = new ScriptedChatModel([GOOD, '{"pass": true}']);
    const graph = buildBriefingGraph({ model: resumed, deps, checkpointer });
    expect((await graph.getState(config)).next).toEqual(["write"]);
    const result = await graph.invoke(null, config);
    expect(result.verdict?.pass).toBe(true);
    expect(calls).toHaveLength(3); // no tool ran twice
    expect(resumed.calls).toHaveLength(2);
  });
});

describe("telling a small model the key facts", () => {
  const swarm: BriefingTask = {
    ...task,
    alerts: [
      { ...task.alerts[0]!, title: "M 5.8 - 42 km NE of Anamizu", magnitude: 5.8, severity: "moderate", distanceKm: 45, time: "2026-12-20T07:06:00.000Z" },
      { ...task.alerts[0]!, title: "M 7.5 - Noto Peninsula", magnitude: 7.5, distanceKm: 18, time: "2026-12-20T07:10:00.000Z" },
      { ...task.alerts[0]!, title: "M 4.6 - 15 km NNW of Anamizu", magnitude: 4.6, severity: "moderate", distanceKm: 9, time: "2026-12-20T07:28:00.000Z" },
    ],
  };

  it("puts the biggest first, and works out biggest, nearest and latest in code", () => {
    expect(rankAlerts(swarm.alerts).map((a) => a.magnitude)).toEqual([7.5, 5.8, 4.6]);
    const text = taskText(swarm);
    expect(text).toContain("- 3 alerts near Wajima.");
    expect(text).toContain("- Biggest: M 7.5 - Noto Peninsula, 18 km NE of Wajima");
    expect(text).toContain("- Nearest: M 4.6 - 15 km NNW of Anamizu, 9 km NE of Wajima");
    expect(text.indexOf("1. M 7.5")).toBeGreaterThan(-1); // the list starts with the biggest
  });

  it("writes the facts sections in code, leading with the biggest event", () => {
    const facts = factsSections(swarm);
    expect(facts).toContain("- **M 7.5 - Noto Peninsula** at 2026-12-20 07:10 UTC");
    expect(facts).toContain("- 3 alerts in total near Wajima");
    expect(facts).toContain("- The biggest was **18 km NE** of Wajima.");
    expect(facts).toContain("- The nearest was **9 km NE** (M 4.6 - 15 km NNW of Anamizu).");
    // A big swarm keeps only 25 copies, but the count must be the real one.
    expect(factsSections({ ...swarm, alertCount: 40 })).toContain("- 40 alerts in total near Wajima");
  });
});

describe("routing and progress labels", () => {
  it("stops calling tools at the cap", () => {
    const wants = { messages: [toolCall("get_weather", {}, "x")] };
    expect(routeAfterResearch({ ...wants, toolRounds: 0 })).toBe("tools");
    expect(routeAfterResearch({ ...wants, toolRounds: MAX_TOOL_ROUNDS })).toBe("gather");
    expect(routeAfterResearch({ messages: [new AIMessage("DONE")], toolRounds: 0 })).toBe("gather");
    expect(routeAfterCheck({ verdict: { pass: false, missing: [] }, writes: 1 })).toBe("write");
    expect(routeAfterCheck({ verdict: { pass: false, missing: [] }, writes: 2 })).not.toBe("write");
  });

  it("turns graph steps into friendly progress labels", () => {
    expect(progressLabels({ research: { messages: [toolCall("historical_quakes", {}, "a")] } })).toEqual(["Checking quake history…"]);
    expect(progressLabels({ gather: { fetched: ["get_weather"] } })).toEqual(["Checking the weather…", "Writing the briefing…"]);
    expect(progressLabels({ check: { verdict: { pass: true, missing: [] } } })).toEqual(["Briefing checked ✓"]);
    expect(progressLabels({ check: { verdict: { pass: false, missing: ["x"] } } })).toEqual(["The check found things to fix"]);
    expect(progressLabels({ write: { writes: 1 } })).toEqual(["Checking the briefing…"]);
    expect(progressLabels({ write: { writes: 2 } })).toEqual(["Rewrote it with fixes; checking again…"]);
  });
});
