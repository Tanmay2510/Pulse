/**
 * GATEWAY (F1): the reception desk.
 * The browser only ever talks to this service (HTTP on /api/* and WebSocket on /socket.io).
 * It limits request rates, checks access tokens, forwards requests to the right service,
 * and pushes live updates to browsers.
 */
import { z } from "zod";
import { createLogger, createRedis, loadConfig, onShutdown, startHttpServer } from "@earth-pulse/common";
import { createGatewayApp } from "./app";
import { attachLive } from "./live";
import { redisDenylist, redisHitCounter } from "./middleware";
import { serviceRoutes } from "./policy";

const config = loadConfig({
  GATEWAY_PORT: z.coerce.number().int().default(4000),
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  AUTH_URL: z.url().default("http://localhost:4001"),
  EVENT_URL: z.url().default("http://localhost:4004"),
  INGEST_URL: z.url().default("http://localhost:4002"),
  PLACES_URL: z.url().default("http://localhost:4003"),
  ALERT_URL: z.url().default("http://localhost:4005"),
  TRUST_PROXY: z.string().min(1).default("loopback"),
  AGENT_URL: z.url().default("http://localhost:4006"),
});
const logger = createLogger("gateway", config.LOG_LEVEL);

async function main() {
  const redis = createRedis(config.REDIS_URL, logger);
  const denylist = redisDenylist(redis);

  const app = createGatewayApp({
    trustProxy: config.TRUST_PROXY,
    routes: serviceRoutes(config),
    counter: redisHitCounter(redis),
    denylist,
    secret: config.JWT_ACCESS_SECRET,
    internalToken: config.INTERNAL_TOKEN,
    logger,
    checks: {
      redis: async () => {
        await redis.ping();
      },
    },
  });

  const server = await startHttpServer(app, config.GATEWAY_PORT, logger);
  const live = await attachLive({
    server,
    redisUrl: config.REDIS_URL,
    secret: config.JWT_ACCESS_SECRET,
    denylist,
    logger,
  });

  onShutdown(logger, async () => {
    await live.close(); // also closes the HTTP server
    redis.disconnect();
  });
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "could not start. Is `npm run infra:up` running and is .env filled in?");
  process.exit(1);
});
