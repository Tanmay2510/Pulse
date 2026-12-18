/**
 * INGEST-SERVICE (F2, F5): the shopper.
 * Every minute it asks USGS "any new earthquakes?", and every 10 minutes it asks NASA EONET
 * "which wildfires, storms, volcanoes… are active?". It cleans each one into a GeoEvent
 * and puts new or changed ones on the Kafka topic `geo.events.raw`.
 * Only one running copy polls at a time (the leader); others stand by.
 */
import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  EVENT_TYPES,
  type GeoEvent,
  TOPICS,
  createKafka,
  createLogger,
  createProducer,
  createRedis,
  createServiceApp,
  loadConfig,
  makeEnvelope,
  onShutdown,
  startHttpServer,
} from "@earth-pulse/common";
import { Leadership, redisLockStore } from "./leader";
import { SOURCES, redisHealthStore, sourceKey, toSourceHealth } from "./health";
import { createUsgsPoller } from "./poller";
import { createEonetPoller } from "./eonet-poller";
import { EONET_URL, USGS_FEED_BASE, geoEventSchema, type UsgsFeed } from "@earth-pulse/common";

const SERVICE = "ingest-service";
const config = loadConfig({
  INGEST_PORT: z.coerce.number().int().default(4002),
  USGS_POLL_SECONDS: z.coerce.number().int().min(30, "Please poll USGS no faster than every 30 s").default(60),
  USGS_FEED_BASE: z.url().default(USGS_FEED_BASE),
  EONET_POLL_MINUTES: z.coerce.number().int().min(5, "Please poll EONET no faster than every 5 minutes").default(10),
  EONET_URL: z.url().default(EONET_URL),
});
const logger = createLogger(SERVICE, config.LOG_LEVEL);

const LOCK_KEY = "lock:ingest:leader";
const LOCK_TTL_MS = 90_000;
const LOCK_RENEW_MS = 30_000;

async function fetchUsgs(feed: UsgsFeed): Promise<unknown> {
  const res = await fetch(`${config.USGS_FEED_BASE}/${feed}.geojson`, {
    signal: AbortSignal.timeout(15_000),
    headers: { accept: "application/geo+json", "user-agent": "earth-pulse-learning-project" },
  });
  if (!res.ok) throw new Error(`USGS answered HTTP ${res.status}`);
  return res.json();
}

async function fetchEonet(): Promise<unknown> {
  const res = await fetch(config.EONET_URL, {
    signal: AbortSignal.timeout(30_000),
    headers: { accept: "application/json", "user-agent": "earth-pulse-learning-project" },
  });
  if (!res.ok) throw new Error(`EONET answered HTTP ${res.status}`);
  return res.json();
}

const EONET_OPEN_KEY = "eonet:open";

async function main() {
  const redis = createRedis(config.REDIS_URL, logger);
  const kafka = createKafka({ clientId: SERVICE, brokers: config.KAFKA_BROKERS, logger });
  const admin = kafka.admin();
  await admin.connect();
  const producer = await createProducer(kafka);

  // Key = event id, so every version of the same event lands on the same partition, in order.
  const publish = (event: GeoEvent) =>
    producer.publish(TOPICS.geoEventsRaw, {
      key: event.id,
      value: makeEnvelope(EVENT_TYPES.geoEventUpserted, SERVICE, event),
    });
  const dedup = {
    seen: async (key: string) => (await redis.exists(key)) === 1,
    remember: async (key: string, ttl: number) => {
      await redis.set(key, "1", "EX", ttl);
    },
    forget: async (key: string) => {
      await redis.del(key);
    },
  };

  const poller = createUsgsPoller({ fetchFeed: fetchUsgs, publish, dedup, health: redisHealthStore(redis), logger });

  const eonet = createEonetPoller({
    fetchFeed: fetchEonet,
    publish,
    dedup,
    open: {
      async all() {
        const hash = await redis.hgetall(EONET_OPEN_KEY);
        const map = new Map<string, GeoEvent>();
        for (const [id, json] of Object.entries(hash)) {
          const parsed = geoEventSchema.safeParse(JSON.parse(json));
          if (parsed.success) map.set(id, parsed.data);
        }
        return map;
      },
      save: async (event) => {
        await redis.hset(EONET_OPEN_KEY, event.id, JSON.stringify(event));
      },
      remove: async (id) => {
        await redis.hdel(EONET_OPEN_KEY, id);
      },
    },
    health: redisHealthStore(redis),
    logger,
  });

  // --- The polling loop: only runs while we're the leader --------------------------------
  let backfilled = false; // first poll as leader fetches the whole last week (the globe can show 7 days)
  let failures = 0;
  let timer: NodeJS.Timeout | undefined;
  let eonetTimer: NodeJS.Timeout | undefined;
  let eonetFailures = 0;
  let stopped = false;

  const leadership = new Leadership({
    store: redisLockStore(redis),
    key: LOCK_KEY,
    owner: `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`,
    ttlMs: LOCK_TTL_MS,
    logger,
    onChange: (isLeader) => {
      if (isLeader) {
        backfilled = false;
        schedule(0);
        scheduleEonet(2_000);
      }
    },
  });

  function schedule(ms: number) {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(() => void pollLoop(), ms);
  }

  async function pollLoop() {
    if (!leadership.isLeader()) return; // onChange restarts us when we become leader
    const feed: UsgsFeed = backfilled ? "all_hour" : "all_week";
    try {
      await poller.pollOnce(feed);
      backfilled = true;
      failures = 0;
      schedule(config.USGS_POLL_SECONDS * 1000);
    } catch (error) {
      failures++;
      // Back off after failures: wait 2× the cadence, then 4×, … but never more than 5 minutes.
      const wait = Math.min(config.USGS_POLL_SECONDS * 1000 * 2 ** failures, 5 * 60_000);
      logger.warn({ err: (error as Error).message, retryInSeconds: Math.round(wait / 1000) }, "usgs poll failed");
      schedule(wait);
    }
  }

  // --- EONET loop: same idea, every 10 minutes ---------------------------------------------
  function scheduleEonet(ms: number) {
    clearTimeout(eonetTimer);
    if (!stopped) eonetTimer = setTimeout(() => void eonetLoop(), ms);
  }

  async function eonetLoop() {
    if (!leadership.isLeader()) return;
    const cadence = config.EONET_POLL_MINUTES * 60_000;
    try {
      await eonet.pollOnce();
      eonetFailures = 0;
      scheduleEonet(cadence);
    } catch (error) {
      eonetFailures++;
      // Retry sooner after a failure (1, 2, 4… minutes), but never slower than the normal cadence.
      const wait = Math.min(60_000 * 2 ** (eonetFailures - 1), cadence);
      logger.warn({ err: (error as Error).message, retryInSeconds: Math.round(wait / 1000) }, "eonet poll failed");
      scheduleEonet(wait);
    }
  }

  leadership.start(LOCK_RENEW_MS);

  // --- HTTP -------------------------------------------------------------------------------
  const app = createServiceApp({
    service: SERVICE,
    logger,
    checks: {
      redis: async () => {
        await redis.ping();
      },
      kafka: async () => {
        await admin.listTopics();
      },
    },
    routes: (app) => {
      // GET /sources -> health of every data feed (public, through the gateway as /api/sources)
      app.get("/sources", async (_req, res) => {
        const sources = await Promise.all(
          Object.entries(SOURCES).map(async ([name, { cadenceSeconds }]) =>
            toSourceHealth(name, await redis.hgetall(sourceKey(name)), cadenceSeconds),
          ),
        );
        res.json({ sources, leader: leadership.isLeader() });
      });
    },
  });

  const server = await startHttpServer(app, config.INGEST_PORT, logger);
  onShutdown(logger, async () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(eonetTimer);
    await leadership.stop(); // hand the lock back so another copy can take over at once
    server.close();
    await producer.disconnect();
    await admin.disconnect();
    redis.disconnect();
  });
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "could not start. Is `npm run infra:up` running and is .env filled in?");
  process.exit(1);
});
