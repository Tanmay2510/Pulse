import { Redis } from "ioredis";
import type { Logger } from "./logger";
import type { IdempotencyStore } from "./kafka/consumer-core";

export type { Redis };

/** Connects to Redis and logs connection problems instead of crashing. */
export function createRedis(url: string, logger: Logger): Redis {
  const redis = new Redis(url, { maxRetriesPerRequest: 3 });
  redis.on("error", (err: Error) => logger.warn({ err: err.message }, "redis connection problem"));
  return redis;
}

/**
 * Remembers which Kafka messages were already processed, so each one is handled once.
 * Keys look like `idem:{groupId}:{eventId}` and expire after the given TTL.
 */
export function redisIdempotencyStore(redis: Redis): IdempotencyStore {
  return {
    async seen(key) {
      return (await redis.exists(key)) === 1;
    },
    async remember(key, ttlSeconds) {
      await redis.set(key, "1", "EX", ttlSeconds);
    },
  };
}
