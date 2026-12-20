/**
 * AGENT-SERVICE (F9): the analyst.
 * When an alert matters (moderate or worse), it asks our own AI agent (a LangGraph graph running
 * on a FREE local model through Ollama) to investigate with tools and write a plain-language risk
 * briefing. Progress is pushed live; every step is checkpointed in MongoDB so a crash resumes.
 *
 * F10: the agent may SUGGEST adding a watched place, but a human must approve it first. The graph
 * pauses (LangGraph interrupt), the person clicks Approve or Deny (POST /approvals/:toolCallId), and
 * the graph resumes with their answer.
 *
 * Off unless AGENT_ENABLED=true: then nothing here calls any AI model.
 */
import { MongoDBSaver } from "@langchain/langgraph-checkpoint-mongodb";
import { Types, isValidObjectId } from "mongoose";
import { z } from "zod";
import {
  EVENT_TYPES,
  SEVERITIES,
  briefingReadySchema,
  geoEventSchema,
  TOPICS,
  alertSchema,
  connectMongo,
  createKafka,
  createLogger,
  createProducer,
  createRedis,
  createServiceApp,
  loadConfig,
  makeEnvelope,
  notFound,
  onShutdown,
  parsePayload,
  pingMongo,
  requireInternal,
  requireUser,
  runConsumer,
  startHttpServer,
  type Severity,
} from "@earth-pulse/common";
import { createChatModel } from "./agent/model";
import {
  DEBOUNCE_SECONDS,
  MAX_ALERTS_PER_BRIEFING,
  briefingModel,
  briefingToApi,
  dailyKey,
  debounceKey,
  shouldBrief,
  snapshotOf,
  summaryLine,
  worse,
} from "./briefings";
import { aiOff, createRunner } from "./runner";
import { realToolDeps } from "./deps";
import { createChatRunner } from "./chat-runner";
import { chatModel, chatSummaryToApi, chatToApi, chatTitle } from "./chats";
import { MiniLMEmbeddings } from "./rag/embeddings";
import { briefingKnowledge, eventKnowledge, hitLine } from "./rag/knowledge";
import { knowledgeModel, knowledgeStore } from "./rag/store";

const SERVICE = "agent-service";
const flag = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");
const config = loadConfig({
  AGENT_PORT: z.coerce.number().int().default(4006),
  AGENT_ENABLED: flag,
  OLLAMA_URL: z.url().default("http://localhost:11434"),
  OLLAMA_MODEL: z.string().min(1).default("qwen2.5:3b"),
  AGENT_DAILY_BRIEFING_CAP: z.coerce.number().int().min(0).default(20),
  AGENT_RUN_MAX_TOKENS: z.coerce.number().int().min(1000).default(60_000),
  AGENT_RUN_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(120).default(20),
  /** Wait this long before starting, so alerts from one quake swarm land in ONE briefing. */
  BRIEFING_DELAY_SECONDS: z.coerce.number().int().min(0).max(600).default(60),
  EVENT_URL: z.url().default("http://localhost:4004"),
  PLACES_URL: z.url().default("http://localhost:4003"),
  ALERT_URL: z.url().default("http://localhost:4005"),
  /** F11: one chat answer may take at most this long (a small local model is slow). */
  AGENT_CHAT_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
});
const logger = createLogger(SERVICE, config.LOG_LEVEL);

async function main() {
  const mongo = await connectMongo(config.MONGO_URL, "ep_agent", logger);
  const Briefing = await briefingModel(mongo);
  const Chat = await chatModel(mongo);
  const Knowledge = await knowledgeModel(mongo);
  // F11: Hugging Face embeddings, run locally. Nothing loads (or downloads) until first used.
  const knowledge = knowledgeStore(Knowledge, new MiniLMEmbeddings());
  const redis = createRedis(config.REDIS_URL, logger);
  const kafka = createKafka({ clientId: SERVICE, brokers: config.KAFKA_BROKERS, logger });
  const admin = kafka.admin();
  await admin.connect();
  const producer = await createProducer(kafka);

  // LangGraph saves every step of every briefing here (collections `checkpoints`, `checkpoint_writes`).
  const checkpointer = new MongoDBSaver({ client: mongo.getClient(), dbName: "ep_agent" });
  await checkpointer.setup();

  const pushToUser = async (userId: string, event: string, data: unknown) => {
    await redis.publish(`live:user:${userId}`, JSON.stringify({ event, data }));
  };

  async function loadPlace(userId: string, placeId: string) {
    const res = await fetch(`${config.PLACES_URL}/internal/places?userId=${encodeURIComponent(userId)}`, {
      headers: { "x-internal-token": config.INTERNAL_TOKEN },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`places-service answered HTTP ${res.status}`);
    const places = ((await res.json()) as { places: Array<{ id: string; name: string; lat: number; lon: number; radiusKm: number }> }).places;
    const place = places.find((p) => p.id === placeId);
    const watched = places.map((p) => ({ lat: p.lat, lon: p.lon, radiusKm: p.radiusKm })); // F10: don't suggest what's already watched
    return place ? { id: place.id, name: place.name, lat: place.lat, lon: place.lon, radiusKm: place.radiusKm, watched } : null;
  }

  const notify = async (userId: string, notification: { kind: "approval"; title: string; body: string; link: string }) => {
    const res = await fetch(`${config.ALERT_URL}/internal/notifications`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-token": config.INTERNAL_TOKEN },
      body: JSON.stringify({ userId, ...notification }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`alert-service answered HTTP ${res.status}`);
  };
  const toolDepsFor = (userId: string, appLinks = false) =>
    realToolDeps({ redis, userId, eventUrl: config.EVENT_URL, placesUrl: config.PLACES_URL, internalToken: config.INTERNAL_TOKEN, appLinks });
  const chatModelInstance = config.AGENT_ENABLED ? createChatModel({ baseUrl: config.OLLAMA_URL, model: config.OLLAMA_MODEL }) : null;

  // F11: the chat. Its tools write app links (event://…), and it can search the knowledge base.
  const chats = chatModelInstance
    ? createChatRunner({
        Chat,
        model: chatModelInstance,
        checkpointer,
        toolDeps: (userId) => ({
          ...toolDepsFor(userId, true),
          async searchKnowledge(query, k) {
            const hits = await knowledge.search(userId, query, k);
            return hits.length ? hits.map(hitLine).join("\n") : "Nothing similar found in earlier briefings or events.";
          },
        }),
        pushToUser,
        notify,
        logger,
        timeoutMs: config.AGENT_CHAT_TIMEOUT_MINUTES * 60_000,
      })
    : null;

  const runner = config.AGENT_ENABLED
    ? createRunner({
        Briefing,
        model: chatModelInstance!,
        modelName: `ollama:${config.OLLAMA_MODEL}`,
        paused: () => chats?.busy() ?? false,
        checkpointer,
        toolDeps: (userId) => toolDepsFor(userId),
        loadPlace,
        pushToUser,
        publishReady: (doc) =>
          producer.publish(TOPICS.briefingsReady, {
            key: doc.userId,
            value: makeEnvelope(EVENT_TYPES.briefingReady, SERVICE, {
              briefingId: String(doc._id),
              userId: doc.userId,
              placeId: doc.placeId,
              alertIds: doc.alertIds,
              status: doc.status === "done" ? "done" : doc.status === "skipped" ? "skipped" : "failed",
              ...(doc.report ? { summary: summaryLine(doc.report) } : {}),
            }),
          }),
        // F10: the bell menu lives in alert-service, so we ask it (internal REST) to add the entry.
        notify,
        logger,
        maxTokens: config.AGENT_RUN_MAX_TOKENS,
        timeoutMs: config.AGENT_RUN_TIMEOUT_MINUTES * 60_000,
      })
    : null;
  if (!runner) logger.info("AGENT_ENABLED is not true: briefings are off, and no AI model will be called");
  else logger.info({ model: config.OLLAMA_MODEL, ollama: config.OLLAMA_URL }, "briefings on (free local model)");

  // --- Trigger: alerts.created → queue a briefing (fast; the worker does the slow part) -----
  const consumer = await runConsumer({
    kafka,
    redis,
    producer,
    logger,
    groupId: "agent-briefings",
    topics: [TOPICS.alertsCreated],
    onEvent: async (envelope) => {
      if (!runner) return; // AI off: nothing to do
      const alert = parsePayload(envelope, alertSchema);
      if (!shouldBrief(alert)) return;

      // Debounce: one briefing per place per 30 minutes. Later alerts join the current one.
      const id = new Types.ObjectId();
      const claimed = await redis.set(debounceKey(alert.placeId), String(id), "EX", DEBOUNCE_SECONDS, "NX");
      if (!claimed) {
        const existingId = await redis.get(debounceKey(alert.placeId));
        if (existingId && isValidObjectId(existingId)) {
          const existing = await Briefing.findById(existingId, { alerts: 1, severity: 1 }).lean();
          if (existing) {
            await Briefing.updateOne(
              { _id: existingId },
              {
                $addToSet: { alertIds: alert.id, eventIds: alert.eventId },
                $set: { severity: worse(existing.severity, alert.event.severity) },
                ...(existing.alerts.length < MAX_ALERTS_PER_BRIEFING ? { $push: { alerts: snapshotOf(alert) } } : {}),
              },
            );
          }
        }
        return;
      }

      // Daily cap: protects the laptop from a flood of slow AI runs.
      const now = new Date();
      const count = await redis.incr(dailyKey(now));
      if (count === 1) await redis.expire(dailyKey(now), 48 * 3600);
      const over = count > config.AGENT_DAILY_BRIEFING_CAP;

      const doc = await Briefing.create({
        _id: id,
        userId: alert.userId,
        placeId: alert.placeId,
        placeName: alert.placeName,
        alertIds: [alert.id],
        eventIds: [alert.eventId],
        alerts: [snapshotOf(alert)],
        severity: alert.event.severity,
        status: over ? "skipped" : "queued",
        progress: [{ at: now, label: over ? "Skipped: today's briefing limit is reached" : "Queued" }],
        threadId: String(id),
        runAfter: new Date(now.getTime() + config.BRIEFING_DELAY_SECONDS * 1000),
        createdAt: now,
        error: over ? "Daily briefing limit reached" : null,
        completedAt: over ? now : null,
      });
      await pushToUser(alert.userId, "briefing:progress", {
        briefingId: String(id),
        status: doc.status,
        label: doc.progress[0]!.label,
        at: now.toISOString(),
      });
      logger.info({ briefingId: String(id), placeId: alert.placeId, status: doc.status }, "briefing created");
    },
  });

  // --- F11: the knowledge base. Notable events and finished briefings get embedded (by meaning) ---
  // `fromBeginning`: the first time, read the whole topic, so the chat remembers the past week.
  const knowledgeConsumer = chats
    ? await runConsumer({
        kafka,
        redis,
        producer,
        logger,
        groupId: "agent-knowledge",
        topics: [TOPICS.geoEventsRaw, TOPICS.briefingsReady],
        fromBeginning: true,
        onEvent: async (envelope) => {
          let item = null;
          if (envelope.type === EVENT_TYPES.geoEventUpserted) {
            item = eventKnowledge(parsePayload(envelope, geoEventSchema));
          } else if (envelope.type === EVENT_TYPES.briefingReady) {
            const ready = parsePayload(envelope, briefingReadySchema);
            if (ready.status !== "done" || !isValidObjectId(ready.briefingId)) return;
            const doc = await Briefing.findById(ready.briefingId).lean();
            if (doc?.report) item = briefingKnowledge({ id: String(doc._id), userId: doc.userId, placeName: doc.placeName, report: doc.report, createdAt: doc.createdAt, alerts: doc.alerts });
          }
          if (!item) return;
          const result = await knowledge.upsert(item);
          if (result !== "unchanged") logger.debug({ refId: item.refId, kind: item.kind, result }, "knowledge saved");
        },
      })
    : null;

  // --- HTTP API (through the gateway: /api/briefings…) -------------------------------------
  const listQuery = z.object({
    placeId: z.string().max(100).optional(),
    severity: z.enum(SEVERITIES).optional(),
    unread: z
      .enum(["true", "false"])
      .optional()
      .transform((v) => v === "true"),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    before: z.iso.datetime().optional(),
  });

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
      app.use(requireInternal(config.INTERNAL_TOKEN), requireUser);

      app.get("/briefings", async (req, res) => {
        const q = listQuery.parse(req.query);
        const docs = await Briefing.find({
          userId: req.userId!,
          ...(q.placeId ? { placeId: q.placeId } : {}),
          ...(q.severity ? { severity: q.severity as Severity } : {}),
          ...(q.unread ? { read: false } : {}),
          ...(q.before ? { createdAt: { $lt: new Date(q.before) } } : {}),
        })
          .sort({ createdAt: -1 })
          .limit(q.limit)
          .lean();
        res.json({ briefings: docs.map(briefingToApi), aiEnabled: Boolean(runner) });
      });

      app.get("/briefings/:id", async (req, res) => {
        const id = String(req.params.id);
        if (!isValidObjectId(id)) throw notFound("No briefing with that id");
        const doc = await Briefing.findOne({ _id: id, userId: req.userId! }).lean();
        if (!doc) throw notFound("No briefing with that id");
        res.json({ briefing: briefingToApi(doc) });
      });

      app.post("/briefings/:id/read", async (req, res) => {
        const id = String(req.params.id);
        if (!isValidObjectId(id)) throw notFound("No briefing with that id");
        const doc = await Briefing.findOneAndUpdate({ _id: id, userId: req.userId! }, { $set: { read: true } }, { returnDocument: "after", lean: true });
        if (!doc) throw notFound("No briefing with that id");
        res.json({ briefing: briefingToApi(doc) });
      });

      // F10: the person's answer to "may I add this place?". Resumes the paused graph
      // (a briefing's, or a chat's since F11).
      app.post("/approvals/:toolCallId", async (req, res) => {
        const toolCallId = z.string().min(1).max(200).parse(req.params.toolCallId);
        const { decision } = z.object({ decision: z.enum(["allow", "deny"]) }).strict().parse(req.body);
        if (!runner || !chats) throw aiOff();
        const inChat = await Chat.exists({ userId: req.userId!, "approvals.toolCallId": toolCallId });
        res.json({ approval: inChat ? await chats.decide(req.userId!, toolCallId, decision) : await runner.decide(req.userId!, toolCallId, decision) });
      });

      // --- F11: chats (through the gateway: /api/chats…) ---------------------------------------
      app.post("/chats", async (req, res) => {
        const { title } = z.object({ title: z.string().trim().min(1).max(60).optional() }).strict().parse(req.body ?? {});
        const id = new Types.ObjectId();
        const now = new Date();
        const doc = await Chat.create({ _id: id, userId: req.userId!, threadId: `chat-${String(id)}`, title: title ? chatTitle(title) : "New chat", messages: [], approvals: [], status: "idle", createdAt: now, updatedAt: now });
        res.status(201).json({ chat: chatToApi(doc.toObject()) });
      });

      app.get("/chats", async (req, res) => {
        const docs = await Chat.find({ userId: req.userId! }).sort({ updatedAt: -1 }).limit(50).lean();
        res.json({ chats: docs.map(chatSummaryToApi), aiEnabled: Boolean(chats) });
      });

      app.get("/chats/:id", async (req, res) => {
        const id = String(req.params.id);
        if (!isValidObjectId(id)) throw notFound("No chat with that id");
        const doc = await Chat.findOne({ _id: id, userId: req.userId! }).lean();
        if (!doc) throw notFound("No chat with that id");
        res.json({ chat: chatToApi(doc), aiEnabled: Boolean(chats) });
      });

      app.delete("/chats/:id", async (req, res) => {
        const id = String(req.params.id);
        if (!isValidObjectId(id)) throw notFound("No chat with that id");
        const doc = await Chat.findOneAndDelete({ _id: id, userId: req.userId!, status: { $ne: "running" } }).lean();
        if (!doc) throw notFound("No chat with that id (or it's still answering)");
        await checkpointer.deleteThread(doc.threadId); // forget the agent's memory of it too
        res.json({ deleted: true });
      });

      // 202: the question is saved now; the answer streams over the live socket as it's written.
      app.post("/chats/:id/messages", async (req, res) => {
        const id = String(req.params.id);
        if (!isValidObjectId(id)) throw notFound("No chat with that id");
        const { text } = z.object({ text: z.string().trim().min(1, "Type a question").max(2000, "Keep it under 2000 characters") }).strict().parse(req.body);
        if (!chats) throw aiOff();
        res.status(202).json({ accepted: true, message: await chats.send(req.userId!, id, text) });
      });
    },
  });

  const server = await startHttpServer(app, config.AGENT_PORT, logger);
  void runner?.wake(); // pick up interrupted or waiting briefings straight away
  void chats?.recover(); // F11: finish chat answers a restart cut off

  onShutdown(logger, async () => {
    await runner?.stop();
    server.close();
    await consumer.disconnect();
    await knowledgeConsumer?.disconnect();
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
