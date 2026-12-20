/**
 * PLACES-SERVICE (F6): the address book.
 * Keeps each user's watched places (home, family, a trip…) with their own circle and alert rules,
 * turns place names into coordinates (geocoding), and announces every change on the compacted
 * Kafka topic `places.changes`, so other services (alerts in F7, weather in F8) always know
 * the latest version of every place.
 */
import { isValidObjectId } from "mongoose";
import { z } from "zod";
import {
  AppError,
  conflict,
  connectMongo,
  createKafka,
  createLogger,
  createProducer,
  createRedis,
  createServiceApp,
  loadConfig,
  notFound,
  onShutdown,
  pingMongo,
  requireInternal,
  requireUser,
  startHttpServer,
} from "@earth-pulse/common";
import { placeModel } from "./model";
import { placeEvents } from "./events";
import {
  GEOCODE_URL,
  MAX_PLACES_PER_USER,
  canAddPlace,
  geocodeCacheKey,
  geocodeQuerySchema,
  inputToDoc,
  normalizeGeocode,
  patchToSet,
  placeInputSchema,
  placePatchSchema,
  toPlace,
} from "./logic";

const SERVICE = "places-service";
const config = loadConfig({
  PLACES_PORT: z.coerce.number().int().default(4003),
  GEOCODE_URL: z.url().default(GEOCODE_URL),
});
const logger = createLogger(SERVICE, config.LOG_LEVEL);

const GEOCODE_CACHE_SECONDS = 24 * 60 * 60;

async function main() {
  const mongo = await connectMongo(config.MONGO_URL, "ep_places", logger);
  const Place = await placeModel(mongo);
  const redis = createRedis(config.REDIS_URL, logger);
  const kafka = createKafka({ clientId: SERVICE, brokers: config.KAFKA_BROKERS, logger });
  const admin = kafka.admin();
  await admin.connect();
  const producer = await createProducer(kafka);
  const events = placeEvents(producer, SERVICE);

  /** One of this user's places, or 404. Someone else's place is also a 404 (we don't reveal it exists). */
  async function findOwned(userId: string, id: string, deleted: boolean) {
    if (!isValidObjectId(id)) throw notFound("No place with that id");
    const doc = await Place.findOne({ _id: id, userId, deletedAt: deleted ? { $ne: null } : null }).lean();
    if (!doc) throw notFound(deleted ? "No deleted place with that id" : "No place with that id");
    return doc;
  }

  async function ensureRoom(userId: string) {
    const count = await Place.countDocuments({ userId, deletedAt: null });
    if (!canAddPlace(count)) throw conflict(`You can watch up to ${MAX_PLACES_PER_USER} places. Remove one first.`);
  }

  async function createPlace(userId: string, body: unknown, requestId?: string) {
    const input = placeInputSchema.parse(body);
    await ensureRoom(userId);
    const doc = await Place.create({ ...inputToDoc(userId, input), ...(requestId ? { requestId } : {}) });
    const place = toPlace(doc.toObject());
    // Save first, then announce. If Kafka were down, the request fails and the change is announced
    // with the next edit. (A production system would use an "outbox" to make this airtight.)
    await events.upserted(place);
    return place;
  }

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
      // Every route needs the internal token: only the gateway (or our own services) may call us.
      app.use(requireInternal(config.INTERNAL_TOKEN));

      // --- For logged-in users (through the gateway: /api/places/…) ---------------------------
      app.get("/places", requireUser, async (req, res) => {
        const docs = await Place.find({ userId: req.userId!, deletedAt: null }).sort({ createdAt: 1 }).lean();
        res.json({ places: docs.map(toPlace) });
      });

      app.post("/places", requireUser, async (req, res) => {
        res.status(201).json({ place: await createPlace(req.userId!, req.body) });
      });

      app.patch("/places/:id", requireUser, async (req, res) => {
        const patch = placePatchSchema.parse(req.body);
        await findOwned(req.userId!, String(req.params.id), false);
        const doc = await Place.findOneAndUpdate(
          { _id: req.params.id, userId: req.userId!, deletedAt: null },
          { $set: patchToSet(patch) },
          { returnDocument: "after", lean: true },
        );
        if (!doc) throw notFound("No place with that id");
        const place = toPlace(doc);
        await events.upserted(place);
        res.json({ place });
      });

      // Soft delete: mark it deleted (so Undo can bring it back) and publish a tombstone.
      app.delete("/places/:id", requireUser, async (req, res) => {
        await findOwned(req.userId!, String(req.params.id), false);
        const doc = await Place.findOneAndUpdate(
          { _id: req.params.id, userId: req.userId!, deletedAt: null },
          { $set: { deletedAt: new Date() } },
          { returnDocument: "after", lean: true },
        );
        if (!doc) throw notFound("No place with that id");
        await events.deleted(String(doc._id));
        res.json({ place: toPlace(doc) });
      });

      // Undo a delete.
      app.post("/places/:id/restore", requireUser, async (req, res) => {
        await findOwned(req.userId!, String(req.params.id), true);
        await ensureRoom(req.userId!);
        const doc = await Place.findOneAndUpdate(
          { _id: req.params.id, userId: req.userId!, deletedAt: { $ne: null } },
          { $set: { deletedAt: null } },
          { returnDocument: "after", lean: true },
        );
        if (!doc) throw notFound("No deleted place with that id");
        const place = toPlace(doc);
        await events.upserted(place);
        res.json({ place });
      });

      // GET /geocode?q=tokyo → place names with coordinates (Open-Meteo, cached 24 h).
      app.get("/geocode", requireUser, async (req, res) => {
        const { q } = geocodeQuerySchema.parse(req.query);
        const key = geocodeCacheKey(q);
        const hit = await redis.get(key);
        if (hit) {
          res.json({ results: JSON.parse(hit), cached: true });
          return;
        }
        const url = `${config.GEOCODE_URL}?${new URLSearchParams({ name: q.trim(), count: "6", language: "en", format: "json" })}`;
        let upstream: Response;
        try {
          upstream = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { "user-agent": "earth-pulse-learning-project" } });
        } catch {
          throw new AppError(502, "UPSTREAM_FAILED", "Place search isn't responding. Please try again shortly.");
        }
        if (!upstream.ok) throw new AppError(502, "UPSTREAM_FAILED", "Place search isn't working right now.");
        const results = normalizeGeocode(await upstream.json());
        await redis.set(key, JSON.stringify(results), "EX", GEOCODE_CACHE_SECONDS);
        res.json({ results, cached: false });
      });

      // --- Internal only (other services; the gateway has no route here) ---------------------
      app.get("/internal/places", async (req, res) => {
        const { userId } = z.object({ userId: z.string().min(1).max(100) }).parse(req.query);
        const docs = await Place.find({ userId, deletedAt: null }).sort({ createdAt: 1 }).lean();
        res.json({ places: docs.map(toPlace) });
      });

      // Used by the AI agent after a human approves "watch this area" (F10).
      // `requestId` (the approval's tool call id) makes it IDEMPOTENT: if the agent asks again with
      // the same id (say, after a crash), it gets the place it already made instead of a second one.
      app.post("/internal/places", async (req, res) => {
        const { userId, requestId, ...rest } = z
          .object({ userId: z.string().min(1).max(100), requestId: z.string().min(1).max(200).optional() })
          .loose()
          .parse(req.body);
        if (requestId) {
          const existing = await Place.findOne({ userId, requestId }).lean();
          if (existing) {
            res.status(200).json({ place: toPlace(existing), alreadyExisted: true });
            return;
          }
        }
        res.status(201).json({ place: await createPlace(userId, rest, requestId) });
      });
    },
  });

  const server = await startHttpServer(app, config.PLACES_PORT, logger);
  onShutdown(logger, async () => {
    server.close();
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
