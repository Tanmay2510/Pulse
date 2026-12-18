/**
 * TEMPLATE SERVICE (F0 learning example)
 *
 * Shows how every Earth Pulse service is put together:
 *   1. read settings      2. connect to MongoDB, Redis and Kafka
 *   3. consume a topic    4. serve HTTP routes (+ /health)    5. shut down cleanly
 *
 * It also has a small demo you can play with:
 *   POST /demo/publish   puts a message on the `demo.events` topic
 *   GET  /demo/received  lists what this service's consumer processed
 * Send the same eventId twice to see idempotency, or `"shouldFail": true` to see the dead-letter topic.
 *
 * To start a new service: copy this folder, rename it in package.json, and replace the demo parts.
 */
import { z } from "zod";
import {
  EVENT_TYPES,
  TOPICS,
  connectMongo,
  createKafka,
  createLogger,
  createProducer,
  createRedis,
  createServiceApp,
  loadConfig,
  makeEnvelope,
  onShutdown,
  pingMongo,
  requireInternal,
  runConsumer,
  startHttpServer,
} from "@earth-pulse/common";

const SERVICE = "template-service";

// 1. Settings: the shared ones (MONGO_URL, REDIS_URL, KAFKA_BROKERS, INTERNAL_TOKEN…) plus our own port.
const config = loadConfig({
  TEMPLATE_PORT: z.coerce.number().int().min(1).max(65535).default(4099),
});
const logger = createLogger(SERVICE, config.LOG_LEVEL);

/** What a demo message carries. */
const demoPayloadSchema = z.object({
  text: z.string().min(1).max(200),
  shouldFail: z.boolean().default(false),
});

/** The last 20 demo messages our consumer processed (kept in memory, just for the demo). */
const received: Array<{ eventId: string; text: string; partition: number; offset: string; at: string }> = [];

async function main() {
  // 2. Connect to the three shared systems.
  const mongo = await connectMongo(config.MONGO_URL, "ep_template", logger);
  const redis = createRedis(config.REDIS_URL, logger);
  const kafka = createKafka({ clientId: SERVICE, brokers: config.KAFKA_BROKERS, logger });
  const admin = kafka.admin();
  await admin.connect();
  const producer = await createProducer(kafka);

  // 3. Consume the demo topic. runConsumer handles once-only processing, retries and the dead-letter topic.
  const consumer = await runConsumer({
    kafka,
    redis,
    producer,
    logger,
    groupId: "template-demo",
    topics: [TOPICS.demoEvents],
    onEvent: async (envelope, ctx) => {
      const payload = demoPayloadSchema.parse(envelope.payload);
      if (payload.shouldFail) {
        throw new Error(`Demo failure requested for "${payload.text}"`);
      }
      received.unshift({
        eventId: envelope.eventId,
        text: payload.text,
        partition: ctx.partition,
        offset: ctx.offset,
        at: new Date().toISOString(),
      });
      received.length = Math.min(received.length, 20);
      logger.info({ eventId: envelope.eventId, text: payload.text, partition: ctx.partition }, "demo message processed");
    },
  });

  // 4. HTTP routes. GET /health is added for us and checks the three connections.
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
      app.post("/demo/publish", async (req, res) => {
        const body = demoPayloadSchema.extend({ eventId: z.uuid().optional() }).parse(req.body);
        const envelope = makeEnvelope(
          EVENT_TYPES.demoMessage,
          SERVICE,
          { text: body.text, shouldFail: body.shouldFail },
          body.eventId,
        );
        // Same key -> same partition, so a repeated eventId lands next to the original.
        await producer.publish(TOPICS.demoEvents, { key: envelope.eventId, value: envelope });
        res.status(202).json({ published: envelope });
      });

      app.get("/demo/received", (_req, res) => {
        res.json({ received });
      });

      // Example of an internal-only route: needs the x-internal-token header.
      app.get("/internal/ping", requireInternal(config.INTERNAL_TOKEN), (_req, res) => {
        res.json({ pong: true });
      });
    },
  });

  const server = await startHttpServer(app, config.TEMPLATE_PORT, logger);

  // 5. Clean shutdown on Ctrl+C: stop taking requests, then close every connection.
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
  logger.fatal(
    { err: error },
    "could not start. Is the infrastructure running? Try `npm run infra:up` (and check Docker Desktop is open).",
  );
  process.exit(1);
});
