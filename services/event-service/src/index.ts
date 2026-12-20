/**
 * EVENT-SERVICE (F2, F8): the librarian.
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
  isPrivateEvent,
  loadConfig,
  notFound,
  onShutdown,
  parsePayload,
  pingMongo,
  requireInternal,
  runConsumer,
  startHttpServer,
  weatherReadingSchema,
  unauthorized,
} from "@earth-pulse/common";
import { readingModel, readingToApi, weatherQuerySchema } from "./weather";
import { eventModel } from "./model";
import { saveEvent } from "./store";
import { VIEW_KEYS, migrateViews, trimViews, updateViews } from "./views";
import { TOP_QUAKES, orderTopQuakes, shapeStats, statsPipeline, type FacetResult, type Stats } from "./stats";
import { listQuerySchema, mongoFilter, nearQuerySchema, toApi } from "./logic";

const SERVICE = "event-service";
const config = loadConfig({
  EVENT_PORT: z.coerce.number().int().default(4004),
  PLACES_URL: z.url().default("http://localhost:4003"),
});
const logger = createLogger(SERVICE, config.LOG_LEVEL);

const CACHE_SECONDS = 15;

async function main() {
  const mongo = await connectMongo(config.MONGO_URL, "ep_events", logger);
  const Event = await eventModel(mongo);
  const STATS_KEY = "cache:stats";
  const Reading = await readingModel(mongo);

  /**
   * Does this user own this place? We don't read places-service's database: we ask it
   * (internal REST), and remember the answer for a minute.
   */
  async function ownsPlace(userId: string | undefined, placeId: string): Promise<boolean> {
    if (!userId) return false;
    const key = `cache:owned:${userId}`;
    if (await redis.sismember(key, placeId)) return true;
    // Not in the remembered list (or nothing remembered yet, or the place is brand new): ask again.
    const res = await fetch(`${config.PLACES_URL}/internal/places?userId=${encodeURIComponent(userId)}`, {
      headers: { "x-internal-token": config.INTERNAL_TOKEN },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`places-service answered HTTP ${res.status}`);
    const ids = ((await res.json()) as { places: Array<{ id: string }> }).places.map((p) => p.id);
    const tx = redis.multi().del(key);
    if (ids.length) tx.sadd(key, ...ids).expire(key, 60);
    await tx.exec();
    return ids.includes(placeId);
  }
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
      // Per-place weather events are private: stored (so their owner can open them), but kept out of
      // the public map views and NOT broadcast to every browser. alert-service tells the owner.
      if (isPrivateEvent(event)) return;

      await updateViews(redis, event, now.getTime());
      if (doc) {
        // Tell every open browser (the gateway forwards live:global to Socket.IO room "global").
        await redis.publish("live:global", JSON.stringify({ event: "event:upserted", data: toApi(doc) }));
      }
      logger.debug({ id: event.id, plan: plan.kind, revised: Boolean(plan.revision) }, "event stored");
    },
  });

  // --- Kafka: weather readings → the time-series collection (F8) ---------------------------
  const weatherConsumer = await runConsumer({
    kafka,
    redis,
    producer,
    logger,
    groupId: "weather-store",
    topics: [TOPICS.weatherReadings],
    fromBeginning: true,
    onEvent: async (envelope) => {
      const reading = parsePayload(envelope, weatherReadingSchema);
      await Reading.create({ ...reading, time: new Date(reading.time) });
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
      // F12: the big picture for the Stats page. Public (no personal data), cached 60 s.
      app.get("/stats", async (_req, res) => {
        const hit = await redis.get(STATS_KEY);
        if (hit) {
          res.json(JSON.parse(hit) as Stats);
          return;
        }
        const now = Date.now();
        await trimViews(redis, now); // drop quakes older than 24 h from the leaderboard first
        const [facet] = (await Event.aggregate<FacetResult>(statsPipeline(now))) as FacetResult[];
        const rank = await redis.zrevrange(VIEW_KEYS.rankQuakes, 0, TOP_QUAKES - 1, "WITHSCORES");
        const ids = rank.filter((_, i) => i % 2 === 0);
        const docs = await Event.find({ _id: { $in: ids } }, { title: 1, magnitude: 1, time: 1, location: 1, url: 1 }).lean();
        const byId = new Map(
          docs.map((d) => [
            String(d._id),
            { id: String(d._id), title: d.title, magnitude: d.magnitude, time: d.time.toISOString(), lat: d.location.coordinates[1], lon: d.location.coordinates[0], url: d.url ?? null },
          ]),
        );
        const openNatural = await Event.countDocuments({
          category: { $ne: "earthquakes" },
          source: "eonet",
          status: "open",
          sourceUpdatedAt: { $gte: new Date(now - 30 * 24 * 3600_000) }, // same rule as the globe (F5)
        });
        const stats = shapeStats(facet ?? { "7d": [], "24h": [], perHour: [] }, orderTopQuakes(rank, byId), openNatural, now);
        await redis.set(STATS_KEY, JSON.stringify(stats), "EX", 60);
        res.json(stats);
      });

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

      // GET /weather/:placeId?hours=48 → the place's recent readings (owner only; through the gateway, logged in).
      app.get("/weather/:placeId", requireInternal(config.INTERNAL_TOKEN), async (req, res) => {
        const placeId = z.string().min(1).max(100).parse(req.params.placeId);
        const { hours } = weatherQuerySchema.parse(req.query);
        const userId = req.header("x-user-id");
        if (!userId) throw unauthorized();
        if (!(await ownsPlace(userId, placeId))) throw notFound("No place with that id");
        const docs = await Reading.find({ placeId, time: { $gte: new Date(Date.now() - hours * 3600_000) } })
          .sort({ time: 1 })
          .lean();
        res.json({ readings: docs.map(readingToApi) });
      });

      // GET /events/usgs:us7000abcd
      app.get("/events/:id", async (req, res) => {
        const id = z.string().min(1).max(200).parse(req.params.id);
        const doc = await Event.findById(id).lean();
        if (!doc) throw notFound("No event with that id");
        // A private weather event: only the owner of its place may see it (others get "not found").
        if (isPrivateEvent(doc)) {
          const placeId = String((doc.details as { placeId?: unknown }).placeId ?? "");
          if (!(await ownsPlace(req.header("x-user-id"), placeId))) throw notFound("No event with that id");
        }
        res.json({ event: toApi(doc) });
      });
    },
  });

  const server = await startHttpServer(app, config.EVENT_PORT, logger);
  onShutdown(logger, async () => {
    server.close();
    await consumer.disconnect();
    await weatherConsumer.disconnect();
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
