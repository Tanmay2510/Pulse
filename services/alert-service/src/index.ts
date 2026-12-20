/**
 * ALERT-SERVICE (F7): the lookout.
 * Keeps its own fast copy of everyone's watched places (rebuilt from the compacted
 * places.changes topic), checks every new event against them, and when one is near a place,
 * stores an alert and a notification and tells that user instantly.
 *
 * Two consumer groups, two jobs:
 *   alert-places   places.changes  → the places read model in Redis (re-read from the start on every boot)
 *   alert-matcher  geo.events.raw  → match each event against nearby places
 * event-service also reads geo.events.raw with its own group: that's "fan-out".
 */
import { isValidObjectId } from "mongoose";
import { z } from "zod";
import {
  EVENT_TYPES,
  TOPICS,
  briefingReadySchema,
  connectMongo,
  createKafka,
  createLogger,
  createProducer,
  createRedis,
  createServiceApp,
  geoEventSchema,
  loadConfig,
  makeEnvelope,
  notFound,
  onShutdown,
  parsePayload,
  pingMongo,
  placeSchema,
  requireInternal,
  requireUser,
  runConsumer,
  startHttpServer,
  type GeoEvent,
  type Place,
} from "@earth-pulse/common";
import { alertModels, alertToApi, notificationToApi } from "./model";
import { createAlerter } from "./alerter";
import { redisPlaceIndex } from "./places-index";
import { fromApiEvent } from "./rules";

const SERVICE = "alert-service";
const config = loadConfig({
  ALERT_PORT: z.coerce.number().int().default(4005),
  EVENT_URL: z.url().default("http://localhost:4004"),
});
const logger = createLogger(SERVICE, config.LOG_LEVEL);

/** A bell entry sent by another service (F10: "the AI asks for your approval"). */
const internalNotificationSchema = z.object({
  userId: z.string().min(1).max(100),
  kind: z.enum(["approval", "briefing"]),
  title: z.string().min(1).max(200),
  body: z.string().max(1000).default(""),
  link: z.string().startsWith("/").max(300).default("/"),
});

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.iso.datetime().optional(),
});

async function main() {
  const mongo = await connectMongo(config.MONGO_URL, "ep_alerts", logger);
  const { Alert, Notification } = await alertModels(mongo);
  const redis = createRedis(config.REDIS_URL, logger);
  const kafka = createKafka({ clientId: SERVICE, brokers: config.KAFKA_BROKERS, logger });
  const admin = kafka.admin();
  await admin.connect();
  const producer = await createProducer(kafka);

  /** Open events already near a place: recent quakes, plus natural events still being updated. */
  async function fetchNearby(place: Place): Promise<GeoEvent[]> {
    const base = { lat: String(place.lat), lon: String(place.lon), radiusKm: String(place.radiusKm), limit: "200" };
    const natural = place.categories.filter((c) => c !== "earthquakes");
    const queries = [
      ...(place.categories.includes("earthquakes") ? [{ ...base, window: "7d", categories: "earthquakes" }] : []),
      ...(natural.length ? [{ ...base, window: "30d", by: "updated", categories: natural.join(",") }] : []),
    ];
    const events: GeoEvent[] = [];
    for (const query of queries) {
      const res = await fetch(`${config.EVENT_URL}/events/near?${new URLSearchParams(query)}`, {
        headers: { "x-internal-token": config.INTERNAL_TOKEN },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`event-service answered HTTP ${res.status}`);
      const body = (await res.json()) as { events: Parameters<typeof fromApiEvent>[0][] };
      events.push(...body.events.map(fromApiEvent));
    }
    return events;
  }

  const pushToUserLive = async (userId: string, event: string, data: unknown) => {
    await redis.publish(`live:user:${userId}`, JSON.stringify({ event, data }));
  };

  const alerter = createAlerter({
    places: redisPlaceIndex(redis),
    store: {
      async insertAlert(draft) {
        try {
          const doc = await Alert.create({ ...draft, createdAt: new Date(draft.createdAt) });
          return alertToApi(doc.toObject());
        } catch (error) {
          // E11000 = MongoDB's unique index said "this place already has an alert for this event".
          if ((error as { code?: number }).code === 11000) return "duplicate";
          throw error;
        }
      },
      async insertNotification(input) {
        const doc = await Notification.create({ ...input, read: false, createdAt: new Date() });
        return notificationToApi(doc.toObject());
      },
    },
    dedup: {
      seen: async (key) => (await redis.exists(key)) === 1,
      remember: async (key, ttl) => {
        await redis.set(key, "1", "EX", ttl);
      },
    },
    publishAlert: (alert) =>
      producer.publish(TOPICS.alertsCreated, { key: alert.userId, value: makeEnvelope(EVENT_TYPES.alertCreated, SERVICE, alert) }),
    pushToUser: async (userId, event, data) => {
      await redis.publish(`live:user:${userId}`, JSON.stringify({ event, data }));
    },
    fetchNearby,
    logger,
  });

  // 1. The places read model: re-read the compacted topic from the very start on every boot.
  //    Until we reach where the topic ended when we started ("catching up"), messages are history:
  //    a place may be created early in the log and deleted later, so "already nearby" checks wait
  //    until we're caught up, and then run only for places that still exist.
  const catchUp = new CatchUp(await admin.fetchTopicOffsets(TOPICS.placesChanges));
  const lookLater = new Set<string>();
  const afterMessage = async (partition: number, offset: string) => {
    if (!catchUp.done && catchUp.reached(partition, offset)) {
      const created = await alerter.lookAroundLater(lookLater);
      logger.info({ places: lookLater.size, created }, "places read model rebuilt; caught up");
      lookLater.clear();
    }
  };
  if (catchUp.done) logger.info("places topic is empty; nothing to rebuild");
  const placesConsumer = await runConsumer({
    kafka,
    redis,
    producer,
    logger,
    groupId: "alert-places",
    topics: [TOPICS.placesChanges],
    replayFromStartEachTime: true,
    onEvent: async (envelope, ctx) => {
      const place = parsePayload(envelope, placeSchema);
      const result = await alerter.onPlaceUpserted(place, { lookAround: catchUp.done });
      if (result.needsLook) lookLater.add(place.id);
      if (result.created) logger.info({ created: result.created }, "already-nearby alerts created");
      await afterMessage(ctx.partition, ctx.offset);
    },
    onTombstone: async (placeId, ctx) => {
      await alerter.onPlaceDeleted(placeId);
      lookLater.delete(placeId);
      await afterMessage(ctx.partition, ctx.offset);
    },
  });

  // 2. The matcher: every new event, checked against nearby places.
  const matcher = await runConsumer({
    kafka,
    redis,
    producer,
    logger,
    groupId: "alert-matcher",
    topics: [TOPICS.geoEventsRaw],
    onEvent: async (envelope) => {
      const result = await alerter.onEvent(parsePayload(envelope, geoEventSchema));
      if (result.created || result.duplicates) logger.debug(result, "event matched");
    },
  });

  // 3. Finished AI briefings (F9): link them to their alerts and tell the user.
  const briefings = await runConsumer({
    kafka,
    redis,
    producer,
    logger,
    groupId: "alert-briefings",
    topics: [TOPICS.briefingsReady],
    onEvent: async (envelope) => {
      const ready = parsePayload(envelope, briefingReadySchema);
      await Alert.updateMany({ _id: { $in: ready.alertIds.filter(isValidObjectId) }, userId: ready.userId }, { $set: { briefingId: ready.briefingId } });
      await pushToUserLive(ready.userId, "briefing:ready", { briefingId: ready.briefingId, placeId: ready.placeId, status: ready.status });
      if (ready.status !== "done") return; // skipped/failed: visible on the Briefings page, no notification
      const doc = await Notification.create({
        userId: ready.userId,
        kind: "briefing",
        title: "Your risk briefing is ready",
        body: ready.summary ?? "Open it to read what happened and what to do.",
        link: `/briefings?id=${encodeURIComponent(ready.briefingId)}`,
        read: false,
        createdAt: new Date(),
      });
      await pushToUserLive(ready.userId, "notification:new", notificationToApi(doc.toObject()));
    },
  });

  // --- HTTP API (through the gateway: /api/alerts…, /api/notifications…) -------------------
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
      app.use(requireInternal(config.INTERNAL_TOKEN));

      // Other services (agent-service, F10) add a bell entry here: "the AI asks for your approval".
      // Internal only: the gateway never forwards /internal paths.
      app.post("/internal/notifications", async (req, res) => {
        const input = internalNotificationSchema.parse(req.body);
        const doc = await Notification.create({ ...input, read: false, createdAt: new Date() });
        const notification = notificationToApi(doc.toObject());
        await pushToUserLive(input.userId, "notification:new", notification);
        res.status(201).json({ notification });
      });

      app.use(requireUser);

      app.get("/alerts", async (req, res) => {
        const q = listQuery.extend({ placeId: z.string().max(100).optional(), eventId: z.string().max(200).optional() }).parse(req.query);
        const docs = await Alert.find({
          userId: req.userId!,
          ...(q.placeId ? { placeId: q.placeId } : {}),
          ...(q.eventId ? { eventId: q.eventId } : {}),
          ...(q.before ? { createdAt: { $lt: new Date(q.before) } } : {}),
        })
          .sort({ createdAt: -1 })
          .limit(q.limit)
          .lean();
        res.json({ alerts: docs.map(alertToApi) });
      });

      // For the place cards: how many alerts each place had in the last 24 hours, and the latest one.
      app.get("/alerts/summary", async (req, res) => {
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const rows = await Alert.aggregate<{ _id: string; last24h: number; latestAt: Date }>([
          { $match: { userId: req.userId!, createdAt: { $gte: since } } },
          { $group: { _id: "$placeId", last24h: { $sum: 1 }, latestAt: { $max: "$createdAt" } } },
        ]);
        res.json({
          places: Object.fromEntries(rows.map((r) => [r._id, { last24h: r.last24h, latestAt: r.latestAt.toISOString() }])),
        });
      });

      app.post("/alerts/:id/read", async (req, res) => {
        const id = String(req.params.id);
        if (!isValidObjectId(id)) throw notFound("No alert with that id");
        const doc = await Alert.findOneAndUpdate({ _id: id, userId: req.userId! }, { $set: { read: true } }, { returnDocument: "after", lean: true });
        if (!doc) throw notFound("No alert with that id");
        res.json({ alert: alertToApi(doc) });
      });

      app.get("/notifications", async (req, res) => {
        const q = listQuery.parse(req.query);
        const docs = await Notification.find({ userId: req.userId!, ...(q.before ? { createdAt: { $lt: new Date(q.before) } } : {}) })
          .sort({ createdAt: -1 })
          .limit(q.limit)
          .lean();
        res.json({ notifications: docs.map(notificationToApi) });
      });

      app.get("/notifications/unread-count", async (req, res) => {
        res.json({ count: await Notification.countDocuments({ userId: req.userId!, read: false }) });
      });

      app.post("/notifications/read-all", async (req, res) => {
        const { modifiedCount } = await Notification.updateMany({ userId: req.userId!, read: false }, { $set: { read: true } });
        res.json({ updated: modifiedCount });
      });

      app.post("/notifications/:id/read", async (req, res) => {
        const id = String(req.params.id);
        if (!isValidObjectId(id)) throw notFound("No notification with that id");
        const doc = await Notification.findOneAndUpdate({ _id: id, userId: req.userId! }, { $set: { read: true } }, { returnDocument: "after", lean: true });
        if (!doc) throw notFound("No notification with that id");
        res.json({ notification: notificationToApi(doc) });
      });
    },
  });

  const server = await startHttpServer(app, config.ALERT_PORT, logger);
  onShutdown(logger, async () => {
    server.close();
    await placesConsumer.disconnect();
    await matcher.disconnect();
    await briefings.disconnect();
    await producer.disconnect();
    await admin.disconnect();
    redis.disconnect();
    await mongo.close();
  });
}

/**
 * Knows where each partition of a topic ended when we started, and when we've read up to there.
 * (Offsets are message numbers; "high" is the number the next new message will get.)
 */
class CatchUp {
  private readonly lastOffset = new Map<number, bigint>();
  constructor(offsets: Array<{ partition: number; offset: string; low: string }>) {
    for (const p of offsets) if (BigInt(p.offset) > BigInt(p.low)) this.lastOffset.set(p.partition, BigInt(p.offset) - 1n);
  }
  get done(): boolean {
    return this.lastOffset.size === 0;
  }
  /** Call after each message. True exactly once: when the last partition catches up. */
  reached(partition: number, offset: string): boolean {
    const last = this.lastOffset.get(partition);
    if (last === undefined || BigInt(offset) < last) return false;
    this.lastOffset.delete(partition);
    return this.lastOffset.size === 0;
  }
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "could not start. Is `npm run infra:up` running and is .env filled in?");
  process.exit(1);
});
