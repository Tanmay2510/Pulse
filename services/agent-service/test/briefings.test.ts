import { Types } from "mongoose";
import { approvalToApi, briefingToApi } from "../src/briefings";
import { describe, expect, it } from "vitest";
import type { Alert } from "@earth-pulse/common";
import { DISCLAIMER, combineVerdicts, finalizeReport, parseGraderReply, ruleCheck, sourcesFor } from "../src/agent/rubric";
import { clip, eventsText, historyText, summarizeHistory, weatherText } from "../src/agent/summaries";
import { createTools } from "../src/agent/tools";
import { dailyKey, debounceKey, shouldBrief, snapshotOf, summaryLine, worse } from "../src/briefings";

const GOOD = `## What happened
A M7.5 quake (https://earthquake.usgs.gov/x).
## How close it is
20 km NE of Wajima.
## How unusual this is here
14 quakes of M5+ since 1996.
## Weather and air right now
Wind 20 km/h.
## What you can do
Follow your official local agencies.
This is not an official warning.`;

describe("rule check (the part a small model can't fool)", () => {
  const input = { placeName: "Wajima", hasHistory: true, hasWeather: true };

  it("passes a complete briefing", () => {
    expect(ruleCheck(GOOD, input)).toEqual({ pass: true, missing: [] });
  });

  it("names exactly what's missing", () => {
    const r = ruleCheck("A quake happened near Wajima.", input);
    expect(r.pass).toBe(false);
    expect(r.missing).toEqual([
      'the note "This is not an official warning"',
      "the distance from the place in km",
      "practical steps that point to official agencies",
      "historical context using the real numbers from the quake history",
      "what the current weather or air quality means",
    ]);
  });

  it("only asks for history and weather if we actually have them", () => {
    const noHistory = GOOD.replace("14 quakes of M5+ since 1996.", "");
    expect(ruleCheck(noHistory, { ...input, hasHistory: false }).pass).toBe(true);
    expect(ruleCheck(noHistory, input).pass).toBe(false);
  });
});

describe("the model's review", () => {
  it("reads JSON even with extra words around it", () => {
    expect(parseGraderReply('Sure! {"pass": false, "missing": ["a link"]} Hope that helps')).toEqual({ pass: false, missing: ["a link"] });
    expect(parseGraderReply('{"pass": true}')).toEqual({ pass: true, missing: [] });
  });

  it("ignores answers that aren't valid", () => {
    expect(parseGraderReply("Looks good to me!")).toBeNull();
    expect(parseGraderReply('{"pass": "yes"}')).toBeNull();
    expect(parseGraderReply("{not json}")).toBeNull();
  });

  it("passes only if the rules pass AND the model agrees (or didn't answer)", () => {
    const ok = { pass: true, missing: [] };
    expect(combineVerdicts(ok, null)).toEqual(ok);
    expect(combineVerdicts(ok, { pass: false, missing: ["invented numbers"] })).toEqual({ pass: false, missing: ["invented numbers"] });
    expect(combineVerdicts({ pass: false, missing: ["a link"] }, ok)).toEqual({ pass: false, missing: ["a link"] });
  });

  it("always ends with exactly one disclaimer, after the sources, and flags a failed check", () => {
    expect(finalizeReport("Hi", { pass: true, missing: [] })).toBe(`Hi\n\n${DISCLAIMER}`);
    const withSources = finalizeReport(GOOD, { pass: true, missing: [] }, ["[USGS](https://usgs.gov)"]);
    expect(withSources.match(/not an official warning/gi)).toHaveLength(1); // the model's copy is replaced, not doubled
    expect(withSources.indexOf("## Sources")).toBeLessThan(withSources.indexOf("not an official warning"));
    expect(withSources.endsWith(DISCLAIMER)).toBe(true);
    expect(finalizeReport("Hi", { pass: false, missing: ["unsupported: 200 km"] })).toContain("The checker flagged: unsupported: 200 km");
  });

  it("builds the sources list in code, from real URLs", () => {
    const alerts = [
      { title: "M 7.5 - Noto [main]", url: "https://earthquake.usgs.gov/a" },
      { title: "M 5.8 - Anamizu", url: "https://earthquake.usgs.gov/a" }, // same link: listed once
      { title: "No link" },
    ];
    expect(sourcesFor(alerts, ["historical_quakes", "get_weather"])).toEqual([
      "[M 7.5 - Noto main](https://earthquake.usgs.gov/a)",
      "[USGS earthquake catalog](https://earthquake.usgs.gov/earthquakes/search/)",
      "[Weather and air quality: Open-Meteo](https://open-meteo.com/)",
    ]);
    expect(sourcesFor([], [])).toEqual([]);
  });
});

describe("tool summaries (short facts for a small model)", () => {
  const usgs = {
    features: [
      { properties: { mag: 7.5, place: "Noto Peninsula", time: Date.parse("2024-01-01T07:10:00Z") } },
      { properties: { mag: 6.2, place: "Noto Peninsula", time: Date.parse("2007-03-25T00:41:00Z") } },
      { properties: { mag: 5.1, place: "Sea of Japan", time: Date.parse("1999-05-01T00:00:00Z") } },
      { properties: { mag: null, place: "?", time: 0 } },
      { bad: true },
    ],
  };

  it("summarises the USGS archive by size, decade and the largest quakes", () => {
    const h = summarizeHistory(usgs, { years: 30, radiusKm: 200, minMagnitude: 5 });
    expect(h.total).toBe(3);
    expect(h.byBand).toEqual({ "M7+": 1, "M6–6.9": 1, "M5–5.9": 1 });
    expect(h.byDecade).toEqual({ "2020s": 1, "2000s": 1, "1990s": 1 });
    expect(h.largest[0]).toEqual({ magnitude: 7.5, place: "Noto Peninsula", date: "2024-01-01" });
    const text = historyText(h);
    expect(text).toContain("3 quakes");
    expect(text).toContain("M7.5 Noto Peninsula (2024-01-01)");
    expect(text).toContain("https://earthquake.usgs.gov");
  });

  it("says so plainly when there's no history", () => {
    expect(historyText(summarizeHistory({ features: [] }, { years: 30, radiusKm: 200, minMagnitude: 5 }))).toBe(
      "No quakes of M5+ within 200 km in the last 30 years (USGS).",
    );
  });

  it("writes weather and events briefly, and clips long text", () => {
    expect(weatherText({ temperatureC: 4, windKmh: 20, gustKmh: 35, precipitationMm: 0 })).toBe(
      "Now: temperature 4 °C, wind 20 km/h (gusts 35 km/h), precipitation 0 mm in the last 15 min. Source: https://open-meteo.com/",
    );
    expect(weatherText({ usAqi: 42, pm25: 9.1 })).toContain("US AQI 42 (PM2.5 9.1 µg/m³)");
    expect(eventsText([{ title: "M 5.2 aftershock", time: "2026-12-20T07:30:00Z", distanceKm: 12.4 }])).toBe("- M 5.2 aftershock (2026-12-20 07:30 UTC, 12 km away)");
    expect(eventsText([])).toBe("No other events found.");
    expect(clip("x".repeat(2000), 100)).toHaveLength(100 + "\n…(cut short)".length);
  });
});

describe("tools", () => {
  it("offers six tools with clear names", () => {
    const tools = createTools({
      searchEvents: async () => "",
      getEvent: async () => "",
      historicalQuakes: async () => "",
      getWeather: async () => "",
      getAirQuality: async () => "",
      getUserPlaces: async () => "",
      addWatchedPlace: async () => ({ id: "", name: "" }),
    });
    // add_watched_place is NOT a runnable tool: it only goes through the approval step (F10).
    expect(tools.map((t) => t.name)).toEqual(["search_events", "get_event", "historical_quakes", "get_weather", "get_air_quality", "get_user_places"]);
  });
});

describe("starting a briefing", () => {
  const alert = (severity: Alert["event"]["severity"]): Alert => ({
    id: "a1",
    userId: "u1",
    placeId: "p1",
    placeName: "Wajima",
    eventId: "usgs:x",
    event: { title: "M 5.4 - Noto", category: "earthquakes", severity, magnitude: 5.4, time: "2026-12-20T07:00:00.000Z", location: { lon: 137, lat: 37 } },
    distanceKm: 20,
    bearing: "NE",
    reason: "match",
    read: false,
    createdAt: "2026-12-20T07:00:01.000Z",
  });

  it("only briefs alerts that are moderate or worse", () => {
    expect(shouldBrief(alert("minor"))).toBe(false);
    expect(shouldBrief(alert("moderate"))).toBe(true);
    expect(shouldBrief(alert("extreme"))).toBe(true);
  });

  it("uses one debounce key per place and one counter per day", () => {
    expect(debounceKey("p1")).toBe("debounce:briefing:p1");
    expect(dailyKey(new Date("2026-12-20T23:59:00Z"))).toBe("agent:daily:2026-12-20");
  });

  it("keeps a short copy of the alert, and the worst severity", () => {
    expect(snapshotOf(alert("moderate"))).toMatchObject({ title: "M 5.4 - Noto", distanceKm: 20, bearing: "NE", eventId: "usgs:x", magnitude: 5.4, lat: 37, lon: 137 });
    expect(worse("moderate", "extreme")).toBe("extreme");
    expect(worse("severe", "moderate")).toBe("severe");
  });

  it("makes a clean one-line summary from code-written facts too", () => {
    expect(summaryLine("## What happened\n- **[Replay] M 7.5 - Noto** at 2026-12-20 07:54 UTC ([details](https://x.y)).")).toBe(
      "[Replay] M 7.5 - Noto at 2026-12-20 07:54 UTC.",
    );
  });

  it("makes a one-line summary from the report", () => {
    expect(summaryLine("## What happened\nA M7.5 quake struck the **Noto Peninsula** at 16:10.\n## Next")).toBe("A M7.5 quake struck the Noto Peninsula at 16:10.");
  });
});

describe("briefings as the API shows them (F13 coverage)", () => {
  const at = new Date("2026-12-20T09:00:00.000Z");
  const approval = {
    toolCallId: "call-1",
    name: "add_watched_place" as const,
    input: { name: "Aftershocks: Noto", lat: 37.49, lon: 137.27, radius_km: 100 },
    description: "Add …",
    status: "allowed" as const,
    result: "Added to My Places.",
    placeId: "p9",
    createdAt: at,
    decidedAt: at,
    resolvedAt: at,
  };

  it("turns dates into ISO strings and keeps approvals (without internal fields)", () => {
    const api = briefingToApi({
      _id: new Types.ObjectId("6b27962d85312160e0eb186a"),
      userId: "u1",
      placeId: "p1",
      placeName: "Wajima",
      alertIds: ["a1"],
      eventIds: ["usgs:x"],
      alerts: [],
      severity: "extreme",
      status: "done",
      progress: [{ at, label: "Queued" }],
      report: "## What happened",
      threadId: "t",
      usage: { inputTokens: 1, outputTokens: 2 },
      model: "ollama:qwen2.5:3b",
      read: false,
      runAfter: at,
      createdAt: at,
      completedAt: null,
      error: null,
      approvals: [approval],
    });
    expect(api).toMatchObject({ id: "6b27962d85312160e0eb186a", status: "done", completedAt: null, progress: [{ at: "2026-12-20T09:00:00.000Z", label: "Queued" }] });
    expect(api.approvals[0]).toEqual({ ...approval, createdAt: "2026-12-20T09:00:00.000Z", decidedAt: "2026-12-20T09:00:00.000Z", resolvedAt: undefined });
    expect("resolvedAt" in api.approvals[0]!).toBe(false);
    expect(approvalToApi({ ...approval, status: "pending", decidedAt: null }).decidedAt).toBeNull();
  });

  it("falls back to a friendly summary when the report has no real sentence", () => {
    expect(summaryLine("## What happened\n\n## Next")).toBe("Your briefing is ready.");
  });
});
