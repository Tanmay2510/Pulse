import { describe, expect, it } from "vitest";
import { appLinkPath, chatUrlTransform, parseAppLink, parseAtParam } from "../src/chat/links";
import { withMessage, type Chat } from "../src/chat/api";

describe("app links in chat answers (F11)", () => {
  it("reads each kind of link", () => {
    expect(parseAppLink("event://usgs:us6000m0xl")).toEqual({ kind: "event", id: "usgs:us6000m0xl" });
    expect(parseAppLink("geo://37.49,137.27")).toEqual({ kind: "geo", lat: 37.49, lon: 137.27 });
    expect(parseAppLink("geo://37.49, 137.27/")).toEqual({ kind: "geo", lat: 37.49, lon: 137.27 });
    expect(parseAppLink("place://6b279965d088221b28d9d68e")).toEqual({ kind: "place", id: "6b279965d088221b28d9d68e" });
    expect(parseAppLink("briefing://b1")).toEqual({ kind: "briefing", id: "b1" });
    expect(parseAppLink("EVENT://replay:noto-2024:us6000m0xl")).toEqual({ kind: "event", id: "replay:noto-2024:us6000m0xl" });
  });

  it("refuses broken or unknown links", () => {
    for (const bad of ["https://usgs.gov", "geo://95,10", "geo://abc,1", "geo://1", "event://", "event://<script>", "javascript:alert(1)", undefined, ""]) {
      expect(parseAppLink(bad)).toBeNull();
    }
  });

  it("sends each link to the right screen", () => {
    expect(appLinkPath({ kind: "event", id: "usgs:x" })).toBe("/?event=usgs%3Ax");
    expect(appLinkPath({ kind: "geo", lat: 37.4912, lon: 137.2 })).toBe("/?at=37.491,137.200");
    expect(appLinkPath({ kind: "place", id: "p1" })).toBe("/?place=p1");
    expect(appLinkPath({ kind: "briefing", id: "b1" })).toBe("/briefings?id=b1");
    expect(parseAtParam("37.491,137.200")).toEqual({ lat: 37.491, lon: 137.2 });
    expect(parseAtParam("nope")).toBeNull();
  });

  it("keeps our links through the markdown safety filter, still blocking javascript:", () => {
    expect(chatUrlTransform("event://usgs:x")).toBe("event://usgs:x");
    expect(chatUrlTransform("https://usgs.gov")).toBe("https://usgs.gov");
    expect(chatUrlTransform("javascript:alert(1)")).toBe("");
  });
});

describe("chat messages", () => {
  const chat = { id: "c1", title: "t", status: "running", lastMessage: "", messageCount: 1, createdAt: "", updatedAt: "", approvals: [], messages: [{ id: "m1", role: "user", text: "hi", at: "1" }] } as Chat;
  it("adds a finished answer once, even if it arrives twice", () => {
    const answer = { id: "c1:1", role: "assistant" as const, text: "Hello", at: "2" };
    const once = withMessage(chat, answer, "idle");
    const twice = withMessage(once, answer, "idle");
    expect(twice.messages.map((m) => m.id)).toEqual(["m1", "c1:1"]);
    expect(twice).toMatchObject({ status: "idle", messageCount: 2, lastMessage: "Hello" });
  });
});
