/**
 * EVENT-SERVICE (F2): the librarian.
 * Reads every GeoEvent from Kafka, files it in MongoDB (with its revision history),
 * keeps fast lookups in Redis, tells browsers about it live, and answers
 * "what happened (near here)?" through its API.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  TOPICS,
  connectMongo,
  createKafka,
  createLogger,
  createProducer,
  createRedis,
  createServiceApp,
  geoEventSchema,
  loadConfig,
  notFound,
  onShutdown,
  parsePayload,
  pingMongo,
  requireInternal,
  runConsumer,
  startHttpServer,
} from "@earth-pulse/common";
import { eventModel } from "./model";
import { saveEvent } from "./store";
import { migrateViews, trimViews, updateViews } from "./views";
import { listQuerySchema, mongoFilter, nearQuerySchema, toApi } from "./logic";

const SERVICE = "event-service";
const config = loadConfig({
  EVENT_PORT: z.coerce.number().int().default(4004),
});
const logger = createLogger(SERVICE, config.LOG_LEVEL);

const CACHE_SECONDS = 15;

async function main() {
  const mongo = await connectMongo(config.MONGO_URL, "ep_events", logger);
  const Event = await eventModel(mongo);
  const redis = createRedis(config.REDIS_URL, logger);
  const kafka = createKafka({ clientId: SERVICE, brokers: config.KAFKA_BROKERS, logger });
  const admin = kafka.admin();
  await admin.connect();
  const producer = await createProducer(kafka); // used for the dead-letter topic

  /** Short-lived cache for list queries, so 100 open browsers don't mean 100 database queries. */
  async function cached<T>(name: string, params: unknown, load: () => Promise<T>): Promise<T> {
    const key = `cache:events:${createHash("sha1").update(name + JSON.stringify(params)).digest("hex")}`;
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit) as T;
    const value = await load();
    await redis.set(key, JSON.stringify(value), "EX", CACHE_SECONDS);
    return value;
  }

  const migrated = await migrateViews(redis);
  if (migrated) logger.info({ migrated }, "moved active-event view to until:events:active");
  await trimViews(redis, Date.now());

  // --- Kafka: file every event ------------------------------------------------------------
  const consumer = await runConsumer({
    kafka,
    redis,
    producer,
    logger,
    groupId: "event-store",
    topics: [TOPICS.geoEventsRaw],
    fromBeginning: true, // a brand-new database catches up on everything still in the topic
    onEvent: async (envelope) => {
      const event = parsePayload(envelope, geoEventSchema);
      const now = new Date();
      const { plan, doc } = await saveEvent(Event, event, now);
      if (plan.kind === "stale" || plan.kind === "touch") return;

      await updateViews(redis, event, now.getTime());
      if (doc) {
        // Tell every open browser (the gateway forwards live:global to Socket.IO room "global").
        await redis.publish("live:global", JSON.stringify({ event: "event:upserted", data: toApi(doc) }));
      }
      logger.debug({ id: event.id, plan: plan.kind, revised: Boolean(plan.revision) }, "event stored");
    },
  });

  // --- HTTP API ---------------------------------------------------------------------------
  const app = createServiceApp({
    service: SERVICE,
    logger,
    checks: {
      mongo: () => pingMongo(mongo),
      redis: async () => {
        await redis.ping();
      },
      kafka: async () => {
        await admin.listTopics();
      },
    },
    routes: (app) => {
      // GET /events?window=24h&categories=earthquakes&minMagnitude=4.5
      app.get("/events", async (req, res) => {
        const q = listQuerySchema.parse(req.query);
        const body = await cached("list", q, async () => {
          const docs = await Event.find(mongoFilter(q, Date.now())).sort({ time: -1 }).limit(q.limit).lean();
          return { events: docs.map(toApi), generatedAt: new Date().toISOString() };
        });
        res.json(body);
      });

      // GET /events/near?lat=35.68&lon=139.69&radiusKm=500
      app.get("/events/near", async (req, res) => {
        const q = nearQuerySchema.parse(req.query);
        const body = await cached("near", q, async () => {
          // $geoNear uses the 2dsphere index and adds the distance to each result.
          const docs = await Event.aggregate([
            {
              $geoNear: {
                near: { type: "Point", coordinates: [q.lon, q.lat] },
                distanceField: "distanceMeters",
                maxDistance: q.radiusKm * 1000,
                spherical: true,
                query: mongoFilter({ ...q, status: "all" }, Date.now()),
              },
            },
            { $limit: q.limit },
          ]);
          return {
            events: docs.map((d) => ({ ...toApi(d), distanceKm: Math.round(d.distanceMeters / 100) / 10 })),
            generatedAt: new Date().toISOString(),
          };
        });
        res.json(body);
      });

      // DELETE /internal/replays: remove every replayed quake (used by `npm run replay -- --clear`).
      // Internal only: it needs the shared x-internal-token, and the gateway doesn't route here.
      app.delete("/internal/replays", requireInternal(config.INTERNAL_TOKEN), async (_req, res) => {
        const { deletedCount } = await Event.deleteMany({ replay: { $exists: true } });
        const cacheKeys = await redis.keys("cache:events:*"); // fine for our small number of cache keys
        if (cacheKeys.length) await redis.del(...cacheKeys);
        logger.info({ deleted: deletedCount }, "replayed quakes removed");
        res.json({ deleted: deletedCount });
      });

      // GET /events/usgs:us7000abcd
      app.get("/events/:id", async (req, res) => {
        const id = z.string().min(1).max(200).parse(req.params.id);
        const doc = await Event.findById(id).lean();
        if (!doc) throw notFound("No event with that id");
        res.json({ event: toApi(doc) });
      });
    },
  });

  const server = await startHttpServer(app, config.EVENT_PORT, logger);
  onShutdown(logger, async () => {
    server.close();
    await consumer.disconnect();
    await producer.disconnect();
    await admin.disconnect();
    redis.disconnect();
    await mongo.close();
  });
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "could not start. Is `npm run infra:up` running and is .env filled in?");
  process.exit(1);
});
