import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createLogger, type GeoEvent } from "@earth-pulse/common";
import { createEonetPoller, type OpenEventStore } from "../src/eonet-poller";
import type { HealthStore } from "../src/poller";

const feed = JSON.parse(readFileSync(new URL("../../../packages/common/test/fixtures/eonet-feed.json", import.meta.url), "utf8"));
const logger = createLogger("test", "silent", false);

/** An EONET poller wired to in-memory fakes instead of Redis and Kafka. */
function setup(initialFeed: unknown = feed) {
  let current = initialFeed;
  const published: GeoEvent[] = [];
  const keys = new Set<string>();
  const open = new Map<string, GeoEvent>();
  const health: Record<string, string> = {};
  const openStore: OpenEventStore = {
    all: async () => new Map(open),
    save: async (event) => void open.set(event.id, event),
    remove: async (id) => void open.delete(id),
  };
  const healthStore: HealthStore = {
    pollStarted: async () => {},
    pollSucceeded: async (_s, at) => void (health.lastOkAt = at.toISOString()),
    pollFailed: async (_s, _at, error) => void (health.lastError = error),
  };
  const poller = createEonetPoller({
    fetchFeed: async () => current,
    publish: async (event) => void published.push(event),
    dedup: {
      seen: async (key) => keys.has(key),
      remember: async (key) => void keys.add(key),
      forget: async (key) => void keys.delete(key),
    },
    open: openStore,
    health: healthStore,
    logger,
  });
  return { poller, published, open, health, setFeed: (f: unknown) => (current = f) };
}

const withoutVolcano = { events: feed.events.filter((e: { id: string }) => e.id !== "EONET_27010") };

describe("EONET poller", () => {
  it("publishes each natural event once, skipping EONET quakes and broken entries", async () => {
    const { poller, published, open } = setup();
    const result = await poller.pollOnce();

    expect(result).toEqual({ fetched: 6, published: 4, unchanged: 0, skipped: 2, closed: 0 });
    expect(published.map((e) => e.id).sort()).toEqual(
      ["eonet:EONET_27010", "eonet:EONET_27088", "eonet:EONET_27297", "eonet:EONET_TEST_POLY"].sort(),
    );
    expect(open.size).toBe(4); // remembered as open
  });

  it("publishes nothing new when nothing changed", async () => {
    const { poller } = setup();
    await poller.pollOnce();
    expect(await poller.pollOnce()).toMatchObject({ published: 0, unchanged: 4, closed: 0 });
  });

  it("publishes a storm again when NASA adds a position, with the longer track", async () => {
    const { poller, published, setFeed } = setup();
    await poller.pollOnce();

    const next = structuredClone(feed);
    const storm = next.events.find((e: { id: string }) => e.id === "EONET_27088");
    storm.geometry.push({ magnitudeValue: 55, magnitudeUnit: "kts", date: "2026-12-12T18:00:00Z", type: "Point", coordinates: [-169, -7.9] });
    setFeed(next);

    expect(await poller.pollOnce()).toMatchObject({ published: 1, unchanged: 3 });
    const update = published.at(-1)!;
    expect(update.id).toBe("eonet:EONET_27088");
    expect(update.track).toHaveLength(5);
    expect(update.magnitude).toBe(55);
  });

  it("publishes an event once as closed when it disappears from the open list", async () => {
    const { poller, published, open, setFeed } = setup();
    await poller.pollOnce();
    setFeed(withoutVolcano);

    expect(await poller.pollOnce()).toMatchObject({ closed: 1 });
    const closed = published.at(-1)!;
    expect(closed).toMatchObject({ id: "eonet:EONET_27010", status: "closed" });
    expect(open.has("eonet:EONET_27010")).toBe(false);

    // Not closed again on the next poll.
    expect(await poller.pollOnce()).toMatchObject({ closed: 0, published: 0 });
  });

  it("re-opens an event that comes back after being closed", async () => {
    const { poller, published, setFeed } = setup();
    await poller.pollOnce();
    setFeed(withoutVolcano);
    await poller.pollOnce();
    setFeed(feed);

    expect(await poller.pollOnce()).toMatchObject({ published: 1 });
    expect(published.at(-1)).toMatchObject({ id: "eonet:EONET_27010", status: "open" });
  });

  it("doesn't close everything when NASA returns an empty list (probably a hiccup)", async () => {
    const { poller, open, setFeed } = setup();
    await poller.pollOnce();
    setFeed({ events: [] });

    expect(await poller.pollOnce()).toMatchObject({ fetched: 0, closed: 0 });
    expect(open.size).toBe(4);
  });

  it("records a failure when the answer isn't EONET JSON", async () => {
    const { poller, health, setFeed } = setup();
    setFeed({ hello: "world" });
    await expect(poller.pollOnce()).rejects.toThrow(/EONET/);
    expect(health.lastError).toMatch(/EONET/);
  });
});
