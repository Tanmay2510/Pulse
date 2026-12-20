import { describe, expect, it } from "vitest";
import { applyDecision, type Briefing } from "../src/briefings/api";

const approval = {
  toolCallId: "call-1",
  name: "add_watched_place" as const,
  input: { name: "Aftershocks: Noto", lat: 37.49, lon: 137.27, radius_km: 100 },
  description: "Add …",
  status: "pending" as const,
  result: null,
  placeId: null,
  createdAt: "2026-12-20T08:00:00.000Z",
  decidedAt: null,
};
const briefing = (id: string, approvals: Briefing["approvals"]) => ({ id, status: "waiting", approvals }) as unknown as Briefing;

describe("approval answers (F10)", () => {
  it("shows the answer on the right approval only", () => {
    const list = [briefing("b1", [approval]), briefing("b2", [])];
    const next = applyDecision(list, "call-1", "allowed", "Added to My Places.");
    expect(next[0]!.approvals[0]).toMatchObject({ status: "allowed", result: "Added to My Places." });
    expect(next[1]).toBe(list[1]); // untouched briefings keep their identity (no needless re-render)
    expect(applyDecision(list, "nope", "denied")).toEqual(list);
  });
});
