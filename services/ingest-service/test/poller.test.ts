import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { createLogger, type GeoEvent } from "@earth-pulse/common";
import { createUsgsPoller, type DedupStore, type HealthStore } from "../src/poller";
import { redisHealthStore, sourceKey, toSourceHealth } from "../src/health";
import { Leadership, type LockStore } from "../src/leader";

const feed = JSON.parse(readFileSync(new URL("../../../packages/common/test/fixtures/usgs-feed.json", import.meta.url), "utf8"));
const logger = createLogger("test", "silent", false);

function setup(fetchFeed: () => Promise<unknown> = async () => feed) {
  const published: GeoEvent[] = [];
  const keys = new Set<string>();
  const health: Record<string, string> = {};
  const dedup: DedupStore = {
    seen: async (key) => keys.has(key),
    remember: async (key) => void keys.add(key),
  };
  const healthStore: HealthStore = {
    pollStarted: async (_s, at) => void (health.lastPollAt = at.toISOString()),
    pollSucceeded: async (_s, at, count, emitted) => {
      Object.assign(health, { lastOkAt: at.toISOString(), lastCount: String(count), lastError: "" });
      health.emittedTotal = String(Number(health.emittedTotal ?? 0) + emitted);
    },
    pollFailed: async (_s, at, error) => void (health.lastError = `${at.toISOString()} ${error}`),
  };
  const poller = createUsgsPoller({
    fetchFeed,
    publish: async (event) => void published.push(event),
    dedup,
    health: healthStore,
    logger,
  });
  return { poller, published, keys, health };
}

describe("USGS poller", () => {
  it("publishes every earthquake once and skips the rest", async () => {
    const { poller, published } = setup();
    const result = await poller.pollOnce("all_hour");

    expect(result).toEqual({ feed: "all_hour", fetched: 5, published: 3, unchanged: 0, skipped: 2 });
    expect(published.map((e) => e.id)).toEqual(["usgs:aka2026yyxvvc", "usgs:us7000test", "usgs:us7000nomag"]);
  });

  it("publishes nothing new when the same feed is polled again", async () => {
    const { poller, published } = setup();
    await poller.pollOnce("all_hour");
    const again = await poller.pollOnce("all_hour");

    expect(again.published).toBe(0);
    expect(again.unchanged).toBe(3);
    expect(published).toHaveLength(3);
  });

  it("publishes a quake again when USGS revises it", async () => {
    let current = feed;
    const { poller, published } = setup(async () => current);
    await poller.pollOnce("all_hour");

    const revised = structuredClone(feed);
    revised.features[1].properties.mag = 6.5;
    revised.features[1].properties.updated += 60_000;
    current = revised;
    const result = await poller.pollOnce("all_hour");

    expect(result.published).toBe(1);
    expect(published.at(-1)).toMatchObject({ id: "usgs:us7000test", magnitude: 6.5 });
  });

  it("records health: success counts, then the error when USGS is down", async () => {
    let fail = false;
    const { poller, health } = setup(async () => {
      if (fail) throw new Error("USGS answered HTTP 503");
      return feed;
    });
    await poller.pollOnce("all_hour");
    expect(health).toMatchObject({ lastCount: "5", emittedTotal: "3", lastError: "" });

    fail = true;
    await expect(poller.pollOnce("all_hour")).rejects.toThrow(/503/);
    expect(health.lastError).toMatch(/503/);
  });

  it("refuses something that isn't a USGS feed", async () => {
    const { poller, health } = setup(async () => ({ not: "geojson" }));
    await expect(poller.pollOnce("all_hour")).rejects.toThrow();
    expect(health.lastError).toMatch(/GeoJSON/);
  });
});

describe("source health", () => {
  const now = Date.parse("2026-12-18T12:00:00.000Z");
  it("is healthy when the last good poll is recent (within 3× the cadence)", () => {
    const h = toSourceHealth("usgs", { lastOkAt: "2026-12-18T11:58:00.000Z", lastCount: "8", emittedTotal: "40" }, 60, now);
    expect(h).toMatchObject({ name: "usgs", healthy: true, lastCount: 8, emittedTotal: 40 });
  });
  it("is unhealthy when the last good poll is too old or never happened", () => {
    expect(toSourceHealth("usgs", { lastOkAt: "2026-12-18T11:50:00.000Z" }, 60, now).healthy).toBe(false);
    expect(toSourceHealth("usgs", {}, 60, now)).toMatchObject({ healthy: false, status: "waiting", lastOkAt: null, emittedTotal: 0 });
    expect(toSourceHealth("usgs", { lastOkAt: "2026-12-18T11:50:00.000Z" }, 60, now).status).toBe("stale");
  });

  it("F12: a failed LATEST poll shows at once, even if the last good one is recent (e.g. network off)", () => {
    const h = toSourceHealth("usgs", { lastOkAt: "2026-12-18T11:59:00.000Z", lastError: "2026-12-18T12:00:00.000Z fetch failed" }, 60, now);
    expect(h).toMatchObject({ status: "failing", healthy: false, cadenceSeconds: 60 });
    expect(toSourceHealth("usgs", { lastOkAt: "2026-12-18T11:59:30.000Z", lastError: "" }, 60, now).status).toBe("ok"); // cleared by a good poll
  });
});

describe("leader election", () => {
  let holder: { owner: string; expires: number } | null;
  let clock: number;
  const store: LockStore = {
    acquire: async (_k, owner, ttl) => {
      if (holder && holder.expires > clock) return false;
      holder = { owner, expires: clock + ttl };
      return true;
    },
    renew: async (_k, owner, ttl) => {
      if (!holder || holder.owner !== owner || holder.expires <= clock) return false;
      holder.expires = clock + ttl;
      return true;
    },
    release: async (_k, owner) => {
      if (holder?.owner === owner) holder = null;
    },
  };
  const make = (owner: string) => new Leadership({ store, key: "lock", owner, ttlMs: 90_000, logger });

  beforeEach(() => {
    holder = null;
    clock = 0;
  });

  it("lets only one of two copies lead", async () => {
    const a = make("a");
    const b = make("b");
    expect(await a.tick()).toBe(true);
    expect(await b.tick()).toBe(false);
    clock += 30_000;
    expect(await a.tick()).toBe(true); // renewed
    expect(await b.tick()).toBe(false);
  });

  it("hands over when the leader stops (released) or dies (lock expires)", async () => {
    const a = make("a");
    const b = make("b");
    await a.tick();
    await a.stop();
    expect(await b.tick()).toBe(true);

    const c = make("c");
    clock += 91_000; // b "crashed" and never renewed
    expect(await c.tick()).toBe(true);
  });

  it("steps down if it can't reach the lock store", async () => {
    const flaky = new Leadership({
      store: { ...store, renew: async () => Promise.reject(new Error("redis down")) },
      key: "lock",
      owner: "x",
      ttlMs: 90_000,
      logger,
    });
    expect(await flaky.tick()).toBe(true);
    expect(await flaky.tick()).toBe(false);
  });
});

describe("the Redis health store (F13 coverage)", () => {
  /** A pretend Redis: just enough of hset / multi / hincrby to record what the store writes. */
  function fakeRedis() {
    const hashes: Record<string, Record<string, string>> = {};
    const hset = (key: string, a: string | Record<string, string>, b?: string) => {
      hashes[key] ??= {};
      Object.assign(hashes[key], typeof a === "string" ? { [a]: b! } : a);
    };
    const tx = {
      hset: (k: string, v: Record<string, string>) => (hset(k, v), tx),
      hincrby: (k: string, f: string, n: number) => ((hashes[k] ??= {}), (hashes[k][f] = String(Number(hashes[k][f] ?? 0) + n)), tx),
      exec: async () => [],
    };
    return { hashes, redis: { hset: async (k: string, a: string | Record<string, string>, b?: string) => hset(k, a, b), multi: () => tx } };
  }

  it("records polls, clears the error on success, and counts what was sent", async () => {
    const { hashes, redis } = fakeRedis();
    const store = redisHealthStore(redis as never);
    const at = new Date("2026-12-18T12:00:00.000Z");
    await store.pollStarted("usgs", at);
    await store.pollFailed("usgs", at, "fetch failed");
    expect(toSourceHealth("usgs", hashes["source:usgs"]!, 60, at.getTime()).status).toBe("failing");
    await store.pollSucceeded("usgs", at, 12, 3);
    await store.pollSucceeded("usgs", at, 12, 2);
    expect(hashes["source:usgs"]).toMatchObject({ lastPollAt: at.toISOString(), lastOkAt: at.toISOString(), lastCount: "12", lastError: "", emittedTotal: "5" });
    expect(toSourceHealth("usgs", hashes["source:usgs"]!, 60, at.getTime()).status).toBe("ok");
    expect(sourceKey("eonet")).toBe("source:eonet");
  });
});
