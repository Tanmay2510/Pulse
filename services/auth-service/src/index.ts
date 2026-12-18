/**
 * AUTH-SERVICE (F1): the ID desk.
 * Registers users, checks passwords, and hands out access tokens (15 min) and refresh tokens (30 days).
 * Only the gateway talks to it (every route needs the internal token).
 */
import { z } from "zod";
import {
  connectMongo,
  createLogger,
  createRedis,
  loadConfig,
  onShutdown,
  pingMongo,
  startHttpServer,
} from "@earth-pulse/common";
import { createAuthApp } from "./app";
import { mongoUserRepo } from "./users";
import { redisTokenStore } from "./token-store";

const config = loadConfig({
  AUTH_PORT: z.coerce.number().int().default(4001),
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(30).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(30),
});
const logger = createLogger("auth-service", config.LOG_LEVEL);

async function main() {
  const mongo = await connectMongo(config.MONGO_URL, "ep_auth", logger);
  const redis = createRedis(config.REDIS_URL, logger);

  const app = createAuthApp({
    users: await mongoUserRepo(mongo),
    tokens: redisTokenStore(redis),
    logger,
    settings: {
      jwtSecret: config.JWT_ACCESS_SECRET,
      internalToken: config.INTERNAL_TOKEN,
      accessTokenTtlSeconds: config.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlSeconds: config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60,
      bcryptRounds: 10,
    },
    checks: {
      mongo: () => pingMongo(mongo),
      redis: async () => {
        await redis.ping();
      },
    },
  });

  const server = await startHttpServer(app, config.AUTH_PORT, logger);
  onShutdown(logger, async () => {
    server.close();
    redis.disconnect();
    await mongo.close();
  });
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "could not start. Is `npm run infra:up` running and is .env filled in?");
  process.exit(1);
});
