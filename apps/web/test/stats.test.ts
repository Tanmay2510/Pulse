import { describe, expect, it } from "vitest";
import { DAY_MS, PLAY_DURATION_MS, advance, countUpTo, crossed, dayRange, eventsUpTo, offsetLabel } from "../src/earth/playback";
import { categoryRows } from "../src/stats/api";

const now = Date.parse("2026-12-20T14:37:42.000Z");
const range = dayRange(now);
const at = (iso: string) => ({ id: iso, time: iso });

describe("the 24-hour timeline (F12)", () => {
  it("covers the last 24 hours, ending at the current minute", () => {
    expect(new Date(range.end).toISOString()).toBe("2026-12-20T14:37:00.000Z");
    expect(range.end - range.start).toBe(DAY_MS);
  });

  it("shows only events that have happened by the playhead", () => {
    const events = [at("2026-12-19T10:00:00.000Z"), at("2026-12-19T20:00:00.000Z"), at("2026-12-20T09:00:00.000Z")];
    const playhead = Date.parse("2026-12-20T00:00:00.000Z");
    expect(eventsUpTo(events, range, playhead).map((e) => e.id)).toEqual(["2026-12-19T20:00:00.000Z"]); // the first is older than 24 h
    expect(eventsUpTo(events, range, range.end)).toHaveLength(2);
  });

  it("counts how many sorted events have happened, by binary search", () => {
    const sorted = ["01", "02", "02", "05"].map((h) => at(`2026-12-20T${h}:00:00.000Z`));
    const t = (h: string) => Date.parse(`2026-12-20T${h}:00:00.000Z`);
    expect(countUpTo(sorted, t("00"))).toBe(0);
    expect(countUpTo(sorted, t("02"))).toBe(3); // "up to and including"
    expect(countUpTo(sorted, t("04"))).toBe(3);
    expect(countUpTo(sorted, t("06"))).toBe(4);
    expect(countUpTo([], t("06"))).toBe(0);
  });

  it("ripples each event once, as the playhead passes it", () => {
    const events = [at("2026-12-20T01:00:00.000Z"), at("2026-12-20T02:00:00.000Z")];
    const t = (iso: string) => Date.parse(iso);
    expect(crossed(events, t("2026-12-20T00:30:00.000Z"), t("2026-12-20T01:00:00.000Z")).map((e) => e.id)).toEqual(["2026-12-20T01:00:00.000Z"]);
    expect(crossed(events, t("2026-12-20T01:00:00.000Z"), t("2026-12-20T01:30:00.000Z"))).toEqual([]); // not twice
    expect(crossed(events, t("2026-12-20T03:00:00.000Z"), t("2026-12-20T00:00:00.000Z"))).toEqual([]); // dragging back: none
  });

  it("plays the whole day in about 20 seconds, then stops at the end", () => {
    let state = { playhead: range.start, done: false };
    let frames = 0;
    while (!state.done) {
      state = advance(state.playhead, 1000 / 60, range); // 60 frames a second
      frames++;
    }
    expect(frames / 60).toBeCloseTo(PLAY_DURATION_MS / 1000, 0);
    expect(state.playhead).toBe(range.end);
    // A hidden tab can pause for seconds: it doesn't jump ahead by more than one short step.
    expect(advance(range.start, 60_000, range).playhead - range.start).toBeLessThan(DAY_MS / 50);
  });

  it("labels the time before now", () => {
    expect(offsetLabel(range.end, range.end)).toBe("now");
    expect(offsetLabel(range.end - (3 * 60 + 45) * 60_000, range.end)).toBe("−3 h 45 min");
    expect(offsetLabel(range.end - 2 * 3600_000, range.end)).toBe("−2 h");
    expect(offsetLabel(range.end - 5 * 60_000, range.end)).toBe("−5 min");
  });
});

describe("stats page helpers", () => {
  it("orders category bars biggest first, with friendly labels", () => {
    const rows = categoryRows({ wildfires: 20, earthquakes: 275, seaLakeIce: 20 }, (c) => ({ earthquakes: "Earthquakes", wildfires: "Wildfires", seaLakeIce: "Sea & lake ice" })[c] ?? c);
    expect(rows.map((r) => r.label)).toEqual(["Earthquakes", "Sea & lake ice", "Wildfires"]);
  });
});
